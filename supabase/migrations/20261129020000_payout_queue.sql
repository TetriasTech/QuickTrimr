-- TRIMR-69 / P3-T10. Durable weekly run receipts and atomic earning allocation.
begin;

-- CFG-PAYOUT-SCHEDULE and CFG-PAYOUT-MIN-CENTS.
insert into private.platform_config(key, value) values
  ('payout_schedule', '{"frequency":"weekly","weekday":"Monday","time":"10:00","timezone":"Australia/Sydney"}'),
  ('payout_min_cents', '1');

create table private.payout_queue_runs (
  week_start date primary key,
  scheduled_cutoff timestamptz not null unique,
  schedule jsonb not null,
  minimum_cents integer not null check (minimum_cents > 0),
  queued_at timestamptz,
  batch_id uuid unique references public.payout_batches(id) on delete restrict,
  item_count integer not null default 0,
  total_cents bigint not null default 0,
  check (
    (batch_id is null and item_count = 0 and total_cents = 0)
    or (queued_at is not null and batch_id is not null and item_count > 0 and total_cents > 0)
  )
);
create index payout_queue_due_idx on private.payout_queue_runs(scheduled_cutoff) where queued_at is null;

-- Unqueued balances have their own hold. No synthetic batch or Stripe identity.
create table private.payout_account_holds (
  barber_id uuid primary key references public.barber_profiles(id) on delete restrict,
  week_start date not null references private.payout_queue_runs(week_start) on delete restrict,
  balance_cents bigint not null check (balance_cents > 0),
  reason text not null,
  next_action text not null,
  opened_at timestamptz not null,
  resolved_at timestamptz
);

-- P3-T03 already binds bank payout IDs to per-barber items. Every later
-- provider attempt has a durable identity. Queueing never creates an attempt.
alter table private.stripe_payout_mappings add unique (item_id, stripe_payout_id);
create table private.stripe_payout_attempts (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.payout_batch_items(id) on delete restrict,
  operation text not null check (operation in ('transfer', 'bank_payout')),
  idempotency_key text generated always as (item_id::text || ':' || operation || ':' || id::text) stored unique,
  stripe_transfer_id text unique check (stripe_transfer_id ~ '^tr_[A-Za-z0-9]+$'),
  stripe_payout_id text unique,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (item_id, stripe_payout_id)
    references private.stripe_payout_mappings(item_id, stripe_payout_id) on delete restrict,
  check (
    (operation = 'transfer' and stripe_payout_id is null)
    or (operation = 'bank_payout' and stripe_transfer_id is null)
  )
);
create index stripe_payout_attempts_item_idx on private.stripe_payout_attempts(item_id);
create unique index stripe_payout_one_funding_idx on private.stripe_payout_attempts(item_id)
  where stripe_transfer_id is not null;

-- This existing primary key protects the obligation even after a terminal
-- failure or cancellation. Never delete or change a link to retry payment.
create trigger reject_append_only_mutation before update or delete on private.stripe_payout_earning_links
  for each row execute function private.reject_append_only_mutation();
create trigger reject_append_only_truncate before truncate on private.stripe_payout_earning_links
  for each statement execute function private.reject_append_only_mutation();

create unique index payout_batch_one_item_per_barber_idx on public.payout_batch_items(batch_id, barber_id);
create index earning_payout_availability_idx on public.barber_earnings(available_at, booking_id)
  where status = 'available' and barber_net_cents > 0;

alter table private.payout_queue_runs enable row level security;
alter table private.payout_account_holds enable row level security;
alter table private.stripe_payout_attempts enable row level security;
revoke all on private.payout_queue_runs, private.payout_account_holds, private.stripe_payout_attempts
  from public, anon, authenticated, service_role;

-- A schedule definition plus an ISO week yields a single local instant.
-- Resolve the wall time using that date's timezone rules before persisting it.
create function private.payout_cutoff(p_week_start date, p_schedule jsonb) returns timestamptz
language plpgsql stable strict set search_path = '' as $$
declare
  weekday integer := array_position(
    array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'],
    p_schedule->>'weekday'
  );
begin
  if extract(isodow from p_week_start) <> 1
    or p_schedule->>'frequency' is distinct from 'weekly'
    or weekday is null or p_schedule->>'time' is null or p_schedule->>'timezone' is null
  then
    raise invalid_parameter_value using message = 'invalid_payout_schedule';
  end if;
  return (p_week_start + (weekday - 1) + (p_schedule->>'time')::time)
    at time zone (p_schedule->>'timezone');
end;
$$;

-- Schedule installation and recovery belong to P3-T11. Only trusted database
-- code can register a period. A retry preserves the first recorded config.
create function private.register_payout_run(p_week_start date) returns timestamptz
language plpgsql set search_path = '' as $$
declare
  snapshot jsonb;
  minimum integer;
  cutoff timestamptz;
begin
  select scheduled_cutoff into cutoff from private.payout_queue_runs where week_start = p_week_start;
  if found then return cutoff; end if;
  select schedule.value, (minimum_balance.value #>> '{}')::integer into strict snapshot, minimum
    from private.platform_config schedule cross join private.platform_config minimum_balance
    where schedule.key = 'payout_schedule' and minimum_balance.key = 'payout_min_cents';
  insert into private.payout_queue_runs(week_start, scheduled_cutoff, schedule, minimum_cents)
    values (p_week_start, private.payout_cutoff(p_week_start, snapshot), snapshot, minimum)
    on conflict (week_start) do nothing;
  select scheduled_cutoff into strict cutoff from private.payout_queue_runs where week_start = p_week_start;
  return cutoff;
end;
$$;

create function private.queue_payout_run(p_week_start date) returns jsonb
language plpgsql set search_path = '' as $$
declare
  run private.payout_queue_runs;
  booking_ids uuid[];
  replay boolean;
  recorded_at timestamptz;
begin
  -- Serialize allocation across due periods as well as same-period retries.
  perform pg_advisory_xact_lock(hashtextextended('quicktrimr.payout.queue', 0));
  select * into run from private.payout_queue_runs where week_start = p_week_start for update;
  if not found or run.scheduled_cutoff > clock_timestamp() then
    raise sqlstate 'PT409' using message = 'payout_not_due';
  end if;
  replay := run.queued_at is not null;
  if not replay then
    -- The release, cancellation and financial review writers take the booking
    -- lock before changing eligibility. Re-read dependent facts after waiting.
    select array(
      select b.id from public.barber_earnings e join public.bookings b on b.id = e.booking_id
      where e.status = 'available' and e.available_at < run.scheduled_cutoff
        and e.barber_net_cents > 0
        and not exists (select from private.stripe_payout_earning_links l where l.earning_id = e.id)
      order by b.id for update of b
    ) into booking_ids;
    perform from public.barber_earnings e where e.booking_id = any(booking_ids)
      order by e.id for update;
    perform from private.stripe_connect_accounts a
      where exists (select from public.barber_earnings e
        where e.booking_id = any(booking_ids) and e.barber_id = a.barber_id)
      order by a.barber_id for share;
    recorded_at := clock_timestamp();

    with candidates as materialized (
      select e.id, e.barber_id, e.barber_net_cents,
        case
          when eligible.barber_id is not null and a.stripe_account_id is not null then null
          when a.stripe_account_id is null then 'Stripe Connect onboarding is incomplete.'
          when not a.payouts_enabled then 'Stripe bank payouts are disabled for this account.'
          else 'Stripe Connect verification is required.'
        end as reason,
        case
          when a.stripe_account_id is null then 'Complete Stripe onboarding.'
          else 'Review and correct the account in Stripe.'
        end as next_action
      from public.barber_earnings e join public.bookings b on b.id = e.booking_id
      left join private.stripe_connect_accounts a on a.barber_id = e.barber_id
      left join private.connect_eligible_barbers eligible on eligible.barber_id = e.barber_id
      left join private.booking_cancellations c on c.booking_id = b.id
      where e.booking_id = any(booking_ids)
        and e.status = 'available' and e.available_at < run.scheduled_cutoff and e.barber_net_cents > 0
        and (b.status in ('completed', 'admin_resolved')
          or (b.status = 'cancelled' and c.status = 'succeeded' and c.inconvenience_cents = e.barber_net_cents))
        and not exists (select from public.disputes d where d.booking_id = b.id
          and d.status in ('open', 'under_review'))
        and not private.has_stripe_payment_review_hold(b.id)
        and not exists (select from private.stripe_payout_earning_links l where l.earning_id = e.id)
    ), totals as materialized (
      select barber_id, sum(barber_net_cents) as cents, reason, next_action from candidates
      group by barber_id, reason, next_action
      having sum(barber_net_cents) >= run.minimum_cents
    ), held as (
      insert into private.payout_account_holds as prior
        (barber_id, week_start, balance_cents, reason, next_action, opened_at)
      select barber_id, run.week_start, cents, reason, next_action, recorded_at
      from totals where reason is not null
      on conflict (barber_id) do update
        set week_start = excluded.week_start, balance_cents = excluded.balance_cents,
          reason = excluded.reason, next_action = excluded.next_action,
          opened_at = case when prior.resolved_at is null then prior.opened_at else excluded.opened_at end,
          resolved_at = null
        where prior.week_start <= excluded.week_start
      returning barber_id
    ), cleared as (
      update private.payout_account_holds h set resolved_at = recorded_at
      where h.resolved_at is null and h.week_start <= run.week_start
        and not exists (select from totals t where t.barber_id = h.barber_id and t.reason is not null)
      returning h.barber_id
    ), batch as (
      insert into public.payout_batches(status)
        select 'queued' where exists (select from totals where reason is null)
        returning id
    ), items as (
      insert into public.payout_batch_items(batch_id, barber_id, status, barber_net_cents)
        select batch.id, t.barber_id, 'queued', t.cents from batch cross join totals t where t.reason is null
        returning id, batch_id, barber_id, barber_net_cents
    ), allocation as (
      insert into private.stripe_payout_earning_links(earning_id, item_id)
        select c.id, i.id from items i join candidates c using (barber_id)
        returning earning_id, item_id
    ), moved as (
      update public.barber_earnings e set status = 'queued_for_payout'
        from allocation a where e.id = a.earning_id returning e.id, a.item_id
    ), earning_logs as (
      insert into public.audit_logs(action, entity_type, entity_id, previous_value, new_value)
        select 'earning.queued_for_payout', 'barber_earnings', id, jsonb_build_object('status', 'available'),
          jsonb_build_object('status', 'queued_for_payout', 'payoutItemId', item_id)
        from moved
    ), item_logs as (
      insert into public.audit_logs(action, entity_type, entity_id, new_value)
        select 'payout_item.queued', 'payout_batch_items', id,
          jsonb_build_object('status', 'queued', 'batchId', batch_id, 'totalCents', barber_net_cents)
        from items
    ), hold_logs as (
      insert into public.audit_logs(action, entity_type, entity_id, reason, new_value)
        select 'payout_account.held', 'barber_profiles', t.barber_id, t.reason,
          jsonb_build_object('totalCents', t.cents, 'nextAction', t.next_action)
        from totals t join held h using (barber_id)
        union all
        select 'payout_account.hold_cleared', 'barber_profiles', barber_id, null,
          jsonb_build_object('resolvedAt', recorded_at) from cleared
    )
    update private.payout_queue_runs
      set queued_at = recorded_at, batch_id = (select id from batch),
        item_count = (select count(*) from items),
        total_cents = (select coalesce(sum(barber_net_cents), 0) from items)
      where week_start = run.week_start returning * into run;

    if run.batch_id is not null then
      insert into public.audit_logs(action, entity_type, entity_id, new_value)
        values ('payout_batch.queued', 'payout_batches', run.batch_id,
          jsonb_build_object('status', 'queued', 'scheduledCutoff', run.scheduled_cutoff,
            'itemCount', run.item_count, 'totalCents', run.total_cents));
    end if;
  end if;
  if run.batch_id is null then
    return jsonb_build_object('batchId', null, 'itemCount', 0, 'totalCents', 0);
  end if;
  return jsonb_build_object('batchId', run.batch_id, 'itemCount', run.item_count,
    'totalCents', run.total_cents, 'scheduledCutoff', run.scheduled_cutoff,
    'status', 'queued', 'idempotent', replay);
end;
$$;

create function public.queue_payout_batch(p_execute boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  due_week date;
begin
  perform private.require_stripe_worker();
  if p_execute is null then return null; end if; -- shared no-effect validation probe
  if not p_execute then raise invalid_parameter_value; end if;
  select week_start into due_week from private.payout_queue_runs
    where scheduled_cutoff <= statement_timestamp() and queued_at is null order by scheduled_cutoff limit 1;
  if not found then
    select week_start into due_week from private.payout_queue_runs
      where scheduled_cutoff <= statement_timestamp() order by scheduled_cutoff desc limit 1;
  end if;
  return private.queue_payout_run(due_week);
end;
$$;

revoke all on function private.payout_cutoff(date, jsonb), private.register_payout_run(date),
  private.queue_payout_run(date), public.queue_payout_batch(boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.queue_payout_batch(boolean) to service_role;

commit;
