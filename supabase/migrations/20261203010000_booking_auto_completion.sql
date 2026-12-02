-- P4-T11 / TRIMR-83. Persist both due stages and prove final publication before release.
begin;

insert into private.platform_config (key, value) values
  ('no_action_warning_hours', '6'),
  ('final_dispute_window_min', '60'),
  ('booking_auto_completion_operations',
    '{"sweepSeconds":10,"reconcileSeconds":30,"batchSize":500,"scheduledConcurrency":1,"healthCheckSeconds":60,"staleHeartbeatSeconds":120,"overdueSeconds":60,"runRetentionDays":30,"peakDueBookings":1000,"peakHistoricalBookings":100000,"peakLatenessSecondsExclusive":60}');

alter table public.bookings
  add column completion_warning_due_at timestamptz check (isfinite(completion_warning_due_at)),
  add column completion_retry_after timestamptz check (isfinite(completion_retry_after));

create index booking_completion_warning_due_idx on public.bookings (completion_warning_due_at, id)
  where status in ('paid_confirmed', 'on_the_way', 'arrived') and completion_warning_due_at is not null;
create index booking_completion_missing_timing_idx on public.bookings (id)
  where (status in ('paid_confirmed', 'on_the_way', 'arrived') and completion_warning_due_at is null)
    or (status in ('completed_by_barber', 'completion_prompt_sent') and client_respond_by is null);
create index booking_final_completion_due_idx on public.bookings (client_respond_by, id)
  where status = 'completion_prompt_sent' and client_respond_by is not null;

create table private.booking_final_prompt_events (
  booking_id uuid primary key references public.bookings(id) on delete restrict,
  client_id uuid not null references public.client_profiles(id) on delete restrict,
  status_history_id uuid not null unique references public.booking_status_history(id) on delete restrict,
  published_at timestamptz not null check (isfinite(published_at)),
  client_respond_by timestamptz not null check (isfinite(client_respond_by) and client_respond_by > published_at)
);
alter table private.booking_final_prompt_events enable row level security;
revoke all on private.booking_final_prompt_events from public, anon, authenticated, service_role;
create trigger reject_append_only_mutation before update or delete on private.booking_final_prompt_events
  for each row execute function private.reject_append_only_mutation();
create trigger reject_append_only_truncate before truncate on private.booking_final_prompt_events
  for each statement execute function private.reject_append_only_mutation();

create table private.booking_auto_completion_runs (
  id bigint generated always as identity primary key,
  mode text not null check (mode in ('primary', 'reconcile')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  attempted integer not null check (attempted >= 0),
  processed integer not null check (processed between 0 and attempted),
  failed integer not null check (failed between 0 and attempted - processed)
);
alter table private.booking_auto_completion_runs enable row level security;
revoke all on private.booking_auto_completion_runs from public, anon, authenticated, service_role;
revoke all on sequence private.booking_auto_completion_runs_id_seq from public, anon, authenticated, service_role;
create index booking_auto_completion_runs_retention
  on private.booking_auto_completion_runs (finished_at, id);
create index booking_auto_completion_runs_heartbeat
  on private.booking_auto_completion_runs (mode, finished_at desc);
create index booking_auto_completion_runs_failures
  on private.booking_auto_completion_runs (finished_at desc) where failed > 0;

create function private.booking_auto_completion_config() returns jsonb
language sql stable set search_path = '' as $$
  select value from private.platform_config where key = 'booking_auto_completion_operations'
$$;

create function private.booking_completion_interval(p_key text) returns integer
language plpgsql stable set search_path = '' as $$
declare policy_value integer;
begin
  select (value #>> '{}')::integer into strict policy_value from private.platform_config where key = p_key;
  if policy_value is null or policy_value <= 0 then raise invalid_parameter_value; end if;
  return policy_value;
end
$$;

create function private.booking_completion_warning_deadline(p_booking public.bookings)
returns timestamptz language sql stable set search_path = '' as $$
  select (case r.booking_type when 'scheduled' then r.scheduled_for else event.created_at end)
    + make_interval(hours => private.booking_completion_interval('no_action_warning_hours'))
  from public.booking_requests r
  join public.payments p on p.booking_request_id = r.id and p.booking_id = p_booking.id
  join private.payment_capture_events event
    on event.booking_id = p_booking.id and event.payment_id = p.id and event.outcome = 'captured'
  where r.id = p_booking.request_id and r.status = 'accepted'
    and r.client_id = p_booking.client_id and r.barber_id = p_booking.barber_id
    and r.booking_type = p_booking.booking_type
    and p.status = 'captured' and p.refunded_cents = 0 and p.stripe_charge_id is not null
    and p.gross_cents = p_booking.gross_cents and p.commission_cents = p_booking.commission_cents
    and p.barber_net_cents = p_booking.barber_net_cents
    and isfinite(event.created_at)
$$;

create function private.schedule_booking_completion_warning() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Capture already holds the request and booking locks. This trigger persists
  -- the product deadline. Reconciliation covers existing captures and missed work.
  update public.bookings b set completion_warning_due_at = private.booking_completion_warning_deadline(b)
    where b.id = new.booking_id and b.status in ('paid_confirmed', 'on_the_way', 'arrived')
      and b.completion_warning_due_at is null;
  return new;
end
$$;
create trigger schedule_booking_completion_warning after insert on private.payment_capture_events
  for each row when (new.outcome = 'captured') execute function private.schedule_booking_completion_warning();

create function private.publish_booking_completion_prompt(p_booking public.bookings)
returns boolean language plpgsql set search_path = '' as $$
declare
  due_at timestamptz := p_booking.completion_warning_due_at;
  payment public.payments;
  history_id uuid;
  published_at timestamptz;
  respond_by timestamptz;
  response_minutes integer;
begin
  -- Caller has locked the accepted request and its booking.
  if p_booking.status not in ('paid_confirmed', 'on_the_way', 'arrived') then return false; end if;
  if due_at is null then
    due_at := private.booking_completion_warning_deadline(p_booking);
    if due_at is null then raise sqlstate 'PT409' using message = 'completion_timing_unavailable'; end if;
    update public.bookings set completion_warning_due_at = due_at where id = p_booking.id;
  end if;
  if clock_timestamp() < due_at then return false; end if;

  payment := private.earning_capture(p_booking);
  if payment.status <> 'captured' or payment.refunded_cents <> 0
    or private.barber_travel_has_hold(p_booking.id)
    or not exists (select from public.barber_earnings where booking_id = p_booking.id
      and barber_id = p_booking.barber_id and status = 'pending' and available_at is null)
  then raise sqlstate 'PT409' using message = 'completion_payment_unavailable'; end if;

  response_minutes := private.booking_completion_interval('final_dispute_window_min');
  published_at := clock_timestamp();
  respond_by := published_at + make_interval(mins => response_minutes);
  update public.bookings set status = 'completion_prompt_sent', client_respond_by = respond_by,
    completion_retry_after = null where id = p_booking.id;
  insert into public.booking_status_history
    (booking_id, from_status, to_status, reason, created_at, updated_at)
    values (p_booking.id, p_booking.status, 'completion_prompt_sent',
      'RULE-COMPLETE-04', published_at, published_at)
    returning id into history_id;
  insert into private.booking_final_prompt_events
    (booking_id, client_id, status_history_id, published_at, client_respond_by)
    values (p_booking.id, p_booking.client_id, history_id, published_at, respond_by);
  insert into public.audit_logs
    (action, entity_type, entity_id, previous_value, new_value, reason, created_at, updated_at)
    values ('booking.completion_prompt_sent', 'bookings', p_booking.id,
      jsonb_build_object('status', p_booking.status),
      jsonb_build_object('status', 'completion_prompt_sent', 'clientRespondBy', respond_by),
      'RULE-COMPLETE-04', published_at, published_at);
  return true;
end
$$;

-- Extend the shared release guard, including calls outside the scheduler.
create or replace function private.complete_due_booking(
  p_booking_id uuid, p_expected_status public.booking_status, p_deadline timestamptz
) returns boolean language plpgsql set search_path = '' as $$
declare
  booking public.bookings;
  recorded_at timestamptz;
begin
  if p_deadline is null or p_expected_status is null
    or p_expected_status not in ('completed_by_barber', 'completion_prompt_sent')
  then return false; end if;
  booking := private.lock_booking_for_completion(p_booking_id, null);
  recorded_at := clock_timestamp();
  if booking.id is null or booking.status <> p_expected_status
    or booking.client_respond_by is distinct from p_deadline
    or private.booking_response_window_open(p_deadline, recorded_at)
  then return false; end if;

  if p_expected_status = 'completion_prompt_sent' and not exists (
    select from private.booking_final_prompt_events event
    join public.booking_status_history h on h.id = event.status_history_id
      and h.booking_id = event.booking_id and h.to_status = 'completion_prompt_sent'
      and h.actor_id is null and h.actor_role is null and h.reason = 'RULE-COMPLETE-04'
      and h.created_at = event.published_at
    where event.booking_id = booking.id and event.client_id = booking.client_id
      and event.client_respond_by = p_deadline
  ) then return false; end if;

  perform private.finish_paid_booking(booking, null,
    case p_expected_status when 'completed_by_barber' then 'RULE-COMPLETE-02'
      else 'RULE-COMPLETE-04' end, recorded_at);
  return true;
end
$$;

create function private.run_booking_completion_stage(p_booking_id uuid, p_stage public.booking_status)
returns jsonb language plpgsql set search_path = '' as $$
declare
  booking public.bookings;
  applied boolean := false;
  earning_status public.earning_status;
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
  if p_booking_id is null then return null; end if;

  booking := private.lock_booking_for_completion(p_booking_id, null);
  if booking.id is null then
    select * into booking from public.bookings where id = p_booking_id;
    if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  elsif p_stage = 'completion_prompt_sent' or p_stage = 'completed_by_barber' then
    applied := private.complete_due_booking(booking.id, p_stage, booking.client_respond_by);
  else
    applied := private.publish_booking_completion_prompt(booking);
  end if;

  if applied then select * into strict booking from public.bookings where id = booking.id; end if;
  if p_stage = 'paid_confirmed' then
    return jsonb_build_object('bookingId', booking.id, 'status', booking.status,
      'applied', applied, 'clientRespondBy', booking.client_respond_by);
  end if;
  select status into earning_status from public.barber_earnings where booking_id = booking.id;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  return jsonb_build_object('bookingId', booking.id, 'status', booking.status,
    'applied', applied, 'earningStatus', earning_status);
end
$$;

create function public.auto_complete_after_barber_complete_timeout(p_booking_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.run_booking_completion_stage(p_booking_id, 'completed_by_barber')
$$;

create function public.send_final_completion_prompt(p_booking_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.run_booking_completion_stage(p_booking_id, 'paid_confirmed')
$$;

create function public.auto_complete_after_final_prompt(p_booking_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.run_booking_completion_stage(p_booking_id, 'completion_prompt_sent')
$$;

create function private.run_booking_auto_completion(p_mode text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  config jsonb := private.booking_auto_completion_config();
  batch_size integer := (config->>'batchSize')::integer;
  retry_interval interval := make_interval(secs => (config->>'reconcileSeconds')::integer);
  sweep_now timestamptz := clock_timestamp();
  item record;
  booking public.bookings;
  attempted integer := 0;
  processed integer := 0;
  failed integer := 0;
  applied boolean;
begin
  if p_mode is null or p_mode not in ('primary', 'reconcile')
    or not coalesce(batch_size > 0 and retry_interval > interval '0 seconds', false)
  then raise invalid_parameter_value; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('quicktrimr.booking_auto_completion', 0))
    then return '{"skipped":true}'::jsonb; end if;

  for item in
    with candidates as materialized (
      (select id, status, client_respond_by as due_at from public.bookings
        where status = 'completed_by_barber' and client_respond_by <= sweep_now
          and (completion_retry_after is null or completion_retry_after <= sweep_now)
        order by client_respond_by, id limit batch_size)
      union all
      (select id, status, client_respond_by from public.bookings
        where status = 'completion_prompt_sent' and client_respond_by <= sweep_now
          and (completion_retry_after is null or completion_retry_after <= sweep_now)
        order by client_respond_by, id limit batch_size)
      union all
      (select id, status, completion_warning_due_at from public.bookings
        where status in ('paid_confirmed', 'on_the_way', 'arrived') and completion_warning_due_at <= sweep_now
          and (completion_retry_after is null or completion_retry_after <= sweep_now)
        order by completion_warning_due_at, id limit batch_size)
      union all
      (select id, status, null from public.bookings
        where p_mode = 'reconcile'
          and ((status in ('paid_confirmed', 'on_the_way', 'arrived') and completion_warning_due_at is null)
            or (status in ('completed_by_barber', 'completion_prompt_sent') and client_respond_by is null))
          and (completion_retry_after is null or completion_retry_after <= sweep_now)
        order by id limit batch_size)
      order by due_at nulls last, id limit batch_size
    )
    select c.* from candidates c order by c.due_at nulls last, c.id
  loop
    attempted := attempted + 1;
    -- Take the same locks as a client response, without waiting on an
    -- interactive request. The next sweep can rediscover a skipped row.
    perform 1 from public.bookings b join public.booking_requests r on r.id = b.request_id
      where b.id = item.id for update of r skip locked;
    if not found then continue; end if;
    select * into booking from public.bookings where id = item.id for update skip locked;
    if not found or booking.status <> item.status or item.due_at is distinct from
      (case when item.status in ('completed_by_barber', 'completion_prompt_sent')
        then booking.client_respond_by else booking.completion_warning_due_at end)
    then continue; end if;

    begin
      if booking.status in ('completed_by_barber', 'completion_prompt_sent') then
        if booking.client_respond_by is null then
          raise sqlstate 'PT409' using message = 'completion_timing_unavailable';
        end if;
        applied := private.complete_due_booking(booking.id, booking.status, booking.client_respond_by);
        if not applied and booking.client_respond_by <= clock_timestamp() then
          raise sqlstate 'PT409' using message = 'completion_publication_unavailable';
        end if;
      else
        booking := private.lock_booking_for_completion(item.id, null);
        if booking.id is null then raise sqlstate 'PT409' using message = 'completion_request_unavailable'; end if;
        applied := private.publish_booking_completion_prompt(booking);
      end if;
      if applied then processed := processed + 1; end if;
    exception when others then
      -- The savepoint rolls back partial effects. Back off the row for the
      -- next reconciliation interval so an invalid booking cannot monopolize
      -- every batch. The authoritative deadline stays available to monitoring.
      failed := failed + 1;
      update public.bookings set completion_retry_after = clock_timestamp() + retry_interval
        where id = item.id and status in ('paid_confirmed', 'on_the_way', 'arrived',
          'completed_by_barber', 'completion_prompt_sent');
    end;
  end loop;

  if p_mode = 'reconcile' then
    delete from private.booking_auto_completion_runs where id in (
      select id from private.booking_auto_completion_runs
      where finished_at < sweep_now - make_interval(days => (config->>'runRetentionDays')::integer)
      order by finished_at, id limit batch_size
    );
    if to_regclass('cron.job_run_details') is not null then
      delete from cron.job_run_details where runid in (
        select run.runid from cron.job_run_details run join cron.job job using (jobid)
        where job.jobname in ('quicktrimr.auto_completion.primary', 'quicktrimr.auto_completion.reconcile')
          and run.end_time < sweep_now - make_interval(days => (config->>'runRetentionDays')::integer)
        order by run.runid limit batch_size
      );
    end if;
  end if;

  insert into private.booking_auto_completion_runs (mode, started_at, finished_at, attempted, processed, failed)
    values (p_mode, sweep_now, clock_timestamp(), attempted, processed, failed);
  return jsonb_build_object('attempted', attempted, 'processed', processed, 'failed', failed);
end
$$;

create function private.booking_auto_completion_health()
returns jsonb language plpgsql set search_path = '' as $$
declare
  server_now timestamptz := clock_timestamp();
  last_cron_failure timestamptz;
begin
  if to_regclass('cron.job_run_details') is not null then
    select max(run.end_time) into last_cron_failure
    from cron.job_run_details run join cron.job job using (jobid)
    where job.jobname in ('quicktrimr.auto_completion.primary', 'quicktrimr.auto_completion.reconcile')
      and run.status = 'failed'
      and run.end_time > server_now - make_interval(
        secs => (private.booking_auto_completion_config()->>'staleHeartbeatSeconds')::integer);
  end if;

  return jsonb_build_object(
    'serverNow', server_now,
    'primaryHeartbeat', (select finished_at from private.booking_auto_completion_runs
      where mode = 'primary' order by finished_at desc limit 1),
    'oldestDueAt', least(
      (select completion_warning_due_at from public.bookings
        where status in ('paid_confirmed', 'on_the_way', 'arrived')
          and completion_warning_due_at <= server_now order by completion_warning_due_at, id limit 1),
      (select client_respond_by from public.bookings
        where status = 'completed_by_barber' and client_respond_by <= server_now
        order by client_respond_by, id limit 1),
      (select client_respond_by from public.bookings
        where status = 'completion_prompt_sent' and client_respond_by <= server_now
        order by client_respond_by, id limit 1)),
    'lastFailureAt', greatest(last_cron_failure, (select finished_at from private.booking_auto_completion_runs
      where failed > 0 order by finished_at desc limit 1))
  );
end
$$;

revoke all on function private.booking_auto_completion_config(),
  private.booking_completion_interval(text), private.booking_completion_warning_deadline(public.bookings),
  private.schedule_booking_completion_warning(), private.publish_booking_completion_prompt(public.bookings),
  private.complete_due_booking(uuid, public.booking_status, timestamptz),
  private.run_booking_completion_stage(uuid, public.booking_status),
  private.run_booking_auto_completion(text), private.booking_auto_completion_health(),
  public.auto_complete_after_barber_complete_timeout(uuid), public.send_final_completion_prompt(uuid),
  public.auto_complete_after_final_prompt(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.auto_complete_after_barber_complete_timeout(uuid),
  public.send_final_completion_prompt(uuid), public.auto_complete_after_final_prompt(uuid) to service_role;

commit;
