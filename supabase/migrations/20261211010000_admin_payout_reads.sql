-- P5-T10 / TRIMR-98. Read-only payout reconciliation and attention pages.
begin;

create index payout_batches_admin_created_idx on public.payout_batches(created_at desc,id desc);
create index payout_items_admin_batch_order_idx on public.payout_batch_items(batch_id,created_at,id);
create index payout_attempts_admin_order_idx on private.stripe_payout_attempts(item_id,created_at,id);
create index payout_items_admin_failed_idx on public.payout_batch_items(updated_at,id)
  where status in ('failed','cancelled');
create index payout_notice_admin_item_idx on private.payout_notice_events(item_id,occurred_at,id)
  where notify_admin and item_id is not null;
create index payout_notice_admin_hold_idx on private.payout_notice_events(barber_id,occurred_at,id)
  where notify_admin and item_id is null;
create index payout_admin_history_idx on public.audit_logs(entity_id,created_at,id)
  where entity_type='payout_batch_items' and action in
    ('payout_item.queued','payout.deferred','payout.provider_observed','payout.stripe_bank_reconciled');
create index payout_costs_admin_item_idx on private.payout_costs(item_id);
create index payout_holds_admin_open_idx on private.payout_account_holds(opened_at,barber_id)
  where resolved_at is null;

create function private.admin_payout_cursor(token text,scope_key text)
returns table(after_at timestamptz,after_id uuid)
language plpgsql stable set search_path = '' as $$
declare parts text[];
begin
  if token is not null then
    parts := string_to_array(token,'|');
    if length(token)>130 or cardinality(parts)<>3 or parts[1]<>scope_key
      or not pg_input_is_valid(parts[2],'timestamp with time zone') then
      raise sqlstate 'PT422' using message='validation_failed',detail='cursor';
    end if;
    after_at := parts[2]::timestamptz;
    after_id := private.admin_booking_uuid(parts[3],'cursor');
    if not isfinite(after_at) then
      raise sqlstate 'PT422' using message='validation_failed',detail='cursor';
    end if;
  end if;
  return next;
end
$$;

-- Each caller supplies at most one extra row, in the chosen keyset order.
create function private.admin_payout_page(items jsonb,page_size integer,scope_key text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(x.value-'orderAt' order by x.position)
      from jsonb_array_elements(items) with ordinality x(value,position) where x.position<=page_size),'[]'::jsonb),
    'nextCursor',case when jsonb_array_length(items)>page_size then scope_key || '|'
      || (items->(page_size-1)->>'orderAt') || '|' || (items->(page_size-1)->>'reference') end
  )
$$;

create view private.admin_payout_items with (security_invoker=true) as
select i.id,i.batch_id,i.barber_id,i.created_at,
  jsonb_build_object(
    'reference',i.id,'batchId',i.batch_id,'barberId',i.barber_id,'amountCents',i.barber_net_cents,
    'status',case
      when bank.terminal_status='failed' then 'failed'::public.payout_status
      when bank.terminal_status='canceled' then 'cancelled'::public.payout_status
      when i.status='paid' and bank.terminal_status is distinct from 'paid' then 'processing'::public.payout_status
      else i.status end,
    'transferId',funding.stripe_transfer_id,'bankPayoutId',bank.stripe_payout_id,
    'bankState',case when bank.stripe_payout_id is null then null
      else coalesce(bank.terminal_status,'awaiting_confirmation') end,
    'estimatedArrival',case when bank.stripe_payout_id is not null
      and coalesce(bank.terminal_status,'pending') not in ('failed','canceled') then work.estimated_arrival end,
    'attentionSince',coalesce(work.held_at,uncertain.created_at,i.updated_at),
    'holdingDeadline',work.stripe_holding_deadline,
    'checkAfter',work.due_at,
    'reason',coalesce(work.reason,case
      when uncertain.id is not null then 'provider_outcome_unknown'
      when bank.terminal_status in ('failed','canceled') then 'bank_payout_failed' end),
    'nextAction',coalesce(work.next_action,case
      when uncertain.id is not null then 'Reconcile the saved attempt in Stripe.'
      when bank.terminal_status in ('failed','canceled') then 'Verify returned funds and correct any bank restrictions in Stripe.'
      when i.status in ('failed','cancelled','paid') and bank.terminal_status is distinct from 'paid'
        then 'Review the recorded payout history.' end),
    'retryState',case
      when work.reason='provider_outcome_unknown' or uncertain.id is not null then 'reconciling'
      when bank.terminal_status='paid' then 'bank_confirmed'
      when work.reason in ('account_action_required','financial_review') then 'blocked'
      when bank.terminal_status in ('failed','canceled') and bank_attempt.returned_funds_at is null then 'awaiting_return'
      when work.reason in ('awaiting_settlement','bank_payout_failed')
        or bank.terminal_status in ('failed','canceled') then 'scheduled_review'
      when i.status in ('failed','cancelled','paid') then 'blocked'
      else 'awaiting_processing' end,
    'recordedFeeCents',fees.amount,
    'latestAlertAt',notice.occurred_at
  ) as row
from public.payout_batch_items i
left join private.payout_processing work on work.item_id=i.id
left join private.stripe_payout_mappings bank on bank.item_id=i.id and bank.is_current
left join private.stripe_payout_attempts bank_attempt on bank_attempt.stripe_payout_id=bank.stripe_payout_id
left join private.stripe_payout_attempts funding on funding.item_id=i.id and funding.stripe_transfer_id is not null
left join private.stripe_payout_attempts uncertain on uncertain.item_id=i.id
  and uncertain.stripe_transfer_id is null and uncertain.stripe_payout_id is null and not uncertain.confirmed_no_effect
left join lateral (select sum(f.fee_cents) as amount from private.payout_costs f where f.item_id=i.id) fees on true
left join lateral (
  select n.occurred_at from private.payout_notice_events n where n.item_id=i.id and n.notify_admin
  order by n.occurred_at desc,n.id desc limit 1
) notice on true;

create view private.admin_payout_holds with (security_invoker=true) as
select h.barber_id as id,h.opened_at,h.week_start,
  jsonb_build_object('reference',h.barber_id,'barberId',h.barber_id,'amountCents',h.balance_cents,
    'attentionSince',h.opened_at,'scheduledCutoff',r.scheduled_cutoff,'reason',h.reason,
    'nextAction',h.next_action,'latestAlertAt',notice.occurred_at) as row
from private.payout_account_holds h join private.payout_queue_runs r using(week_start)
left join lateral (
  select n.occurred_at from private.payout_notice_events n where n.barber_id=h.barber_id
    and n.item_id is null and n.notify_admin and n.occurred_at>=h.opened_at
  order by n.occurred_at desc,n.id desc limit 1
) notice on true
where h.resolved_at is null;

create function public.admin_list_payout_batches(
  p_status text default null,p_from text default null,p_to text default null,p_cursor text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cfg jsonb;
  zone text;
  today date;
  from_day date;
  to_day date;
  start_at timestamptz;
  end_at timestamptz;
  after_at timestamptz;
  after_id uuid;
  page_size integer;
  scope_key text;
  wanted public.payout_status;
  result jsonb;
begin
  perform private.require_active_dashboard_admin();
  select value into strict cfg from private.platform_config where key='admin_overview';
  zone := cfg->>'timezone';
  today := (statement_timestamp() at time zone zone)::date;
  page_size := (cfg->>'pageSize')::integer;
  if p_status is not null and not pg_input_is_valid(p_status,'public.payout_status') then
    raise sqlstate 'PT422' using message='validation_failed',detail='status';
  end if;
  wanted := p_status::public.payout_status;
  if p_from is null and p_to is null then
    from_day := today - ((cfg->>'defaultDays')::integer-1);
    to_day := today;
  elsif coalesce(p_from,'') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and coalesce(p_to,'') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and pg_input_is_valid(p_from,'date') and pg_input_is_valid(p_to,'date') then
    from_day := p_from::date;
    to_day := p_to::date;
  end if;
  if from_day is null or to_day < from_day or to_day-from_day >= (cfg->>'maxDays')::integer then
    raise sqlstate 'PT422' using message='invalid_date_range',detail='to';
  end if;
  start_at := from_day::timestamp at time zone zone;
  end_at := (to_day+1)::timestamp at time zone zone;
  scope_key := md5(jsonb_build_array('payout_batches',from_day,to_day,p_status)::text);
  select c.after_at,c.after_id into after_at,after_id from private.admin_payout_cursor(p_cursor,scope_key) c;

  with dated as (
    select b.id,b.status,r.scheduled_cutoff as order_at,r.scheduled_cutoff,r.total_cents
      from private.payout_queue_runs r join public.payout_batches b on b.id=r.batch_id
      where r.scheduled_cutoff>=start_at and r.scheduled_cutoff<end_at
        and (after_id is null or (r.scheduled_cutoff,b.id)<(after_at,after_id))
    union all
    select b.id,b.status,b.created_at,null::timestamptz,null::bigint
      from public.payout_batches b where b.created_at>=start_at and b.created_at<end_at
        and (after_id is null or (b.created_at,b.id)<(after_at,after_id))
        and not exists(select from private.payout_queue_runs r where r.batch_id=b.id)
  ), candidates as (
    select d.*,case when d.status='paid' and (
      not exists(select from public.payout_batch_items i where i.batch_id=d.id)
      or exists(select from public.payout_batch_items i
        left join private.stripe_payout_mappings m on m.item_id=i.id and m.is_current
        where i.batch_id=d.id and (i.status<>'paid' or m.terminal_status is distinct from 'paid'))
      ) then 'processing'::public.payout_status else d.status end as display_status
    from dated d
  ), page as (
    select * from candidates where wanted is null or display_status=wanted
    order by order_at desc,id desc limit page_size+1
  )
  select private.admin_payout_page(jsonb_agg(jsonb_build_object('reference',id,'orderAt',order_at,
    'status',display_status,'scheduledCutoff',scheduled_cutoff,'recordedTotalCents',total_cents)
    order by order_at desc,id desc),page_size,scope_key) into result from page;
  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id)
    values(auth.uid(),'admin','admin.payout_batches_listed','payout_batches',auth.uid());
  return result || jsonb_build_object('from',from_day,'to',to_day);
end
$$;

create function private.admin_payout_attention(p_items text,p_holds text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  page_size integer;
  item_scope text := md5('payout_attention_items');
  hold_scope text := md5('payout_attention_holds');
  item_at timestamptz;
  item_id uuid;
  hold_at timestamptz;
  hold_id uuid;
  item_page jsonb;
  hold_page jsonb;
begin
  select (value->>'pageSize')::integer into strict page_size from private.platform_config where key='admin_overview';
  select c.after_at,c.after_id into item_at,item_id from private.admin_payout_cursor(p_items,item_scope) c;
  select c.after_at,c.after_id into hold_at,hold_id from private.admin_payout_cursor(p_holds,hold_scope) c;
  -- Only the actionable population is ordered. Hydrate bounded rows after paging.
  with actionable_ids as (
    select i.id from public.payout_batch_items i where i.status in ('failed','cancelled')
    union
    select p.item_id from private.payout_processing p where p.reason is not null
    union
    select a.item_id from private.stripe_payout_attempts a
      where a.stripe_transfer_id is null and a.stripe_payout_id is null and not a.confirmed_no_effect
    union
    select m.item_id from private.stripe_payout_mappings m where m.is_current and m.terminal_status in ('failed','canceled')
  ), ordered as (
    select i.id,coalesce(p.held_at,a.created_at,i.updated_at) as seen_at
    from actionable_ids d join public.payout_batch_items i on i.id=d.id
    left join private.payout_processing p on p.item_id=i.id
    left join private.stripe_payout_attempts a on a.item_id=i.id
      and a.stripe_transfer_id is null and a.stripe_payout_id is null and not a.confirmed_no_effect
    left join private.stripe_payout_mappings m on m.item_id=i.id and m.is_current
    where i.status<>'paid' or m.terminal_status is distinct from 'paid'
      or p.reason='provider_outcome_unknown' or a.id is not null
  ), page as (
    select id,seen_at from ordered where item_id is null or (seen_at,id)>(item_at,item_id)
    order by seen_at,id limit page_size+1
  )
  select private.admin_payout_page(jsonb_agg(i.row || jsonb_build_object('orderAt',p.seen_at)
    order by p.seen_at,p.id),page_size,item_scope) into item_page
    from page p join private.admin_payout_items i on i.id=p.id;

  with page as (
    select h.barber_id,h.opened_at from private.payout_account_holds h where h.resolved_at is null
      and (hold_id is null or (h.opened_at,h.barber_id)>(hold_at,hold_id))
    order by h.opened_at,h.barber_id limit page_size+1
  )
  select private.admin_payout_page(jsonb_agg(h.row || jsonb_build_object('orderAt',p.opened_at)
    order by p.opened_at,p.barber_id),page_size,hold_scope) into hold_page
    from page p join private.admin_payout_holds h on h.id=p.barber_id;
  return jsonb_build_object('items',item_page,'holds',hold_page,'serverNow',statement_timestamp());
end
$$;

create function public.admin_list_payout_attention(p_items text default null,p_holds text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  perform private.require_active_dashboard_admin();
  result := private.admin_payout_attention(p_items,p_holds);
  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id)
    values(auth.uid(),'admin','admin.payout_attention_listed','payout_batches',auth.uid());
  return result;
end
$$;

create function private.admin_payout_record(p_kind text,p_reference uuid,p_section text,p_cursor text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  page_size integer;
  scope_key text;
  after_at timestamptz;
  after_id uuid;
  record_data jsonb;
  items jsonb;
  hold_cutoff timestamptz;
begin
  if p_reference is null or coalesce(p_kind,'') not in ('batch','item','hold')
    or p_section is null or not (
      (p_kind='batch' and p_section='items') or
      (p_kind='item' and p_section in ('earnings','attempts','history','alerts')) or
      (p_kind='hold' and p_section in ('earnings','alerts'))
    ) then raise sqlstate 'PT422' using message='validation_failed',detail='section'; end if;
  select (value->>'pageSize')::integer into strict page_size from private.platform_config where key='admin_overview';
  scope_key := md5(jsonb_build_array(p_kind,p_reference,p_section)::text);
  select c.after_at,c.after_id into after_at,after_id from private.admin_payout_cursor(p_cursor,scope_key) c;

  if p_kind='batch' then
    select jsonb_build_object('reference',b.id,'scheduledCutoff',r.scheduled_cutoff,
      'status',case when b.status='paid' and (totals.items=0 or totals.paid<>totals.items)
        then 'processing'::public.payout_status else b.status end,
      'recordedTotalCents',r.total_cents,'itemTotalCents',totals.amount,
      'itemCount',totals.items,'paidItemCount',totals.paid,
      'recordedFeeCents',(select sum(f.fee_cents) from public.payout_batch_items i
        join private.payout_costs f on f.item_id=i.id where i.batch_id=b.id)
    ) into record_data from public.payout_batches b left join private.payout_queue_runs r on r.batch_id=b.id
    cross join lateral (
      select count(*) as items,coalesce(sum(i.barber_net_cents),0) as amount,
        count(*) filter(where i.status='paid' and m.terminal_status='paid') as paid
      from public.payout_batch_items i left join private.stripe_payout_mappings m on m.item_id=i.id and m.is_current
      where i.batch_id=b.id
    ) totals where b.id=p_reference;
    with page as (
      select i.id,i.created_at from public.payout_batch_items i where i.batch_id=p_reference
        and (after_id is null or (i.created_at,i.id)>(after_at,after_id))
      order by i.created_at,i.id limit page_size+1
    )
    select jsonb_agg(i.row || jsonb_build_object('orderAt',p.created_at) order by p.created_at,p.id)
      into items from page p join private.admin_payout_items i on i.id=p.id;
  elsif p_kind='item' then
    select i.row into record_data from private.admin_payout_items i where i.id=p_reference;
  else
    select h.row,r.scheduled_cutoff into record_data,hold_cutoff
      from private.admin_payout_holds h join private.payout_queue_runs r using(week_start)
      where h.id=p_reference;
  end if;
  if record_data is null then raise sqlstate 'PT404' using message='not_found'; end if;

  if p_section='earnings' then
    with scoped as (
      select e.id,e.booking_id,e.status,e.barber_net_cents,e.created_at as ordered_at
      from private.stripe_payout_earning_links l join public.barber_earnings e on e.id=l.earning_id
      where p_kind='item' and l.item_id=p_reference
      union all
      select e.id,e.booking_id,e.status,e.barber_net_cents,e.available_at as ordered_at
      from public.barber_earnings e join public.bookings b on b.id=e.booking_id
      left join private.booking_cancellations c on c.booking_id=b.id
      where p_kind='hold' and e.barber_id=p_reference and e.status='available'
        and e.available_at<hold_cutoff and e.barber_net_cents>0
        and (b.status in ('completed','admin_resolved')
          or (b.status='cancelled' and c.status='succeeded' and c.inconvenience_cents=e.barber_net_cents))
        and not exists(select from public.disputes d where d.booking_id=b.id and d.status in ('open','under_review'))
        and not exists(select from private.stripe_payout_earning_links l where l.earning_id=e.id)
        and not private.has_stripe_payment_review_hold(b.id)
    ), page as (
      select * from scoped where after_id is null or (ordered_at,id)>(after_at,after_id)
      order by ordered_at,id limit page_size+1
    )
    select jsonb_agg(jsonb_build_object('reference',id,'bookingId',booking_id,'status',status,'amountCents',barber_net_cents,
      'orderAt',ordered_at) order by ordered_at,id) into items from page;
  elsif p_section='attempts' then
    with page as (
      select a.id,a.created_at,a.operation,a.stripe_transfer_id,a.stripe_payout_id,a.confirmed_no_effect,a.returned_funds_at,
        m.terminal_status,m.is_current
      from private.stripe_payout_attempts a
      left join private.stripe_payout_mappings m on m.stripe_payout_id=a.stripe_payout_id
      where a.item_id=p_reference and (after_id is null or (a.created_at,a.id)>(after_at,after_id))
      order by a.created_at,a.id limit page_size+1
    )
    select jsonb_agg(jsonb_build_object('reference',id,'createdAt',created_at,'orderAt',created_at,'operation',operation,
      'transferId',stripe_transfer_id,'payoutId',stripe_payout_id,'confirmedNoEffect',confirmed_no_effect,
      'returnedAt',returned_funds_at,'bankStatus',terminal_status,'isCurrent',is_current)
      order by created_at,id) into items from page;
  elsif p_section='history' then
    with page as (
      select a.id,a.created_at,a.action,a.reason,a.previous_value->>'status' as prior_state,
        a.new_value->>'status' as next_state
      from public.audit_logs a where a.entity_type='payout_batch_items' and a.entity_id=p_reference
        and a.action in ('payout_item.queued','payout.deferred','payout.provider_observed','payout.stripe_bank_reconciled')
        and (after_id is null or (a.created_at,a.id)>(after_at,after_id))
      order by a.created_at,a.id limit page_size+1
    )
    select jsonb_agg(jsonb_build_object('reference',id,'createdAt',created_at,'orderAt',created_at,'action',action,
      'reason',reason,'priorState',prior_state,'nextState',next_state) order by created_at,id) into items from page;
  elsif p_section='alerts' then
    with page as (
      select n.id,n.occurred_at,n.kind from private.payout_notice_events n where n.notify_admin
        and ((p_kind='item' and n.item_id=p_reference)
          or (p_kind='hold' and n.item_id is null and n.barber_id=p_reference
            and n.occurred_at >= (record_data->>'attentionSince')::timestamptz))
        and (after_id is null or (n.occurred_at,n.id)>(after_at,after_id))
      order by n.occurred_at,n.id limit page_size+1
    )
    select jsonb_agg(jsonb_build_object('reference',id,'createdAt',occurred_at,'orderAt',occurred_at,'kind',kind)
      order by occurred_at,id) into items from page;
  end if;

  return private.admin_payout_page(items,page_size,scope_key)
    || jsonb_build_object('kind',p_kind,'section',p_section,'record',record_data,'serverNow',statement_timestamp());
end
$$;

create function public.admin_get_payout_record(
  p_kind text,p_reference uuid,p_section text default null,p_cursor text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  section text := coalesce(p_section,case when p_kind='batch' then 'items' else 'earnings' end);
  result jsonb;
begin
  perform private.require_active_dashboard_admin();
  result := private.admin_payout_record(p_kind,p_reference,section,p_cursor);
  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id,metadata)
    values(auth.uid(),'admin','admin.payout_record_viewed','payout_' || p_kind,p_reference,jsonb_build_object('section',section));
  return result;
end
$$;

revoke all on private.admin_payout_items,private.admin_payout_holds from public,anon,authenticated,service_role;
revoke all on function private.admin_payout_cursor(text,text),private.admin_payout_page(jsonb,integer,text),
  private.admin_payout_attention(text,text),private.admin_payout_record(text,uuid,text,text),
  public.admin_list_payout_batches(text,text,text,text),public.admin_list_payout_attention(text,text),
  public.admin_get_payout_record(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_list_payout_batches(text,text,text,text),public.admin_list_payout_attention(text,text),
  public.admin_get_payout_record(text,uuid,text,text) to authenticated;

commit;
