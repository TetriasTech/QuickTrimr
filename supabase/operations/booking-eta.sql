-- P4-T05 development scheduler. Install after application migrations.
begin;
create extension if not exists pg_cron;
revoke all on schema cron from public, anon, authenticated, service_role;
revoke all on all tables in schema cron from public, anon, authenticated, service_role;
revoke all on all functions in schema cron from public, anon, authenticated, service_role;
select cron.schedule('quicktrimr.booking_eta.due',
  (private.available_now_worker_config()->>'sweepSeconds') || ' seconds',
  'select private.signal_booking_eta_due();');

-- pg_cron records execution metadata. The observer runs outside that scheduler.
create or replace function private.booking_eta_worker_health() returns jsonb
language sql stable set search_path = '' as $$
  with recent as materialized (
    select d.end_time, d.status
    from cron.job_run_details d join cron.job j using (jobid)
    where j.jobname = 'quicktrimr.booking_eta.due'
    order by d.runid desc limit (private.available_now_worker_config()->>'batchSize')::integer
  )
  select jsonb_build_object(
    'serverNow', statement_timestamp(),
    'lastSuccess', max(end_time) filter (where recent.status = 'succeeded'),
    'lastFailure', max(end_time) filter (where recent.status = 'failed'),
    'oldestDue', (
      select next_signal_at from private.booking_eta_control
      where next_signal_at <= statement_timestamp() order by next_signal_at limit 1
    )
  ) from recent;
$$;
revoke all on function private.booking_eta_worker_health()
  from public, anon, authenticated, service_role;

-- Retain the same bounded run history used by development availability checks.
create or replace function private.prune_booking_eta_worker_runs() returns void
language sql set search_path = '' as $$
  delete from cron.job_run_details where runid in (
    select d.runid from cron.job_run_details d join cron.job j using (jobid)
    where j.jobname in ('quicktrimr.booking_eta.due', 'quicktrimr.booking_eta.prune')
      and d.end_time < statement_timestamp() -
        make_interval(days => (private.available_now_worker_config()->>'runRetentionDays')::integer)
    order by d.runid limit (private.available_now_worker_config()->>'batchSize')::integer
  );
$$;
revoke all on function private.prune_booking_eta_worker_runs()
  from public, anon, authenticated, service_role;
select cron.schedule('quicktrimr.booking_eta.prune', '@hourly',
  'select private.prune_booking_eta_worker_runs();');
commit;
