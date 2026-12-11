-- P6-T02. Outbound requests happen after the database commits its claims.
begin;

create table private.booking_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  intent_id uuid not null references private.booking_push_intents(id) on delete restrict,
  registration_revision uuid not null,
  state text not null default 'pending'
    check (state in ('pending', 'submitting', 'receipt_due', 'handed_off', 'failed', 'unknown', 'skipped')),
  due_at timestamptz not null,
  attempted_at timestamptz,
  attempt_count integer not null default 0,
  ticket_id uuid,
  accepted_at timestamptz,
  outcome_at timestamptz,
  unique (intent_id, registration_revision)
);
create index booking_push_deliveries_due_idx on private.booking_push_deliveries (state, due_at, id)
  where state in ('pending', 'submitting', 'receipt_due');

create table private.booking_push_runs (
  id uuid primary key,
  started_at timestamptz not null,
  finished_at timestamptz,
  failed boolean not null default false
);
create index booking_push_runs_started_idx on private.booking_push_runs (started_at desc);
create table private.booking_push_worker (
  singleton boolean primary key default true check (singleton),
  lease uuid,
  lease_until timestamptz,
  last_started_at timestamptz
);
insert into private.booking_push_worker default values;

alter table private.booking_push_deliveries enable row level security;
alter table private.booking_push_runs enable row level security;
alter table private.booking_push_worker enable row level security;
revoke all on private.booking_push_deliveries, private.booking_push_runs, private.booking_push_worker
  from public, anon, authenticated, service_role;

create function private.booking_push_config() returns jsonb
language sql stable set search_path = '' as $$
  select value from private.platform_config where key = 'booking_push_worker_operations';
$$;
create function private.require_booking_push_worker() returns void
language plpgsql stable set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege using message = 'forbidden'; end if;
end $$;
create function private.require_booking_push_lease(p_lease uuid) returns timestamptz
language plpgsql set search_path = '' as $$
declare lease_expiry timestamptz;
begin
  perform private.require_booking_push_worker();
  select lease_until into lease_expiry from private.booking_push_worker
    where singleton and lease = p_lease and lease_until > clock_timestamp() for update;
  if not found then raise sqlstate 'PT409' using message = 'stale_worker_lease'; end if;
  return lease_expiry;
end $$;

create function private.booking_push_eligible(intent private.booking_push_intents, at_time timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select intent.expires_at > at_time and case intent.kind
    when 'request_received' then exists (
      select from public.booking_requests r
      join public.payments p on p.booking_request_id = r.id
      where r.id = intent.subject_id and r.barber_id = intent.recipient_id and r.status = 'pending'
        and r.expires_at > at_time and p.status = 'authorised' and p.request_authorised_at is not null
        and p.authorisation_expires_at > at_time
    )
    when 'on_the_way' then exists (
      select from public.bookings b where b.id = intent.subject_id and b.status = 'on_the_way'
    )
    when 'completion_prompt' then exists (
      select from public.bookings b where b.id = intent.subject_id and b.status = 'completed_by_barber'
        and b.client_respond_by > at_time
    )
    when 'final_warning' then exists (
      select from public.bookings b where b.id = intent.subject_id and b.status = 'completion_prompt_sent'
        and b.client_respond_by > at_time
    )
    when 'capture_failed' then exists (
      select from public.bookings b join public.payments p on p.booking_id = b.id
      where b.id = intent.subject_id and b.status = 'accepted_pending_payment' and p.id = intent.source_id
        and p.status = 'capture_failed' and (p.recovery_deadline is null or p.recovery_deadline > at_time)
    )
    when 'review_prompt' then not exists (
      select from public.reviews r where r.booking_id = intent.subject_id
    )
    else true end;
$$;

create function public.start_booking_push_run(p_validate_only boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb := private.booking_push_config();
  at_time timestamptz := clock_timestamp();
  run_id uuid := gen_random_uuid();
  prior_lease uuid;
begin
  perform private.require_booking_push_worker();
  if p_validate_only then return null; end if;
  select lease into prior_lease from private.booking_push_worker where singleton
    and (lease is null or lease_until <= at_time) for update skip locked;
  if not found then return null; end if;
  update private.booking_push_runs set finished_at = at_time, failed = true
    where id = prior_lease and finished_at is null;
  update private.booking_push_worker set lease = run_id, last_started_at = at_time,
    lease_until = at_time + make_interval(secs => (cfg->>'staleHeartbeatSeconds')::integer)
    where singleton;
  insert into private.booking_push_runs (id, started_at) values (run_id, at_time);
  delete from private.booking_push_runs
    where started_at < at_time - make_interval(days => (cfg->>'runRetentionDays')::integer);
  return run_id;
end $$;

create function public.take_booking_push_work(p_lease uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  lease_expiry timestamptz := private.require_booking_push_lease(p_lease);
  cfg jsonb := private.booking_push_config();
  limit_count integer := (cfg->>'batchSize')::integer;
  at_time timestamptz := clock_timestamp();
  ambiguous_count integer;
  messages jsonb;
  receipts jsonb;
begin
  -- Only an expired submission is ambiguous. An untouched intent or pending
  -- delivery stays discoverable and does not consume an attempt.
  with abandoned as (
    select id from private.booking_push_deliveries
    where state = 'submitting' and due_at <= at_time order by due_at, id limit limit_count
  )
  update private.booking_push_deliveries d set state = 'unknown', outcome_at = at_time
    from abandoned where d.id = abandoned.id;
  get diagnostics ambiguous_count = row_count;

  with due as (
    select * from private.booking_push_intents
    where scheduled_at is null and occurred_at <= at_time order by occurred_at, id limit limit_count
  ), scheduled as (
    update private.booking_push_intents i set scheduled_at = at_time from due
      where i.id = due.id returning i.id
  )
  insert into private.booking_push_deliveries (intent_id, registration_revision, due_at)
  select i.id, r.revision, i.occurred_at from scheduled s
  join private.booking_push_intents i on i.id = s.id
  cross join lateral public.list_push_device_registrations(i.recipient_id) r
  where private.booking_push_eligible(i, at_time)
  on conflict (intent_id, registration_revision) do nothing;

  -- Read the current registration immediately before the send. A changed
  -- revision can neither receive this send nor be invalidated by its receipt.
  with candidates as (
    select d.id, d.intent_id, d.registration_revision from private.booking_push_deliveries d
    where d.state = 'pending' and d.due_at <= at_time order by d.due_at, d.id limit limit_count
  ), ready as materialized (
    select d.id, i.kind, i.subject_id, i.expires_at, r.expo_push_token
    from candidates d join private.booking_push_intents i on i.id = d.intent_id
    left join lateral (
      select registration.expo_push_token
      from public.list_push_device_registrations(i.recipient_id) registration
      where registration.revision = d.registration_revision and private.booking_push_eligible(i, at_time)
    ) r on true
  ), claimed as (
    update private.booking_push_deliveries d
    set state = case when r.expo_push_token is null then 'skipped' else 'submitting' end,
      attempted_at = case when r.expo_push_token is not null then at_time else d.attempted_at end,
      attempt_count = d.attempt_count + case when r.expo_push_token is null then 0 else 1 end,
      due_at = lease_expiry,
      outcome_at = case when r.expo_push_token is null then at_time end
    from ready r where d.id = r.id returning r.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'kind', d.kind, 'expiresAt', floor(extract(epoch from d.expires_at))::bigint,
    'token', d.expo_push_token, 'review',
    case when d.kind = 'review_prompt' then jsonb_build_object(
      'facts', private.booking_review_facts(b), 'windowDays', private.review_deadline_days(),
      'serverNow', private.review_instant(at_time)) end
  )), '[]'::jsonb) into messages
    from claimed d left join public.bookings b on d.kind = 'review_prompt' and b.id = d.subject_id
    where d.expo_push_token is not null;

  with due as (
    select id, ticket_id, accepted_at + make_interval(hours => (cfg->>'receiptRetentionHours')::integer) as cutoff
    from private.booking_push_deliveries
    where state = 'receipt_due' and due_at <= at_time order by due_at, id limit limit_count
  ), expired as (
    update private.booking_push_deliveries d set state = 'unknown', outcome_at = at_time
      from due where d.id = due.id and due.cutoff <= at_time returning d.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', due.id, 'ticketId', due.ticket_id))
    filter (where due.cutoff > at_time), '[]'::jsonb), count(expired.id) + ambiguous_count
    into receipts, ambiguous_count from due left join expired using (id);

  return jsonb_build_object('messages', messages, 'receipts', receipts, 'ambiguous', ambiguous_count);
end $$;

create function public.record_booking_push_results(p_lease uuid, p_results jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  lease_expiry timestamptz := private.require_booking_push_lease(p_lease);
  cfg jsonb := private.booking_push_config();
  at_time timestamptz := clock_timestamp();
  receipt_delay interval := make_interval(mins => (cfg->>'receiptPollMinutes')::integer);
  failures integer;
  invalid_revisions uuid[];
begin
  with decisions as (
    select d.id, d.registration_revision, r.ticket_id, r.state,
      case when r.state = 'retry' and d.attempt_count <= jsonb_array_length(cfg->'retryDelaySeconds')
        then at_time + make_interval(secs => (cfg->'retryDelaySeconds'->>(d.attempt_count - 1))::integer)
      end as next_attempt, i.expires_at,
      d.accepted_at + make_interval(hours => (cfg->>'receiptRetentionHours')::integer) as receipt_cutoff
    from jsonb_to_recordset(p_results) r(id uuid, state text, ticket_id uuid)
    join private.booking_push_deliveries d on d.id = r.id
    join private.booking_push_intents i on i.id = d.intent_id
    where ((d.state = 'submitting' and d.due_at = lease_expiry and r.state in
        ('accepted', 'retry', 'invalid', 'failed', 'unknown', 'skipped'))
      or (d.state = 'receipt_due' and d.due_at <= at_time and r.state in
        ('handed_off', 'invalid', 'failed', 'receipt_pending', 'retry')))
      and (r.state <> 'accepted' or r.ticket_id is not null)
  ), recorded as (
    update private.booking_push_deliveries d
    set state = case r.state
        when 'accepted' then 'receipt_due'
        when 'receipt_pending' then 'receipt_due'
        when 'retry' then case when r.next_attempt < r.expires_at then 'pending' else 'failed' end
        when 'invalid' then 'failed' else r.state end,
      due_at = case r.state
        when 'accepted' then at_time + receipt_delay
        when 'receipt_pending' then least(at_time + receipt_delay, r.receipt_cutoff)
        when 'retry' then coalesce(r.next_attempt, at_time)
        else at_time end,
      ticket_id = coalesce(r.ticket_id, d.ticket_id),
      accepted_at = case when r.state = 'accepted' then at_time else d.accepted_at end,
      outcome_at = at_time
    from decisions r where d.id = r.id
    returning d.state, r.state as provider_state, r.registration_revision
  )
  select count(*) filter (where state in ('failed', 'unknown')),
    array_agg(distinct registration_revision) filter (where provider_state = 'invalid')
    into failures, invalid_revisions from recorded;
  -- Conditional invalidation and its audit are owned by the registration slice.
  perform public.invalidate_push_device_registration(revision, 'DeviceNotRegistered')
    from unnest(invalid_revisions) as revision;
  return failures;
end $$;

create function public.finish_booking_push_run(p_lease uuid, p_failed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_booking_push_lease(p_lease);
  update private.booking_push_runs set finished_at = clock_timestamp(), failed = p_failed
    where id = p_lease;
  update private.booking_push_worker set lease = null, lease_until = null where singleton;
end $$;

create function private.booking_push_health() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'serverNow', statement_timestamp(),
    'lastFailureAt', (select finished_at from private.booking_push_runs where failed
      order by started_at desc limit 1),
    'stale', w.last_started_at is null or w.last_started_at < statement_timestamp()
      - make_interval(secs => (cfg->>'staleHeartbeatSeconds')::integer),
    'overdue', coalesce(least(
      (select occurred_at from private.booking_push_intents where scheduled_at is null order by occurred_at, id limit 1),
      (select due_at from private.booking_push_deliveries where state = 'pending' order by due_at, id limit 1),
      (select due_at from private.booking_push_deliveries where state = 'receipt_due' order by due_at, id limit 1)
    ) < statement_timestamp() - make_interval(secs => (cfg->>'overdueSeconds')::integer), false),
    'checkSeconds', (cfg->>'healthCheckSeconds')::integer
  )
  from private.booking_push_worker w cross join private.booking_push_config() cfg
  where w.singleton;
$$;

revoke all on function private.booking_push_config(), private.require_booking_push_worker(),
  private.require_booking_push_lease(uuid), private.booking_push_eligible(private.booking_push_intents, timestamptz),
  private.booking_push_health(), public.start_booking_push_run(boolean), public.take_booking_push_work(uuid),
  public.record_booking_push_results(uuid, jsonb), public.finish_booking_push_run(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.start_booking_push_run(boolean), public.take_booking_push_work(uuid),
  public.record_booking_push_results(uuid, jsonb), public.finish_booking_push_run(uuid, boolean)
  to service_role;

create index booking_push_admin_payout_attention_idx on private.payout_notice_events (occurred_at desc, id desc)
  where notify_admin;

create function public.get_latest_payout_attention_notice() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_active_dashboard_admin();
  return jsonb_build_object('occurredAt', (
    select occurred_at from private.payout_notice_events where notify_admin
    order by occurred_at desc, id desc limit 1
  ));
end $$;
revoke all on function public.get_latest_payout_attention_notice() from public, anon, authenticated, service_role;
grant execute on function public.get_latest_payout_attention_notice() to authenticated;

commit;
