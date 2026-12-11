-- Run as the operator after storing booking_push_worker_url and
-- booking_push_worker_jwt in this project's Vault.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function private.dispatch_booking_push_sweep() returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  worker_url text;
  credential text;
  cfg jsonb := private.booking_push_config();
begin
  select decrypted_secret into worker_url from vault.decrypted_secrets where name = 'booking_push_worker_url';
  select decrypted_secret into credential from vault.decrypted_secrets where name = 'booking_push_worker_jwt';
  if worker_url is null or credential is null then raise exception 'booking_push_worker_not_configured'; end if;
  return net.http_post(
    url := worker_url,
    headers := jsonb_build_object('Authorization', 'Bearer ' || credential, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := (cfg->>'staleHeartbeatSeconds')::integer * 1000
  );
end $$;
revoke all on function private.dispatch_booking_push_sweep() from public, anon, authenticated, service_role;

do $$
declare cfg jsonb := private.booking_push_config();
begin
  if (select count(*) from vault.decrypted_secrets where name in ('booking_push_worker_url', 'booking_push_worker_jwt')) <> 2
    then raise exception 'booking_push_worker_not_configured'; end if;
  perform cron.schedule('quicktrimr.booking_push_worker', (cfg->>'sweepSeconds') || ' seconds',
    'select private.dispatch_booking_push_sweep();');
end $$;
revoke all on schema cron, vault from public, anon, authenticated, service_role;
revoke all on all tables in schema cron, vault from public, anon, authenticated, service_role;
revoke all on all functions in schema cron from public, anon, authenticated, service_role;
commit;
