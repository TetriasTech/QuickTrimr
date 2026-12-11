-- P6-T01 / TRIMR-103. Push routing is private to the server.
begin;

create table private.push_device_registrations (
  session_id uuid not null references auth.sessions(id) on delete cascade,
  installation_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  expo_push_token text,
  revision uuid not null default gen_random_uuid(),
  signed_out boolean not null default false,
  primary key (session_id, installation_id),
  check (not signed_out or expo_push_token is null)
);

alter table private.push_device_registrations enable row level security;
revoke all on private.push_device_registrations from public, anon, authenticated, service_role;

create unique index push_devices_active_installation_idx
  on private.push_device_registrations (installation_id) where expo_push_token is not null;
create unique index push_devices_active_token_idx
  on private.push_device_registrations (extensions.digest(expo_push_token, 'sha256'))
  where expo_push_token is not null;
create index push_devices_recipient_idx
  on private.push_device_registrations (user_id) where expo_push_token is not null;
create unique index push_devices_revision_idx
  on private.push_device_registrations (revision) where expo_push_token is not null;

create function private.require_push_auth_session() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  session_id uuid := (auth.jwt()->>'session_id')::uuid;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or not exists (
      select from auth.sessions s where s.id = session_id and s.user_id = auth.uid()
        and (s.not_after is null or s.not_after > statement_timestamp())
    ) then
    raise insufficient_privilege using message = 'forbidden';
  end if;
  return session_id;
end
$$;

create function public.register_my_push_device(p_installation_id uuid, p_expo_push_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owned_session uuid := private.require_push_auth_session();
  actor_role public.user_role := private.current_user_role();
  new_revision uuid;
begin
  if actor_role is null or actor_role not in ('client', 'barber') then
    raise insufficient_privilege using message = 'forbidden';
  end if;
  if p_installation_id is null then
    raise sqlstate 'PT422' using message = 'invalid_input', detail = 'installationId';
  end if;
  if p_expo_push_token is null
    or p_expo_push_token !~ '^(Expo|Exponent)PushToken\[[[:alnum:]_-]+\]$' then
    raise sqlstate 'PT422' using message = 'invalid_input', detail = 'expoPushToken';
  end if;

  insert into private.push_device_registrations as r (session_id, installation_id, user_id, expo_push_token)
  values (owned_session, p_installation_id, auth.uid(), p_expo_push_token)
  on conflict (session_id, installation_id) do update
    set expo_push_token = excluded.expo_push_token, revision = gen_random_uuid()
    where not r.signed_out and r.expo_push_token is distinct from excluded.expo_push_token
  returning revision into new_revision;

  if new_revision is not null then
    insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
      values (auth.uid(), actor_role, 'push.device_registered', 'push_installation', p_installation_id);
  elsif exists (
    select from private.push_device_registrations r
    where r.session_id = owned_session and r.installation_id = p_installation_id and r.signed_out
  ) then raise insufficient_privilege using message = 'forbidden';
  end if;
exception
  when unique_violation then
    -- Unique index errors can contain the token. Do not return the raw error.
    raise sqlstate 'PT409' using message = 'push_registration_conflict';
  when foreign_key_violation then
    raise insufficient_privilege using message = 'forbidden';
end
$$;

create function public.revoke_my_push_device(p_installation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owned_session uuid := private.require_push_auth_session();
  actor_role public.user_role := private.current_user_role();
begin
  if p_installation_id is null then
    raise sqlstate 'PT422' using message = 'invalid_input', detail = 'installationId';
  end if;
  -- Record the barrier even when sign-out wins a race with first registration.
  insert into private.push_device_registrations as r (session_id, installation_id, user_id, signed_out)
  values (owned_session, p_installation_id, auth.uid(), true)
  on conflict (session_id, installation_id) do update
    set expo_push_token = null, signed_out = true where not r.signed_out;
  if found then
    insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
      values (case when actor_role is not null then auth.uid() end, actor_role,
        'push.device_revoked', 'push_installation', p_installation_id);
  end if;
exception when foreign_key_violation then
  raise insufficient_privilege using message = 'forbidden';
end
$$;

create function public.list_push_device_registrations(p_user_id uuid)
returns table (revision uuid, expo_push_token text)
language sql stable security definer set search_path = '' as $$
  select r.revision, r.expo_push_token
  from private.push_device_registrations r join auth.sessions s on s.id = r.session_id
  where r.user_id = p_user_id and r.expo_push_token is not null
    and (s.not_after is null or s.not_after > statement_timestamp())
$$;

create function public.invalidate_push_device_registration(p_revision uuid, p_provider_error text)
returns void language sql security definer set search_path = '' as $$
  with removed as (
    update private.push_device_registrations
    set expo_push_token = null
    where revision = p_revision and expo_push_token is not null and p_provider_error = 'DeviceNotRegistered'
    returning installation_id
  )
  insert into public.audit_logs (action, entity_type, entity_id)
    select 'push.device_invalidated', 'push_installation', installation_id from removed
$$;

revoke all on function private.require_push_auth_session(),
  public.register_my_push_device(uuid, text), public.revoke_my_push_device(uuid),
  public.list_push_device_registrations(uuid), public.invalidate_push_device_registration(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.register_my_push_device(uuid, text),
  public.revoke_my_push_device(uuid) to authenticated;
grant execute on function public.list_push_device_registrations(uuid),
  public.invalidate_push_device_registration(uuid, text) to service_role;

commit;
