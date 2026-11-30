-- Install as postgres after TRIMR-71's migration.
begin;
create extension if not exists pg_cron;

do $$
declare
  config jsonb := private.reliability_operations();
  primary_minutes integer := (config->>'sweepSeconds')::integer / 60;
  reconcile_minutes integer := (config->>'reconcileSeconds')::integer / 60;
begin
  if current_database() <> 'postgres'
    or (config->>'scheduledConcurrency')::integer is distinct from 1
    or not coalesce(
      primary_minutes between 1 and 59 and reconcile_minutes between 1 and 59
      and (config->>'sweepSeconds')::integer % 60 = 0
      and (config->>'reconcileSeconds')::integer % 60 = 0,
      false
    )
    or exists (
      select from pg_class where oid in ('cron.job'::regclass, 'cron.job_run_details'::regclass)
      and not relrowsecurity
    )
  then
    raise exception 'reliability_recovery_scheduler_config_unsupported';
  end if;

  perform cron.schedule('quicktrimr.reliability_recovery.primary', '*/' || primary_minutes || ' * * * *',
    'select private.run_reliability_recovery(''primary'');');
  perform cron.schedule('quicktrimr.reliability_recovery.reconcile', '*/' || reconcile_minutes || ' * * * *',
    'select private.run_reliability_recovery(''reconcile'');');
end
$$;

revoke all on schema cron from public, anon, authenticated, service_role;
revoke all on all tables in schema cron from public, anon, authenticated, service_role;
revoke all on all functions in schema cron from public, anon, authenticated, service_role;
commit;
