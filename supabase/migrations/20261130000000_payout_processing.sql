-- P3-T11 / TRIMR-70. Private dispatch, attempts, and payout projections.
begin;

insert into private.platform_config(key, value) values ('payout_worker_operations',
  '{"sweepSeconds":60,"batchSize":20,"concurrency":4,"perBarberConcurrency":1,"claimSeconds":120,"healthCheckSeconds":60,"staleHeartbeatSeconds":180,"overdueSeconds":300,"holdingDeadlineNoticeDays":7,"runRetentionDays":30}');

create table private.payout_worker (
  singleton boolean primary key default true check (singleton),
  next_week date,
  lease uuid,
  lease_until timestamptz,
  heartbeat_at timestamptz,
  check ((lease is null) = (lease_until is null))
);
insert into private.payout_worker default values;

create table private.payout_worker_runs (
  id uuid primary key,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  failures integer not null default 0 check (failures >= 0)
);
create index payout_worker_run_started_idx on private.payout_worker_runs(started_at);

create table private.payout_processing (
  item_id uuid primary key references public.payout_batch_items(id) on delete restrict,
  account_id text not null check (account_id ~ '^acct_[A-Za-z0-9]+$'),
  lease uuid not null,
  due_at timestamptz,
  reason text,
  held_at timestamptz,
  next_action text,
  estimated_arrival timestamptz,
  stripe_holding_deadline timestamptz,
  check ((reason is null) = (held_at is null)),
  check ((reason is null) = (next_action is null))
);
create index payout_processing_due_idx on private.payout_processing(due_at) where due_at is not null;
create index payout_items_incomplete_idx on public.payout_batch_items(barber_id,batch_id,id)
  where status in ('queued','processing','failed','cancelled');

alter table private.stripe_payout_attempts
  add column confirmed_no_effect boolean not null default false,
  add column returned_funds_at timestamptz,
  add constraint payout_attempt_no_effect_no_provider check (
    not confirmed_no_effect or (stripe_transfer_id is null and stripe_payout_id is null)),
  add constraint payout_attempt_return_requires_payout check (
    returned_funds_at is null or stripe_payout_id is not null);
create unique index payout_attempt_one_unknown_idx on private.stripe_payout_attempts(item_id)
  where stripe_transfer_id is null and stripe_payout_id is null and not confirmed_no_effect;

create table private.payout_costs (
  item_id uuid not null references public.payout_batch_items(id) on delete restrict,
  stripe_account_id text not null,
  transaction_id text not null check (transaction_id ~ '^txn_[A-Za-z0-9]+$'),
  fee_cents integer not null check (fee_cents >= 0),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (stripe_account_id, transaction_id)
);

create table private.payout_notice_events (
  id uuid primary key default gen_random_uuid(),
  barber_id uuid not null references public.barber_profiles(id) on delete restrict,
  item_id uuid references public.payout_batch_items(id) on delete restrict,
  kind text not null,
  notify_admin boolean not null,
  occurred_at timestamptz not null default clock_timestamp()
);
-- The delivery consumer uses the id as its stable deduplication key.
create index payout_notice_created_idx on private.payout_notice_events(occurred_at, id);

alter table private.payout_worker enable row level security;
alter table private.payout_worker_runs enable row level security;
alter table private.payout_processing enable row level security;
alter table private.payout_costs enable row level security;
alter table private.payout_notice_events enable row level security;
revoke all on private.payout_worker, private.payout_worker_runs, private.payout_processing,
  private.payout_costs, private.payout_notice_events from public, anon, authenticated, service_role;
create trigger reject_append_only_mutation before update or delete on private.payout_notice_events
  for each row execute function private.reject_append_only_mutation();
create trigger reject_append_only_truncate before truncate on private.payout_notice_events
  for each statement execute function private.reject_append_only_mutation();
create trigger reject_append_only_mutation before update or delete on private.payout_costs
  for each row execute function private.reject_append_only_mutation();
create trigger reject_append_only_truncate before truncate on private.payout_costs
  for each statement execute function private.reject_append_only_mutation();

create function private.payout_current_week(p_now timestamptz, p_schedule jsonb) returns date
language sql stable strict set search_path='' as $$
  select date_trunc('week', p_now at time zone (p_schedule->>'timezone'))::date
$$;

create function private.payout_next_run(p_now timestamptz) returns timestamptz
language plpgsql stable strict set search_path='' as $$
declare
  schedule jsonb;
  week date;
  cutoff timestamptz;
begin
  select value into strict schedule from private.platform_config where key='payout_schedule';
  week := private.payout_current_week(p_now,schedule);
  cutoff := private.payout_cutoff(week,schedule);
  return case when p_now < cutoff then cutoff else private.payout_cutoff(week+7,schedule) end;
end $$;

create function private.payout_emit_notice() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_table_name = 'payout_account_holds' then
    if new.resolved_at is null and (tg_op='INSERT' or old.resolved_at is not null or old.reason <> new.reason) then
      insert into private.payout_notice_events(barber_id,kind,notify_admin)
        values(new.barber_id,'account_action_required',true);
    elsif tg_op='UPDATE' and old.resolved_at is null and new.resolved_at is not null then
      insert into private.payout_notice_events(barber_id,kind,notify_admin)
        values(new.barber_id,'account_hold_cleared',false);
    end if;
  elsif tg_table_name = 'payout_batch_items' then
    if tg_op='INSERT' or new.status<>old.status then
      insert into private.payout_notice_events(barber_id,item_id,kind,notify_admin)
        values(new.barber_id,new.id,new.status::text,new.status in ('failed','cancelled'));
    end if;
  elsif new.reason is not null and (tg_op='INSERT' or new.reason is distinct from old.reason) then
    insert into private.payout_notice_events(barber_id,item_id,kind,notify_admin)
      select barber_id,id,new.reason,true from public.payout_batch_items where id=new.item_id;
  end if;
  return new;
end $$;
create trigger payout_account_notice after insert or update on private.payout_account_holds
  for each row execute function private.payout_emit_notice();
create trigger payout_status_notice after insert or update of status on public.payout_batch_items
  for each row execute function private.payout_emit_notice();
create trigger payout_processing_notice after insert or update of reason on private.payout_processing
  for each row execute function private.payout_emit_notice();
insert into private.payout_notice_events(barber_id,kind,notify_admin)
  select barber_id,'account_action_required',true from private.payout_account_holds where resolved_at is null;

-- Reuse the prior queue contract and a persisted cursor. A delayed sweep uses
-- the original cut-off and leaves later periods to subsequent bounded sweeps.
create function public.claim_payout_work(p_batch_id uuid, p_execute boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  worker private.payout_worker;
  operations jsonb;
  claim uuid := gen_random_uuid();
  now_at timestamptz := clock_timestamp();
  registered_cutoff timestamptz;
  work jsonb;
begin
  perform private.require_stripe_worker();
  if p_execute is null then return null; end if;
  if not p_execute then raise invalid_parameter_value; end if;
  select value into strict operations from private.platform_config where key='payout_worker_operations';
  if (operations->>'perBarberConcurrency')::integer <> 1 then raise invalid_parameter_value; end if;
  select * into strict worker from private.payout_worker where singleton for update;
  if worker.next_week is null then raise sqlstate 'PT409' using message='payout_worker_not_configured'; end if;
  if p_batch_id is not null and not exists(select from private.payout_queue_runs
    where batch_id=p_batch_id and scheduled_cutoff<=now_at) then
    raise sqlstate 'PT404' using message='not_found';
  end if;
  if worker.lease_until > now_at then
    return jsonb_build_object('lease',null,'items','[]'::jsonb,'concurrency',operations->'concurrency');
  end if;
  if worker.lease is not null then
    update private.payout_worker_runs set finished_at=now_at, failures=greatest(failures,1)
      where id=worker.lease and finished_at is null;
  end if;
  if p_batch_id is null then
    registered_cutoff := private.register_payout_run(worker.next_week);
    if registered_cutoff <= now_at then
      perform private.queue_payout_run(worker.next_week);
      worker.next_week := worker.next_week + 7;
      perform private.register_payout_run(worker.next_week);
    end if;
  end if;

  update private.payout_worker set next_week=worker.next_week, lease=claim,
    lease_until=now_at+make_interval(secs=>(operations->>'claimSeconds')::integer), heartbeat_at=now_at where singleton;
  insert into private.payout_worker_runs(id,started_at) values(claim,now_at);
  delete from private.payout_worker_runs
    where id in (select id from private.payout_worker_runs
      where started_at < now_at-make_interval(days=>(operations->>'runRetentionDays')::integer)
      order by started_at limit (operations->>'batchSize')::integer);

  -- Start with the authoritative ledger, including items without a dispatch row.
  with eligible as (
    select distinct on (i.barber_id) i.id, i.barber_id, i.barber_net_cents,
      coalesce(s.account_id,a.stripe_account_id) as account_id,
      coalesce(s.due_at,r.scheduled_cutoff) as due
    from public.payout_batch_items i join private.payout_queue_runs r on r.batch_id=i.batch_id
    left join private.payout_processing s on s.item_id=i.id
    left join private.stripe_connect_accounts a on a.barber_id=i.barber_id
    where (p_batch_id is null or p_batch_id=i.batch_id)
      and i.status in ('queued','processing','failed','cancelled')
      and coalesce(s.due_at,r.scheduled_cutoff)<=now_at
      and coalesce(s.account_id,a.stripe_account_id) is not null
    order by i.barber_id,coalesce(s.due_at,r.scheduled_cutoff),i.id
  ), chosen as (
    select * from eligible order by due,id limit (operations->>'batchSize')::integer
  ), claimed as (
    insert into private.payout_processing(item_id,account_id,lease)
      select id,account_id,claim from chosen
      on conflict(item_id) do update set lease=excluded.lease
      returning item_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('itemId',c.id,'accountId',c.account_id,'amountCents',c.barber_net_cents)),
    '[]'::jsonb) into work from chosen c join claimed a on a.item_id=c.id;
  return jsonb_build_object('lease',claim,'items',work,'concurrency',operations->'concurrency');
end $$;

create function private.renew_payout_claim(p_lease uuid) returns void
language plpgsql set search_path='' as $$
declare claim_seconds integer;
begin
  select (value->>'claimSeconds')::integer into strict claim_seconds
    from private.platform_config where key='payout_worker_operations';
  update private.payout_worker set lease_until=clock_timestamp()+make_interval(secs=>claim_seconds),
    heartbeat_at=clock_timestamp()
    where singleton and lease=p_lease and lease_until>clock_timestamp();
  if not found then raise sqlstate 'PT409' using message='payout_claim_expired'; end if;
end $$;

create function private.payout_item_snapshot(p_item uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('status',i.status,'accountId',s.account_id,'amountCents',i.barber_net_cents,
    'accountEligible',exists(select from private.connect_eligible_barbers ready
      join private.stripe_connect_accounts a using(barber_id)
      where ready.barber_id=i.barber_id and a.stripe_account_id=s.account_id),
    'eligible',not exists(select from private.stripe_payout_earning_links l
        join public.barber_earnings e on e.id=l.earning_id join public.bookings b on b.id=e.booking_id
        left join private.booking_cancellations c on c.booking_id=b.id
        where l.item_id=i.id and (
          e.barber_id<>i.barber_id or e.status<>'queued_for_payout'
          or b.status not in ('completed','admin_resolved','cancelled')
          or (b.status='cancelled' and (c.status is distinct from 'succeeded'
            or c.inconvenience_cents is distinct from e.barber_net_cents))
          or exists(select from public.disputes d where d.booking_id=b.id and d.status in ('open','under_review'))
          or private.has_stripe_payment_review_hold(b.id)))
      and i.barber_net_cents=(select sum(e.barber_net_cents) from private.stripe_payout_earning_links l
        join public.barber_earnings e on e.id=l.earning_id where l.item_id=i.id),
    'attempts',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'operation',a.operation,
      'key',a.idempotency_key,'createdAt',a.created_at,'transferId',a.stripe_transfer_id,
      'payoutId',a.stripe_payout_id,'returnedAt',a.returned_funds_at,'noEffect',a.confirmed_no_effect)
      order by a.created_at,a.id) from private.stripe_payout_attempts a where a.item_id=i.id),'[]'::jsonb))
  from public.payout_batch_items i join private.payout_processing s on s.item_id=i.id
  where i.id=p_item
$$;

create function public.payout_work_snapshot(p_lease uuid,p_item uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_stripe_worker();
  perform private.renew_payout_claim(p_lease);
  if not exists(select from private.payout_processing where item_id=p_item and lease=p_lease)
    then raise insufficient_privilege; end if;
  return private.payout_item_snapshot(p_item);
end $$;

create function public.reserve_payout_attempt(p_lease uuid,p_item uuid,p_operation text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  snapshot jsonb;
  attempt private.stripe_payout_attempts;
  item public.payout_batch_items;
begin
  perform private.require_stripe_worker();
  perform private.renew_payout_claim(p_lease);
  if not exists(select from private.payout_processing where item_id=p_item and lease=p_lease
    and (due_at is null or due_at<=clock_timestamp())) then raise insufficient_privilege; end if;
  if p_operation not in ('transfer','bank_payout') then raise invalid_parameter_value; end if;

  select * into strict item from public.payout_batch_items where id=p_item;
  perform from public.payout_batches where id=item.batch_id for update;
  select * into strict item from public.payout_batch_items where id=p_item for update;
  perform from public.bookings b join public.barber_earnings e on e.booking_id=b.id
    join private.stripe_payout_earning_links l on l.earning_id=e.id where l.item_id=p_item
    order by b.id for update of b;
  perform from private.stripe_connect_accounts where barber_id=item.barber_id for share;
  snapshot := private.payout_item_snapshot(p_item);
  if item.status='paid' or not coalesce((snapshot->>'eligible')::boolean,false)
    or not coalesce((snapshot->>'accountEligible')::boolean,false)
    or exists(select from private.stripe_payout_attempts a where a.item_id=p_item
      and not a.confirmed_no_effect and a.stripe_transfer_id is null and a.stripe_payout_id is null)
    or (p_operation='transfer' and exists(select from private.stripe_payout_attempts a
      where a.item_id=p_item and a.stripe_transfer_id is not null))
    or (p_operation='bank_payout' and (
      not exists(select from private.stripe_payout_attempts a where a.item_id=p_item and a.stripe_transfer_id is not null)
      or exists(select from private.stripe_payout_mappings m join private.stripe_payout_attempts a
        on a.stripe_payout_id=m.stripe_payout_id where m.item_id=p_item and m.is_current
        and (m.terminal_status is null or m.terminal_status='paid' or a.returned_funds_at is null))
    ))
  then raise sqlstate 'PT409' using message='invalid_status_transition'; end if;

  insert into private.stripe_payout_attempts(item_id,operation) values(p_item,p_operation) returning * into attempt;
  update public.payout_batch_items set status='processing' where id=p_item and status<>'processing';
  update public.payout_batches set status='processing' where id=item.batch_id and status='queued';
  update private.payout_processing set reason=null,held_at=null,next_action=null where item_id=p_item;
  insert into public.audit_logs(action,entity_type,entity_id,new_value)
    values('payout.attempt_reserved','payout_batch_items',p_item,
      jsonb_build_object('attemptId',attempt.id,'operation',attempt.operation));
  return jsonb_build_object('id',attempt.id,'operation',attempt.operation,'key',attempt.idempotency_key,
    'createdAt',attempt.created_at,'transferId',null,'payoutId',null,'returnedAt',null,'noEffect',false);
end $$;

create function public.finish_payout_work(p_lease uuid,p_failures integer) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_stripe_worker();
  perform private.renew_payout_claim(p_lease);
  update private.payout_worker_runs set finished_at=clock_timestamp(), failures=p_failures where id=p_lease;
  update private.payout_worker set lease=null,lease_until=null where singleton and lease=p_lease;
end $$;

revoke all on function private.payout_current_week(timestamptz,jsonb), private.payout_next_run(timestamptz),
  private.payout_emit_notice(), private.renew_payout_claim(uuid), private.payout_item_snapshot(uuid),
  public.claim_payout_work(uuid,boolean), public.payout_work_snapshot(uuid,uuid),
  public.reserve_payout_attempt(uuid,uuid,text), public.finish_payout_work(uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.claim_payout_work(uuid,boolean), public.payout_work_snapshot(uuid,uuid),
  public.reserve_payout_attempt(uuid,uuid,text), public.finish_payout_work(uuid,integer) to service_role;

create function public.defer_payout_work(p_lease uuid,p_item uuid,p_reason text,p_attempt uuid default null) returns void
language plpgsql security definer set search_path='' as $$
declare
  action text;
  retry_at timestamptz;
  now_at timestamptz := clock_timestamp();
  batch uuid;
  prior_reason text;
begin
  perform private.require_stripe_worker();
  perform private.renew_payout_claim(p_lease);
  select reason into prior_reason from private.payout_processing where item_id=p_item and lease=p_lease;
  if not found then raise insufficient_privilege; end if;
  action := case p_reason
    when 'account_action_required' then 'Review and correct the account in Stripe.'
    when 'financial_review' then 'Review the held earnings before processing.'
    when 'awaiting_settlement' then 'Wait for the next eligible weekly run.'
    when 'bank_payout_failed' then 'Verify returned funds and correct any bank restrictions in Stripe.'
    when 'provider_outcome_unknown' then 'Reconcile the saved attempt in Stripe.'
    else null end;
  if action is null then raise invalid_parameter_value; end if;
  if p_attempt is not null then
    if p_reason not in ('account_action_required','awaiting_settlement') then raise invalid_parameter_value; end if;
    update private.stripe_payout_attempts set confirmed_no_effect=true
      where id=p_attempt and item_id=p_item and stripe_transfer_id is null and stripe_payout_id is null;
    if not found then raise sqlstate 'PT409' using message='invalid_status_transition'; end if;
  end if;
  retry_at := case when p_reason='provider_outcome_unknown' then
    now_at+make_interval(secs=>(select (value->>'sweepSeconds')::integer
      from private.platform_config where key='payout_worker_operations'))
    else private.payout_next_run(now_at) end;
  select batch_id into strict batch from public.payout_batch_items where id=p_item;
  perform from public.payout_batches where id=batch for update;
  update public.payout_batch_items set status='failed' where id=p_item and status<>'paid'
    and p_reason<>'provider_outcome_unknown'
    and not exists(select from private.stripe_payout_mappings m where m.item_id=p_item
      and m.is_current and m.terminal_status is null);
  if found then update public.payout_batches set status='failed' where id=batch and status<>'paid'; end if;
  update private.payout_processing set reason=p_reason,
    held_at=case when reason=p_reason then held_at else now_at end,
    next_action=action,due_at=retry_at where item_id=p_item;
  if prior_reason is distinct from p_reason or p_attempt is not null then
    insert into public.audit_logs(action,entity_type,entity_id,reason,new_value)
      values('payout.deferred','payout_batch_items',p_item,p_reason,
        jsonb_build_object('nextAction',action,'attemptId',p_attempt,'checkAfter',retry_at));
  end if;
end $$;

-- The worker passes only fields independently retrieved from the provider.
-- SQL binds observations to its committed attempt and to the known account.
create function public.record_payout_provider_fact(p_lease uuid,p_item uuid,p_attempt uuid,p_fact jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  attempt private.stripe_payout_attempts;
  item public.payout_batch_items;
  work private.payout_processing;
  event private.stripe_financial_events;
  provider_id text := p_fact->>'id';
  provider_status text := p_fact->>'status';
  outcome text;
  next_due timestamptz;
  now_at timestamptz := clock_timestamp();
  cost_account text;
begin
  perform private.require_stripe_worker();
  perform private.renew_payout_claim(p_lease);
  select * into strict work from private.payout_processing where item_id=p_item and lease=p_lease;
  select * into strict item from public.payout_batch_items where id=p_item;
  perform from public.payout_batches where id=item.batch_id for update;
  select * into strict item from public.payout_batch_items where id=p_item for update;
  select * into strict attempt from private.stripe_payout_attempts
    where id=p_attempt and item_id=p_item and not confirmed_no_effect for update;
  if item.barber_net_cents is distinct from (p_fact->>'amountCents')::integer
    or work.account_id is distinct from p_fact->>'accountId'
    or not exists(select from private.stripe_connect_accounts a where a.barber_id=item.barber_id
      and a.stripe_account_id=work.account_id and a.platform_account_id=p_fact->>'platformId')
  then raise sqlstate 'PT409' using message='payout_identity_mismatch'; end if;

  if attempt.operation='transfer' then
    if provider_id is null or provider_id !~ '^tr_[A-Za-z0-9]+$'
      or (attempt.stripe_transfer_id is not null and attempt.stripe_transfer_id<>provider_id)
    then raise sqlstate 'PT409' using message='payout_identity_mismatch'; end if;
    update private.stripe_payout_attempts set stripe_transfer_id=provider_id where id=p_attempt;
    update private.payout_processing set stripe_holding_deadline=coalesce(stripe_holding_deadline,
      (p_fact->>'holdingDeadline')::timestamptz),reason=null,held_at=null,next_action=null,due_at=null
      where item_id=p_item;
    cost_account := p_fact->>'platformId';
  else
    if provider_id is null or provider_id !~ '^po_[A-Za-z0-9]+$'
      or provider_status is null or provider_status not in ('pending','in_transit','paid','failed','canceled')
      or (attempt.stripe_payout_id is not null and attempt.stripe_payout_id<>provider_id)
    then raise sqlstate 'PT409' using message='payout_identity_mismatch'; end if;
    if attempt.stripe_payout_id is null then
      update private.stripe_payout_mappings set is_current=false where item_id=p_item and is_current;
      insert into private.stripe_payout_mappings(stripe_payout_id,stripe_account_id,item_id)
        values(provider_id,work.account_id,p_item);
      update private.stripe_payout_attempts set stripe_payout_id=provider_id where id=p_attempt;
    elsif not exists(select from private.stripe_payout_mappings m where m.stripe_payout_id=provider_id
      and m.is_current and m.item_id=p_item) then
      raise sqlstate 'PT409' using message='payout_identity_mismatch';
    end if;
    event.account_id := work.account_id;
    event.object_id := provider_id;
    outcome := private.apply_stripe_bank_payout(event,p_fact);
    if outcome not in ('applied','unchanged') then raise sqlstate 'PT409' using message='payout_identity_mismatch'; end if;
    -- Read persisted terminal state after handling a stale observation.
    select coalesce(m.terminal_status,provider_status) into strict provider_status
      from private.stripe_payout_mappings m where m.stripe_payout_id=provider_id;
    if provider_status in ('failed','canceled') then
      if coalesce((p_fact->>'returnedFunds')::boolean,false) then
        update private.stripe_payout_attempts set returned_funds_at=coalesce(returned_funds_at,now_at)
          where id=p_attempt;
      end if;
      perform public.defer_payout_work(p_lease,p_item,'bank_payout_failed');
      update private.payout_processing set estimated_arrival=null where item_id=p_item;
    else
      if provider_status <> 'paid' then
        select now_at+make_interval(secs=>(value->>'sweepSeconds')::integer) into strict next_due
          from private.platform_config where key='payout_worker_operations';
      end if;
      update private.payout_processing set estimated_arrival=(p_fact->>'estimatedArrival')::timestamptz,
        reason=null,held_at=null,next_action=null,due_at=next_due where item_id=p_item;
    end if;
    cost_account := work.account_id;
  end if;
  if p_fact->>'feeTransaction' is not null then
    insert into private.payout_costs(item_id,stripe_account_id,transaction_id,fee_cents)
      values(p_item,cost_account,p_fact->>'feeTransaction',(p_fact->>'feeCents')::integer)
      on conflict (stripe_account_id,transaction_id) do nothing;
  end if;
  if (attempt.stripe_payout_id is null and attempt.stripe_transfer_id is null) or outcome='applied'
    or (attempt.returned_funds_at is null and coalesce((p_fact->>'returnedFunds')::boolean,false)) then
    insert into public.audit_logs(action,entity_type,entity_id,new_value)
      values('payout.provider_observed','payout_batch_items',p_item,
        jsonb_build_object('attemptId',p_attempt,'operation',attempt.operation,'reference',provider_id,
          'status',provider_status,'returnedFunds',coalesce((p_fact->>'returnedFunds')::boolean,false)));
  end if;
end $$;

create function public.get_payout_status(p_barber_id uuid default null,p_after_item uuid default null,
  p_after_hold uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  role public.user_role;
  target uuid;
  page_size integer;
begin
  role := private.current_user_role();
  if caller is null or role is null then raise insufficient_privilege; end if;
  if role='barber' and (p_barber_id is null or p_barber_id=caller) then target:=caller;
  elsif role='admin' and (public.admin_dashboard_session('check')->>'status')='active' then
    target:=p_barber_id;
  else raise insufficient_privilege; end if;
  select (value->>'batchSize')::integer into strict page_size from private.platform_config where key='payout_worker_operations';
  return (
    with item_page as (
      select i.id, i.barber_id, i.batch_id, i.status, i.barber_net_cents, r.scheduled_cutoff,
        s.held_at, s.reason, s.next_action, s.due_at, s.estimated_arrival, s.stripe_holding_deadline
      from public.payout_batch_items i join private.payout_queue_runs r on r.batch_id=i.batch_id
      left join private.payout_processing s on s.item_id=i.id
      where (target is null or i.barber_id=target) and (p_after_item is null or i.id>p_after_item)
      order by i.id limit page_size+1
    ), hold_page as (
      select h.barber_id,h.balance_cents,h.reason,h.next_action,h.opened_at
      from private.payout_account_holds h where h.resolved_at is null
        and (target is null or h.barber_id=target)
        and (p_after_hold is null or h.barber_id>p_after_hold)
      order by h.barber_id limit page_size+1
    ), items as (
      select * from item_page order by id limit page_size
    ), holds as (
      select * from hold_page order by barber_id limit page_size
    )
    select jsonb_build_object('timezone',(select value->>'timezone' from private.platform_config where key='payout_schedule'),
      'nextProcessingAt',private.payout_next_run(statement_timestamp()),
      'items',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'batchId',i.batch_id,
        'barberId',i.barber_id,'status',i.status,'amountCents',i.barber_net_cents,'scheduledCutoff',i.scheduled_cutoff,
        'reason',i.reason,'heldAt',i.held_at,'nextAction',i.next_action,'checkAfter',i.due_at,
        'estimatedArrival',i.estimated_arrival,'holdingDeadline',i.stripe_holding_deadline) ||
        case when role='admin' then jsonb_build_object('attempts',coalesce((select jsonb_agg(jsonb_build_object(
          'operation',a.operation,'transferId',a.stripe_transfer_id,'payoutId',a.stripe_payout_id,
          'createdAt',a.created_at,'returnedAt',a.returned_funds_at) order by a.created_at,a.id)
          from private.stripe_payout_attempts a where a.item_id=i.id),'[]'::jsonb)) else '{}'::jsonb end order by i.id)
        from items i),'[]'::jsonb),
      'holds',coalesce((select jsonb_agg(jsonb_build_object(
        'barberId',h.barber_id,'balanceCents',h.balance_cents,'reason',h.reason,
        'nextAction',h.next_action,'openedAt',h.opened_at) order by h.barber_id) from holds h),'[]'::jsonb),
      'nextItemCursor',case when (select count(*) from item_page)>page_size
        then (select id from items order by id desc limit 1) end,
      'nextHoldCursor',case when (select count(*) from hold_page)>page_size
        then (select barber_id from holds order by barber_id desc limit 1) end)
  );
end $$;

create function private.payout_worker_health() returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('serverNow',statement_timestamp(),'heartbeatAt',w.heartbeat_at,
    'lastFailureAt',(select max(finished_at) from private.payout_worker_runs where failures>0),
    'oldestDueAt',least(
      (select min(scheduled_cutoff) from private.payout_queue_runs where queued_at is null),
      (select min(coalesce(p.due_at,r.scheduled_cutoff))
        from public.payout_batch_items i join private.payout_queue_runs r on r.batch_id=i.batch_id
        left join private.payout_processing p on p.item_id=i.id
        where i.status in ('queued','processing','failed','cancelled') and p.reason is null
          and not exists(select from private.stripe_payout_mappings m where m.item_id=i.id
            and m.is_current and m.terminal_status is null))),
    'activeHolds',(select count(*) from private.payout_account_holds where resolved_at is null)
      +(select count(*) from private.payout_processing where reason is not null),
    'lastActionRequiredAt',(select max(occurred_at) from private.payout_notice_events where notify_admin),
    'nextHoldingDeadline',(select min(p.stripe_holding_deadline) from private.payout_processing p
      join public.payout_batch_items i on i.id=p.item_id where i.status<>'paid'))
    from private.payout_worker w where w.singleton
$$;

revoke all on function public.defer_payout_work(uuid,uuid,text,uuid),
  public.record_payout_provider_fact(uuid,uuid,uuid,jsonb), public.get_payout_status(uuid,uuid,uuid),
  private.payout_worker_health() from public,anon,authenticated,service_role;
grant execute on function public.defer_payout_work(uuid,uuid,text,uuid),
  public.record_payout_provider_fact(uuid,uuid,uuid,jsonb) to service_role;
grant execute on function public.get_payout_status(uuid,uuid,uuid) to authenticated;
create function public.read_payout_batch_result(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_stripe_worker();
  return (select jsonb_build_object('batchId',b.id,'status',b.status,
    'paidItemCount',count(*) filter(where i.status='paid'),
    'failedItemCount',count(*) filter(where i.status in ('failed','cancelled')),
    'queuedItemCount',count(*) filter(where i.status in ('queued','processing')))
    from public.payout_batches b join private.payout_queue_runs r on r.batch_id=b.id
    left join public.payout_batch_items i on i.batch_id=b.id where b.id=p_batch_id
    group by b.id);
end $$;
revoke all on function public.read_payout_batch_result(uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_payout_batch_result(uuid) to service_role;

commit;
