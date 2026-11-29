-- Install as postgres only in the disposable payout verification project.
-- Save its local service JWT as payout_worker_jwt in Vault before installing.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function private.dispatch_payout_sweep() returns bigint
language plpgsql security definer set search_path='' as $$
declare credential text; claim_seconds integer;
begin
  select decrypted_secret into credential from vault.decrypted_secrets where name='payout_worker_jwt';
  if credential is null then raise exception 'payout_worker_not_configured'; end if;
  select (value->>'claimSeconds')::integer into strict claim_seconds
    from private.platform_config where key='payout_worker_operations';
  return net.http_post(
    url:='http://supabase_kong_quicktrimr_payout_test:8000/functions/v1/process-payout-batch/sweep',
    headers:=jsonb_build_object('Authorization','Bearer '||credential,'Content-Type','application/json'),
    body:='{}'::jsonb,timeout_milliseconds:=claim_seconds*1000);
end $$;
revoke all on function private.dispatch_payout_sweep() from public,anon,authenticated,service_role;

do $$
declare schedule jsonb; week date; now_at timestamptz := clock_timestamp();
  seconds integer;
begin
  select (value->>'sweepSeconds')::integer into strict seconds
    from private.platform_config where key='payout_worker_operations';
  if seconds <> 60 or not exists(select from vault.decrypted_secrets where name='payout_worker_jwt')
    then raise exception 'payout_worker_not_configured'; end if;
  select value into strict schedule from private.platform_config where key='payout_schedule';
  select week_start into week from private.payout_queue_runs where queued_at is null order by scheduled_cutoff limit 1;
  if week is null then
    week:=private.payout_current_week(now_at,schedule);
    if private.payout_cutoff(week,schedule)<now_at then week:=week+7; end if;
  end if;
  update private.payout_worker set next_week=week where singleton and next_week is null;
  perform private.register_payout_run((select next_week from private.payout_worker where singleton));
  perform cron.schedule('quicktrimr.payout_worker','* * * * *','select private.dispatch_payout_sweep();');
end $$;
revoke all on schema cron,vault from public,anon,authenticated,service_role;
revoke all on all tables in schema cron,vault from public,anon,authenticated,service_role;
revoke all on all functions in schema cron from public,anon,authenticated,service_role;
commit;
