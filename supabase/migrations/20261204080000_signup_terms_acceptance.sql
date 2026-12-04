-- RULE-ONBOARD-TERMS. Record the agreement after Auth creates the account.
begin;

-- Past acknowledgements remain evidence of the privacy notice only.
drop trigger quicktrimr_record_signup_privacy_notice on auth.users;
drop function private.record_signup_privacy_notice();

insert into private.platform_config (key, value)
values ('signup_terms_version', '"2026-12-04-development-terms-1"');

create table private.signup_terms_acceptances (
  user_id uuid not null references auth.users(id) on delete cascade,
  terms_version text not null,
  accepted_at timestamptz not null default statement_timestamp(),
  primary key (user_id, terms_version)
);

alter table private.signup_terms_acceptances enable row level security;
revoke all on private.signup_terms_acceptances from public, anon, authenticated, service_role;

create function private.current_signup_terms_version() returns text
language plpgsql stable set search_path = '' as $$
declare
  version text;
begin
  select value #>> '{}' into strict version
    from private.platform_config where key = 'signup_terms_version';
  if nullif(btrim(version), '') is null then
    raise check_violation using message = 'signup_terms_version_missing';
  end if;
  return version;
end
$$;

create function private.pending_signup_terms_version(p_user_id uuid) returns text
language plpgsql stable set search_path = '' as $$
declare
  version text;
begin
  -- An established app profile needs no new-signup agreement.
  if exists (select from public.profiles where id = p_user_id) then
    return null;
  end if;
  version := private.current_signup_terms_version();
  if exists (
    select from private.signup_terms_acceptances
    where user_id = p_user_id and terms_version = version
  ) then
    return null;
  end if;
  return version;
end
$$;

create function private.signup_terms_user() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
  then raise insufficient_privilege using message = 'signup_terms_forbidden'; end if;
  return auth.uid();
end
$$;

create function public.read_pending_signup_terms() returns text
language sql stable security definer set search_path = '' as $$
  select private.pending_signup_terms_version(private.signup_terms_user());
$$;

create function public.accept_signup_terms(p_version text, p_accepted boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := private.signup_terms_user();
  version text := private.current_signup_terms_version();
begin
  if p_accepted is distinct from true or p_version is distinct from version then
    raise invalid_parameter_value using message = 'signup_terms_acceptance_required';
  end if;

  insert into private.signup_terms_acceptances (user_id, terms_version)
    values (caller, version) on conflict (user_id, terms_version) do nothing;

  return (
    select jsonb_build_object('version', terms_version, 'acceptedAt', accepted_at)
    from private.signup_terms_acceptances
    where user_id = caller and terms_version = version
  );
end
$$;

-- Retain the original profile writer and make the service entry point check the
-- same requirement as the mobile gate. Pending accounts have no marketplace role.
alter function public.create_or_sync_profile(uuid, public.user_role) set schema private;

create function public.create_or_sync_profile(p_user_id uuid, p_signup_role public.user_role)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if private.pending_signup_terms_version(p_user_id) is not null then
    raise insufficient_privilege using message = 'signup_terms_acceptance_required';
  end if;
  return private.create_or_sync_profile(p_user_id, p_signup_role);
end
$$;

revoke all on function private.current_signup_terms_version(),
  private.pending_signup_terms_version(uuid), private.signup_terms_user(),
  private.create_or_sync_profile(uuid, public.user_role),
  public.create_or_sync_profile(uuid, public.user_role),
  public.read_pending_signup_terms(), public.accept_signup_terms(text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.create_or_sync_profile(uuid, public.user_role) to service_role;
grant execute on function public.read_pending_signup_terms(),
  public.accept_signup_terms(text, boolean) to authenticated;

commit;
