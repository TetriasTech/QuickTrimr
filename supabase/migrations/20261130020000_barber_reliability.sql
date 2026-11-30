-- P3-T12 / TRIMR-71. RULE-RELY-06/07, ADR-011/013.
begin;

insert into private.platform_config(key, value) values
  ('barber_reliability', '{"windowDays":30,"resetDays":30,"cooldownMinutes":60,"thresholds":{"watch":1,"limited":2,"restricted":3,"suspension_review":4},"searchPenalty":"after_non_restricted"}'),
  ('barber_reliability_recovery_operations', '{"sweepSeconds":60,"reconcileSeconds":300,"batchSize":500,"scheduledConcurrency":1,"healthCheckSeconds":60,"staleHeartbeatSeconds":180,"overdueSeconds":300,"runRetentionDays":30,"peakDueBarbers":1000,"peakHistoricalEvents":100000,"peakRecoveryLatenessSecondsExclusive":300}');

-- Pre-engine offences have no per-event config column. Preserve the approved
-- launch settings used to replay those offences even if current config changes.
insert into private.platform_config(key, value)
  select 'barber_reliability_pre_engine_policy', value
  from private.platform_config where key = 'barber_reliability';

alter table public.barber_reliability_events
  add column corrected_event_id uuid references public.barber_reliability_events(id) on delete restrict,
  add column admin_level public.reliability_level,
  add column actor_id uuid references public.profiles(id) on delete restrict,
  add column reason text,
  add column previous_level public.reliability_level,
  add column resulting_level public.reliability_level,
  add column policy jsonb,
  add column possible_cooldown_until timestamptz,
  add constraint reliability_event_one_action check (
    num_nonnulls(corrected_event_id, admin_level) + cancellation_offence::integer <= 1
  );

create unique index reliability_one_correction_per_event
  on public.barber_reliability_events(corrected_event_id) where corrected_event_id is not null;
create index reliability_offences_by_barber_time
  on public.barber_reliability_events(barber_id, created_at, id) where cancellation_offence;
create index reliability_cooldown_candidates
  on public.barber_reliability_events(barber_id, possible_cooldown_until)
  where cancellation_offence and possible_cooldown_until is not null;

alter table public.barber_reliability_state
  add column evaluated_at timestamptz,
  add column automatic_level public.reliability_level,
  add column offence_count integer,
  add column admin_level public.reliability_level,
  add column override_until timestamptz,
  add column next_recovery_at timestamptz;
create index reliability_state_due
  on public.barber_reliability_state(next_recovery_at, id) where next_recovery_at is not null;

create function private.reliability_config() returns jsonb
language sql stable set search_path = '' as $$
  select value from private.platform_config where key = 'barber_reliability'
$$;

create function private.reliability_operations() returns jsonb
language sql stable set search_path = '' as $$
  select value from private.platform_config where key = 'barber_reliability_recovery_operations'
$$;

-- Match automaticReliability in packages/domain. Elapsed hours avoid DST arithmetic.
create function private.reliability_automatic(
  p_barber uuid, p_at timestamptz, p_policy jsonb,
  p_new_offence boolean default false, p_exclude uuid default null
)
returns table (
  offence_count integer, level public.reliability_level,
  next_boundary timestamptz, next_level_change timestamptz, recovery_at timestamptz
)
language sql stable set search_path = '' as $$
  with bounds as (
    select (p_policy->>'windowDays')::integer * interval '24 hours' as period,
      (p_policy->>'resetDays')::integer * interval '24 hours' as reset_period,
      (p_policy->'thresholds'->>'watch')::integer as watch,
      (p_policy->'thresholds'->>'limited')::integer as limited,
      (p_policy->'thresholds'->>'restricted')::integer as restricted,
      (p_policy->'thresholds'->>'suspension_review')::integer as review
  ), counts as (
    select array(
      select occurred_at from (
        select e.created_at as occurred_at from public.barber_reliability_events e
        where e.barber_id = p_barber and e.cancellation_offence
          and e.created_at > p_at - period and e.created_at <= p_at
          and e.id is distinct from p_exclude
          and not exists (
            select from public.barber_reliability_events c where c.corrected_event_id = e.id
          )
        union all select p_at where p_new_offence
      ) history order by occurred_at
    ) as times, bounds.*
    from bounds
  ), levels as (
    select *, cardinality(times) as n,
      case
        when cardinality(times) >= restricted then 'restricted'
        when cardinality(times) >= limited then 'limited'
        when cardinality(times) >= watch then 'watch'
        else 'good_standing'
      end::public.reliability_level as result
    from counts
  )
  select n, result, least(level_change, times[n - review + 1] + period),
    level_change, times[n] + reset_period
  from levels
  cross join lateral (select
    times[n - case result when 'restricted' then restricted when 'limited' then limited
      when 'watch' then watch end + 1] + period as level_change
  ) boundary
$$;

-- The persisted deadline is authoritative work. A delayed materialization never
-- determines a live decision after an expiry. The common read uses one PK lookup.
create function private.reliability_at(p_barber uuid, p_at timestamptz)
returns public.barber_reliability_state
language plpgsql stable set search_path = '' as $$
declare
  standing public.barber_reliability_state;
  automatic record;
begin
  select * into standing from public.barber_reliability_state where id = p_barber;
  if standing.evaluated_at is not null and
     (standing.next_recovery_at is null or standing.next_recovery_at > p_at)
  then return standing; end if;

  if standing.evaluated_at is null and standing.id is not null then
    -- Preserve pre-engine, server-owned records until a real reliability event
    -- initializes the new projection. No new mutation writes this legacy shape.
    return standing;
  end if;

  if standing.id is null then
    standing.id := p_barber;
    standing.level := 'good_standing';
    standing.automatic_level := 'good_standing';
    standing.offence_count := 0;
    return standing;
  end if;

  select * into strict automatic from private.reliability_automatic(p_barber, p_at, private.reliability_config());
  if standing.admin_level is distinct from 'suspended' and standing.override_until <= p_at then
    standing.admin_level := null;
    standing.override_until := null;
  end if;
  standing.automatic_level := automatic.level;
  standing.offence_count := automatic.offence_count;
  standing.level := coalesce(standing.admin_level, automatic.level);
  if standing.cooldown_until <= p_at then standing.cooldown_until := null; end if;
  standing.recovery_eligible_at := case when standing.level <> 'suspended' then automatic.recovery_at end;
  standing.next_recovery_at := least(automatic.next_boundary, standing.cooldown_until, standing.override_until);
  return standing;
end
$$;

create or replace function private.barber_booking_eligibility(p_barber_id uuid, p_now timestamptz)
returns table(available_now_allowed boolean, scheduled_allowed boolean, search_demoted boolean)
language sql stable security definer set search_path = '' as $$
  select r.level <> 'suspended' and (r.cooldown_until is null or r.cooldown_until <= p_now),
    r.level <> 'suspended', r.level = 'restricted'
      and private.reliability_config()->>'searchPenalty' = 'after_non_restricted'
  from private.reliability_at(p_barber_id, p_now) r
$$;

create function private.persist_reliability(
  p_barber uuid, p_at timestamptz, p_policy jsonb, p_manual public.reliability_level,
  p_override_until timestamptz, p_cooldown timestamptz
)
returns public.barber_reliability_state
language plpgsql set search_path = '' as $$
declare
  automatic record;
  result public.barber_reliability_state;
begin
  select * into strict automatic from private.reliability_automatic(p_barber, p_at, p_policy);
  insert into public.barber_reliability_state (
    id, automatic_level, offence_count, level, admin_level, override_until, cooldown_until,
    recovery_eligible_at, next_recovery_at, evaluated_at
  ) values (
    p_barber, automatic.level, automatic.offence_count, coalesce(p_manual, automatic.level),
    p_manual, p_override_until, p_cooldown,
    case when p_manual is distinct from 'suspended' then automatic.recovery_at end,
    least(automatic.next_boundary, p_cooldown, p_override_until), p_at
  )
  on conflict (id) do update set
    automatic_level = excluded.automatic_level, offence_count = excluded.offence_count,
    level = excluded.level, admin_level = excluded.admin_level, override_until = excluded.override_until,
    cooldown_until = excluded.cooldown_until, recovery_eligible_at = excluded.recovery_eligible_at,
    next_recovery_at = excluded.next_recovery_at, evaluated_at = excluded.evaluated_at
  returning * into result;
  return result;
end
$$;

-- The caller owns the profile lock. Catch up each effective boundary so a
-- delayed run or a later mutation does not skip a natural level-change audit.
create function private.recover_reliability_due(p_barber uuid, p_at timestamptz)
returns boolean language plpgsql set search_path = '' as $$
declare
  previous public.barber_reliability_state;
  standing public.barber_reliability_state;
  due_at timestamptz;
  recorded_at timestamptz;
  policy jsonb := private.reliability_config();
  recovered boolean := false;
begin
  select * into previous from public.barber_reliability_state where id = p_barber;
  while previous.next_recovery_at <= p_at loop
    due_at := previous.next_recovery_at;
    standing := private.reliability_at(p_barber, due_at);
    update public.barber_reliability_state set
      automatic_level = standing.automatic_level, offence_count = standing.offence_count,
      level = standing.level, admin_level = standing.admin_level, override_until = standing.override_until,
      cooldown_until = standing.cooldown_until, recovery_eligible_at = standing.recovery_eligible_at,
      next_recovery_at = standing.next_recovery_at, evaluated_at = due_at
    where id = p_barber;
    if standing.level <> previous.level then
      recorded_at := clock_timestamp();
      insert into public.audit_logs(action, entity_type, entity_id, previous_value, new_value, reason, metadata, created_at, updated_at)
      values ('reliability.recovered', 'barber_reliability_state', p_barber,
        jsonb_build_object('level', previous.level), jsonb_build_object('level', standing.level),
        'An automatic reliability deadline elapsed.', jsonb_build_object('dueAt', due_at, 'policy', policy),
        recorded_at, recorded_at);
    end if;
    previous := standing;
    recovered := true;
  end loop;
  return recovered;
end
$$;

-- Existing qualifying cancellations are already durable and unique. Initialize
-- their projection without rewriting their pre-engine append-only history.
do $$
declare barber uuid; launch_policy jsonb := private.reliability_config(); standing public.barber_reliability_state;
  now_at timestamptz := statement_timestamp(); deadline timestamptz; updated public.barber_reliability_state;
begin
  for barber in select distinct barber_id from public.barber_reliability_events where cancellation_offence
  loop
    select * into standing from public.barber_reliability_state where id = barber;
    select max(e.created_at + (launch_policy->>'cooldownMinutes')::integer * interval '1 minute') into deadline
      from public.barber_reliability_events e
      cross join lateral private.reliability_automatic(barber, e.created_at, launch_policy) a
      where e.barber_id = barber and e.cancellation_offence
        and e.created_at > now_at - (launch_policy->>'cooldownMinutes')::integer * interval '1 minute'
        and e.created_at <= now_at
        and a.offence_count >= (launch_policy->'thresholds'->>'limited')::integer;
    updated := private.persist_reliability(barber, now_at, launch_policy,
      case when standing.level = 'suspended' then standing.level end, null,
      greatest(deadline, case when standing.cooldown_until > now_at then standing.cooldown_until end));
    if coalesce(standing.level, 'good_standing') <> updated.level then
      insert into public.audit_logs(action, entity_type, entity_id, previous_value, new_value, reason, metadata)
      values ('reliability.initialized', 'barber_reliability_state', barber,
        jsonb_build_object('level', coalesce(standing.level, 'good_standing')),
        jsonb_build_object('level', updated.level), 'Initialized from committed cancellation events.',
        jsonb_build_object('policy', launch_policy));
    end if;
  end loop;
end
$$;

-- Acquire the same parent first as booking acceptance, creation and activation.
-- The existing inner transaction retains ownership of refund obligations.
alter function public.record_booking_cancellation(uuid, uuid, timestamptz, text, integer, integer) set schema private;
revoke all on function private.record_booking_cancellation(uuid, uuid, timestamptz, text, integer, integer)
  from public, anon, authenticated, service_role;

create function public.record_booking_cancellation(
  p_booking_id uuid, p_actor_id uuid, p_evaluated_at timestamptz,
  p_rule text, p_refund_cents integer, p_inconvenience_cents integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_stripe_worker();
  perform from public.profiles where id = (
    select barber_id from public.bookings where id = p_booking_id
  ) for update;
  return private.record_booking_cancellation(
    p_booking_id, p_actor_id, p_evaluated_at, p_rule, p_refund_cents, p_inconvenience_cents
  );
end
$$;
revoke all on function public.record_booking_cancellation(uuid, uuid, timestamptz, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.record_booking_cancellation(uuid, uuid, timestamptz, text, integer, integer)
  to service_role;

create function private.prepare_reliability_offence() returns trigger
language plpgsql set search_path = '' as $$
declare previous public.barber_reliability_state; automatic record;
begin
  -- Production already owns this lock. It also serializes other trusted writers.
  perform from public.profiles where id = new.barber_id for update;
  new.created_at := clock_timestamp();
  new.policy := private.reliability_config();
  perform private.recover_reliability_due(new.barber_id, new.created_at);
  previous := private.reliability_at(new.barber_id, new.created_at);
  select * into strict automatic from private.reliability_automatic(new.barber_id, new.created_at, new.policy, true);
  new.previous_level := previous.level;
  new.resulting_level := case when previous.level = 'suspended' then previous.level else automatic.level end;
  new.possible_cooldown_until := new.created_at + (new.policy->>'cooldownMinutes')::integer * interval '1 minute';
  return new;
end
$$;

create function private.apply_reliability_offence() returns trigger
language plpgsql set search_path = '' as $$
declare previous public.barber_reliability_state; applied public.barber_reliability_state;
  automatic record; deadline timestamptz;
begin
  select * into previous from public.barber_reliability_state where id = new.barber_id;
  select * into strict automatic from private.reliability_automatic(new.barber_id, new.created_at, new.policy);
  deadline := case when automatic.offence_count >= (new.policy->'thresholds'->>'limited')::integer
    then new.possible_cooldown_until
    when previous.cooldown_until > new.created_at then previous.cooldown_until end;
  applied := private.persist_reliability(new.barber_id, new.created_at, new.policy,
    case when new.resulting_level = 'suspended' then new.resulting_level end, null, deadline);
  insert into public.audit_logs(action, entity_type, entity_id, previous_value, new_value, reason, metadata)
  values ('reliability.offence_recorded', 'barber_reliability_state', new.barber_id,
    jsonb_build_object('level', coalesce(previous.level, 'good_standing')),
    jsonb_build_object('level', applied.level, 'cooldownUntil', deadline),
    'Qualifying barber cancellation.', jsonb_build_object('eventId', new.id, 'policy', new.policy));
  return null;
end
$$;

create trigger prepare_reliability_offence before insert on public.barber_reliability_events
  for each row when (new.cancellation_offence) execute function private.prepare_reliability_offence();
create trigger apply_reliability_offence after insert on public.barber_reliability_events
  for each row when (new.cancellation_offence) execute function private.apply_reliability_offence();

-- The correction excludes its target from both the current count and any
-- surviving offence's historical trigger count. Original evidence stays intact.
create function private.corrected_reliability_cooldown(p_barber uuid, p_at timestamptz, p_exclude uuid)
returns timestamptz language sql stable set search_path = '' as $$
  select max(candidate.deadline)
  from (
    select e.id, e.created_at, e.policy, e.possible_cooldown_until as deadline
      from public.barber_reliability_events e
      where e.barber_id = p_barber and e.cancellation_offence
        and e.possible_cooldown_until > p_at
    union all
    select e.id, e.created_at, cfg.policy,
      e.created_at + (cfg.policy->>'cooldownMinutes')::integer * interval '1 minute'
      from public.barber_reliability_events e
      cross join lateral (select value as policy from private.platform_config
        where key = 'barber_reliability_pre_engine_policy') cfg
      where e.barber_id = p_barber and e.cancellation_offence and e.policy is null
        and e.created_at > p_at - (cfg.policy->>'cooldownMinutes')::integer * interval '1 minute'
  ) candidate
  cross join lateral private.reliability_automatic(p_barber, candidate.created_at, candidate.policy, false, p_exclude) a
  where candidate.created_at <= p_at and candidate.id <> p_exclude
    and not exists (
      select from public.barber_reliability_events c where c.corrected_event_id = candidate.id
    )
    and a.offence_count >= (candidate.policy->'thresholds'->>'limited')::integer
$$;

create function public.apply_barber_reliability_admin(
  p_admin uuid, p_barber uuid, p_to_level public.reliability_level, p_reason text, p_correction uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  at_time timestamptz; policy jsonb; automatic record; manual_level public.reliability_level;
  previous public.barber_reliability_state; applied public.barber_reliability_state;
  event_id uuid; audit_id uuid; override_ends timestamptz; cooldown timestamptz;
begin
  if auth.role() is distinct from 'service_role' then
    raise insufficient_privilege using message = 'forbidden';
  end if;
  perform from public.profiles where id = p_admin and role = 'admin' for share;
  if not found then raise insufficient_privilege using message = 'forbidden'; end if;
  if p_reason is null or p_reason !~ '[^[:space:]]' then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = '{"reason":"Required."}';
  end if;
  if p_to_level is null then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = '{"toLevel":"Required."}';
  end if;
  perform from public.profiles where id = p_barber and role = 'barber' for update;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;

  at_time := clock_timestamp();
  policy := private.reliability_config();
  perform private.recover_reliability_due(p_barber, at_time);
  previous := private.reliability_at(p_barber, at_time);
  cooldown := case when previous.cooldown_until > at_time then previous.cooldown_until end;
  if p_correction is not null then
    if not exists (
      select from public.barber_reliability_events e where e.id = p_correction
        and e.barber_id = p_barber and e.cancellation_offence
        and not exists (select from public.barber_reliability_events c where c.corrected_event_id = e.id)
    ) then
      raise sqlstate 'PT422' using message = 'validation_failed',
        detail = '{"correctedEventId":"Choose an active offence for this barber."}';
    end if;
    select * into strict automatic from private.reliability_automatic(p_barber, at_time, policy, false, p_correction);
    if previous.level = 'suspended' then manual_level := 'suspended'; end if;
    if p_to_level <> coalesce(manual_level, automatic.level) then
      raise sqlstate 'PT409' using message = 'reliability_changed';
    end if;
    cooldown := private.corrected_reliability_cooldown(p_barber, at_time, p_correction);
  else
    select * into strict automatic from private.reliability_automatic(p_barber, at_time, policy);
    if p_to_level = 'suspended' and previous.level <> 'suspended'
      and automatic.offence_count < (policy->'thresholds'->>'suspension_review')::integer
    then
      raise sqlstate 'PT409' using message = 'suspension_not_eligible';
    end if;
    manual_level := p_to_level;
    if manual_level <> 'suspended' then override_ends := automatic.next_level_change; end if;
  end if;

  insert into public.barber_reliability_events(
    barber_id, corrected_event_id, admin_level, actor_id, reason, previous_level, resulting_level, policy, created_at
  ) values (
    p_barber, p_correction, case when p_correction is null then manual_level end,
    p_admin, btrim(p_reason), previous.level, coalesce(manual_level, automatic.level), policy, at_time
  ) returning id into event_id;
  applied := private.persist_reliability(p_barber, at_time, policy, manual_level, override_ends, cooldown);

  insert into public.audit_logs(actor_id, actor_role, action, entity_type, entity_id,
    previous_value, new_value, reason, metadata)
  values (p_admin, 'admin', 'reliability.admin_adjusted', 'barber_reliability_state', p_barber,
    jsonb_build_object('level', previous.level, 'cooldownUntil', previous.cooldown_until),
    jsonb_build_object('level', applied.level, 'cooldownUntil', cooldown, 'overrideUntil', override_ends),
    btrim(p_reason), jsonb_build_object('eventId', event_id, 'correctedEventId', p_correction, 'policy', policy))
  returning id into audit_id;
  return jsonb_build_object('barberId', p_barber, 'level', applied.level, 'previousLevel', previous.level,
    'eventId', event_id, 'overriddenByAdmin', true, 'auditLogId', audit_id);
end
$$;
revoke all on function public.apply_barber_reliability_admin(uuid, uuid, public.reliability_level, text, uuid)
  from public, anon, authenticated;
grant execute on function public.apply_barber_reliability_admin(uuid, uuid, public.reliability_level, text, uuid)
  to service_role;

-- Reuse the existing owner route and response fields. Its snapshot must use
-- the same server instant and source as its activation guard.
create or replace function public.get_available_now_state(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  server_now timestamptz := clock_timestamp();
  current_session public.available_now_sessions;
  standing public.barber_reliability_state;
  bounds jsonb;
  max_hours numeric;
  area jsonb;
  session_json jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(
    select 1 from public.profiles where id=p_user_id and role='barber'
  ) then raise insufficient_privilege using message='available_now_forbidden'; end if;
  select value into bounds from private.platform_config where key='available_now_session_radius_km';
  select (value::text)::numeric into max_hours from private.platform_config where key='available_now_session_max_hours';
  standing := private.reliability_at(p_user_id, server_now);
  select * into current_session from public.available_now_sessions where barber_id=p_user_id
    order by (status='active') desc,updated_at desc,id desc limit 1;
  if found then
    select jsonb_build_object('id',id,'label',label) into area from public.public_areas where id=current_session.public_area_id;
    session_json := jsonb_build_object('id',current_session.id,'status',current_session.status,
      'isActive',coalesce(current_session.status='active' and current_session.available_until>server_now
        and current_session.radius_km is not null and current_session.location_source is not null and area is not null,false),
      'radiusKm',current_session.radius_km,'availableUntil',current_session.available_until,
      'locationSource',current_session.location_source,'approximateArea',area);
  end if;
  return jsonb_build_object('serverNow',server_now,
    'config',jsonb_build_object('minRadiusKm',(bounds->>'min')::numeric,'maxRadiusKm',(bounds->>'max')::numeric,'maxHours',max_hours),
    'onboardingEligible',exists(select 1 from private.connect_eligible_barbers where barber_id=p_user_id),
    'reliability',jsonb_build_object('level',coalesce(standing.level,'good_standing'),
      'cooldownUntil',standing.cooldown_until,'recoveryEligibleAt',standing.recovery_eligible_at,
      'reviewRequired',coalesce(standing.level in ('restricted','suspended'),false),
      'requiresHumanReinstatement',coalesce(standing.level='suspended',false),
      'availableNowAllowed',(standing.level <> 'suspended' and (standing.cooldown_until is null or standing.cooldown_until <= server_now))),
    'session',session_json);
end $$;

create table private.reliability_recovery_runs (
  id bigint generated always as identity primary key,
  mode text not null check (mode in ('primary', 'reconcile')),
  finished_at timestamptz not null,
  processed integer not null check (processed >= 0),
  failed integer not null check (failed >= 0)
);
alter table private.reliability_recovery_runs enable row level security;
revoke all on private.reliability_recovery_runs from public, anon, authenticated, service_role;
revoke all on sequence private.reliability_recovery_runs_id_seq from public, anon, authenticated, service_role;
create index reliability_run_retention on private.reliability_recovery_runs(finished_at, id);
create index reliability_run_primary_heartbeat on private.reliability_recovery_runs(finished_at desc)
  where mode = 'primary' and failed = 0;
create index reliability_run_failures on private.reliability_recovery_runs(finished_at desc) where failed > 0;

create function private.run_reliability_recovery(p_mode text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  operations jsonb := private.reliability_operations();
  batch_size integer := (operations->>'batchSize')::integer;
  sweep_at timestamptz := clock_timestamp();
  retention_at timestamptz := sweep_at - (operations->>'runRetentionDays')::integer * interval '24 hours';
  target uuid; processed integer := 0; failed integer := 0;
begin
  if p_mode is null or p_mode not in ('primary', 'reconcile') or coalesce(batch_size, 0) <= 0 then
    raise invalid_parameter_value;
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended('quicktrimr.reliability_recovery', 0)) then
    return '{"skipped":true}'::jsonb;
  end if;

  -- Neither schedule relies on a queue row or a separate durable claim. A
  -- cancelled transaction releases its locks and leaves the same deadline due.
  for target in
    select p.id from public.barber_reliability_state r join public.profiles p on p.id = r.id
    where r.next_recovery_at <= sweep_at
    order by r.next_recovery_at, r.id limit batch_size for update of p skip locked
  loop
    begin
      if private.recover_reliability_due(target, clock_timestamp()) then
        processed := processed + 1;
      end if;
    exception when others then
      failed := failed + 1;
    end;
  end loop;

  insert into private.reliability_recovery_runs(mode, finished_at, processed, failed)
    values (p_mode, clock_timestamp(), processed, failed);
  delete from private.reliability_recovery_runs where id in (
    select id from private.reliability_recovery_runs
    where finished_at < retention_at order by finished_at, id limit batch_size
  );
  if to_regclass('cron.job_run_details') is not null then
    delete from cron.job_run_details where runid in (
      select d.runid from cron.job_run_details d join cron.job j using (jobid)
      where j.jobname in ('quicktrimr.reliability_recovery.primary', 'quicktrimr.reliability_recovery.reconcile')
        and d.end_time < retention_at order by d.runid limit batch_size
    );
  end if;
  return jsonb_build_object('processed', processed, 'failed', failed);
end
$$;

create function private.reliability_recovery_health() returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  scheduler_failure timestamptz;
begin
  if to_regclass('cron.job_run_details') is not null then
    select max(d.end_time) into scheduler_failure from cron.job_run_details d join cron.job j using (jobid)
    where j.jobname in ('quicktrimr.reliability_recovery.primary', 'quicktrimr.reliability_recovery.reconcile')
      and d.status = 'failed'
      and d.end_time >= statement_timestamp() -
        (private.reliability_operations()->>'staleHeartbeatSeconds')::integer * interval '1 second';
  end if;
  return jsonb_build_object(
    'serverNow', statement_timestamp(),
    'primaryHeartbeat', (select max(finished_at) from private.reliability_recovery_runs where mode = 'primary' and failed = 0),
    'lastFailureAt', greatest(scheduler_failure,
      (select max(finished_at) from private.reliability_recovery_runs where failed > 0)),
    'oldestDueAt', (select min(next_recovery_at) from public.barber_reliability_state where next_recovery_at <= statement_timestamp())
  );
end
$$;

revoke all on function
  private.reliability_config(),
  private.reliability_operations(),
  private.reliability_automatic(uuid, timestamptz, jsonb, boolean, uuid),
  private.reliability_at(uuid, timestamptz),
  private.persist_reliability(uuid, timestamptz, jsonb, public.reliability_level, timestamptz, timestamptz),
  private.recover_reliability_due(uuid, timestamptz),
  private.prepare_reliability_offence(),
  private.apply_reliability_offence(),
  private.corrected_reliability_cooldown(uuid, timestamptz, uuid),
  private.run_reliability_recovery(text),
  private.reliability_recovery_health()
from public, anon, authenticated, service_role;

commit;
