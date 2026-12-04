-- RULE-ONBOARD-PRIVACY. Keep the acknowledgement with the account record.
begin;

insert into private.platform_config (key, value)
values ('signup_privacy_notice_version', '"2026-12-04-preview-1"');

create table private.signup_privacy_acknowledgements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  notice_version text not null,
  acknowledged_at timestamptz not null default statement_timestamp()
);
alter table private.signup_privacy_acknowledgements enable row level security;
revoke all on private.signup_privacy_acknowledgements from public, anon, authenticated, service_role;

create function private.record_signup_privacy_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  expected_version text;
begin
  -- Mobile registration supplies a role. Administrative fixtures may create
  -- accounts without the self-service registration metadata.
  if coalesce(new.raw_user_meta_data->>'signup_role', '') not in ('client', 'barber') then
    return new;
  end if;
  select value #>> '{}' into strict expected_version
    from private.platform_config where key = 'signup_privacy_notice_version';
  if (new.raw_user_meta_data->>'privacy_notice_version') is distinct from expected_version then
    raise check_violation using message = 'signup_privacy_notice_required';
  end if;
  insert into private.signup_privacy_acknowledgements (user_id, notice_version)
    values (new.id, expected_version);
  return new;
end
$$;

revoke all on function private.record_signup_privacy_notice() from public, anon, authenticated, service_role;
create trigger quicktrimr_record_signup_privacy_notice
after insert on auth.users for each row execute function private.record_signup_privacy_notice();

commit;
