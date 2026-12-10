-- P5-T09 / TRIMR-97. Bounded, read-only dashboard reconciliation.
begin;

create index payments_admin_created_idx on public.payments (created_at desc, id desc);
create index earnings_admin_created_idx on public.barber_earnings (created_at desc, id desc);
create index payment_reviews_admin_order_idx on private.stripe_payment_reviews (payment_id, id);

-- Use stored settlement receipts and adjustment records. The read model never
-- replays an operation or recalculates a refund from today's commission.
create view private.admin_financial_payments with (security_invoker = true) as
select p.id, p.created_at, p.status, p.gross_cents,
  coalesce(r.client_id, b.client_id) as client_id,
  coalesce(r.barber_id, b.barber_id) as barber_id,
  jsonb_build_object(
    'reference',p.id,'createdAt',p.created_at,'status',p.status,
    'clientId',coalesce(r.client_id,b.client_id),'barberId',coalesce(r.barber_id,b.barber_id),
    'bookingId',p.booking_id,'earningId',e.id,'grossCents',p.gross_cents,
    'stripePaymentIntentId',case when p.stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]+$'
      then p.stripe_payment_intent_id end,
    'originalCommissionCents',coalesce(p.commission_cents,b.commission_cents),
    'originalBarberCents',coalesce(p.barber_net_cents,b.barber_net_cents),
    'capturedCents',facts.captured_cents,'confirmedRefundedCents',facts.refunded_cents,
    'recordedRefundedCents',p.refunded_cents,
    'retainedCommissionCents',amounts.commission,
    'barberEntitlementCents',amounts.barber,
    'retainedFeeCents',amounts.fee,
    'platformNetCents',amounts.commission - amounts.fee,
    'isCancellation',c.booking_id is not null,'cancellationRefundStatus',c.status,
    'requiresReview',facts.review_required
  ) as row,
  facts.captured_cents, facts.refunded_cents, amounts.commission,
  amounts.fee, amounts.commission - amounts.fee as platform_net,
  (facts.captured_cents > 0 or facts.review_required) as applies_to_totals
from public.payments p
left join public.bookings b on b.id=p.booking_id
left join public.booking_requests r on r.id=p.booking_request_id
left join public.barber_earnings e on e.booking_id=b.id
left join private.booking_cancellations c on c.payment_id=p.id and c.booking_id=b.id
left join private.payment_capture_events captured on captured.payment_id=p.id
  and captured.booking_id=p.booking_id and captured.outcome='captured'
left join lateral (
  select coalesce(sum(m.amount_cents) filter (where m.provider_status='succeeded'),0) as matched,
    coalesce(sum(m.amount_cents) filter (where m.provider_status='succeeded' and m.is_cancellation),0) as matched_cancellation,
    coalesce(bool_or(m.provider_status in ('pending','requires_action')),false) as pending
  from private.stripe_refund_mappings m where m.payment_id=p.id
) refunds on true
left join lateral (
  select op.receipt from private.admin_financial_operations op
  where op.booking_id=p.booking_id and op.payment_id=p.id and op.state='succeeded'
    and (op.receipt->>'refundedCents')::integer=refunds.matched
  order by op.created_at desc,op.id desc limit 1
) settlement on true
cross join lateral (
  select case when captured.payment_id is not null and p.stripe_charge_id is not null
      then p.gross_cents else 0 end as captured_cents,
    case when captured.payment_id is not null and p.stripe_charge_id is not null
      and refunds.matched <= p.gross_cents then refunds.matched else 0::bigint end as refunded_cents,
    (refunds.pending or refunds.matched <> p.refunded_cents or refunds.matched > p.gross_cents
      or p.status='disputed'
      or (p.status in ('captured','partially_refunded','refunded')
        and (captured.payment_id is null or p.stripe_charge_id is null))
      or coalesce(c.status in ('pending','failed'),false)
      or coalesce(c.status='succeeded' and refunds.matched_cancellation <> refunds.matched,false)
      or case when b.id is not null then private.has_stripe_payment_review_hold(b.id)
        else exists(select from private.stripe_payment_reviews pr where pr.payment_id=p.id) end
    ) as review_required
) facts
cross join lateral (
  select case when facts.captured_cents > 0 and not facts.review_required then
    case
      when settlement.receipt is not null then (settlement.receipt->>'platformRetainedCents')::integer
      when c.status='succeeded' and c.refund_cents=facts.refunded_cents then 0
      when facts.refunded_cents=0 and c.booking_id is null then coalesce(p.commission_cents,b.commission_cents)
    end end as commission,
  case when facts.captured_cents > 0 and not facts.review_required then
    case
      when settlement.receipt is not null then (settlement.receipt->>'barberNetCents')::integer
      when c.status='succeeded' and c.refund_cents=facts.refunded_cents then c.inconvenience_cents
      when facts.refunded_cents=0 and c.booking_id is null then coalesce(p.barber_net_cents,b.barber_net_cents)
    end end as barber,
  case when facts.captured_cents > 0 and not facts.review_required then
    case
      when settlement.receipt is not null then (settlement.receipt->>'retainedProcessingFeeCents')::integer
      when facts.refunded_cents=0 or (c.status='succeeded' and c.refund_cents=facts.refunded_cents)
        then p.processing_fee_cents
    end end as fee
) amounts;

create view private.admin_financial_earnings with (security_invoker = true) as
select e.id,e.created_at,e.status,e.barber_id,e.gross_cents,e.commission_cents,e.barber_net_cents,
  jsonb_build_object(
    'reference',e.id,'createdAt',e.created_at,'status',e.status,
    'barberId',e.barber_id,'bookingId',b.id,'paymentId',payment.id,
    'grossCents',e.gross_cents,'originalCommissionCents',b.commission_cents,
    'originalBarberCents',b.barber_net_cents,
    'commissionCents',e.commission_cents,'barberNetCents',e.barber_net_cents,
    'isCancellation',c.booking_id is not null
  ) as row
from public.barber_earnings e
join public.bookings b on b.id=e.booking_id
left join private.booking_cancellations c on c.booking_id=b.id
left join lateral (
  select p.id from public.payments p where p.booking_id=b.id
  order by (p.booking_request_id is not distinct from b.request_id) desc,p.created_at desc,p.id desc
  limit 1
) payment on true;

create function public.admin_list_financial_records(p_kind text,p_query jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  config jsonb;
  zone text;
  today date;
  from_day date;
  to_day date;
  start_at timestamptz;
  end_at timestamptz;
  page_size integer;
  cutoff_id uuid;
  cutoff_time timestamptz;
  client_filter uuid;
  barber_filter uuid;
  filter_key text;
  cursor_value text := p_query->>'cursor';
  requested_status text := p_query->>'status';
  payment_filter public.payment_status;
  earning_filter public.earning_status;
  min_gross integer;
  max_gross integer;
  result jsonb;
begin
  perform private.require_active_dashboard_admin();
  if p_kind is null or p_kind not in ('payments','earnings') then
    raise sqlstate 'PT422' using message='validation_failed',detail='kind';
  end if;
  if jsonb_typeof(p_query) is distinct from 'object'
    or (p_query - array['status','from','to','clientId','barberId','minGrossCents','maxGrossCents','cursor','limit']) <> '{}'::jsonb
    or (p_kind='earnings' and p_query ?| array['clientId','minGrossCents','maxGrossCents']) then
    raise sqlstate 'PT422' using message='validation_failed',detail='_request';
  end if;
  foreach filter_key in array array['limit','minGrossCents','maxGrossCents'] loop
    if p_query ? filter_key and (jsonb_typeof(p_query->filter_key) <> 'number'
      or not pg_input_is_valid(p_query->>filter_key,'integer')) then
      raise sqlstate 'PT422' using message='validation_failed',detail=filter_key;
    end if;
  end loop;
  select value into strict config from private.platform_config where key='admin_overview';
  zone := config->>'timezone';
  today := (statement_timestamp() at time zone zone)::date;
  page_size := coalesce((p_query->>'limit')::integer,(config->>'pageSize')::integer);
  if page_size < 1 or page_size > (config->>'pageSize')::integer then
    raise sqlstate 'PT422' using message='validation_failed',detail='limit';
  end if;
  if (p_query->>'from' is null) <> (p_query->>'to' is null) then
    raise sqlstate 'PT422' using message='invalid_date_range',detail='to';
  end if;
  if p_query->>'from' is null then
    from_day := today - ((config->>'defaultDays')::integer - 1);
    to_day := today;
    start_at := from_day::timestamp at time zone zone;
    end_at := (to_day+1)::timestamp at time zone zone;
  else
    if p_query->>'from' !~ '^\d{4}-\d{2}-\d{2}$' or p_query->>'to' !~ '^\d{4}-\d{2}-\d{2}$' then
      raise sqlstate 'PT422' using message='invalid_date_range',detail='to';
    end if;
    start_at := private.admin_overview_boundary(p_query->>'from',zone,false,'from');
    end_at := private.admin_overview_boundary(p_query->>'to',zone,true,'to');
    from_day := (p_query->>'from')::date;
    to_day := (p_query->>'to')::date;
  end if;
  if to_day < from_day or to_day - from_day >= (config->>'maxDays')::integer then
    raise sqlstate 'PT422' using message='invalid_date_range',detail='to';
  end if;
  client_filter := private.admin_booking_uuid(p_query->>'clientId','clientId');
  barber_filter := private.admin_booking_uuid(p_query->>'barberId','barberId');
  min_gross := (p_query->>'minGrossCents')::integer;
  max_gross := (p_query->>'maxGrossCents')::integer;
  if min_gross < 0 or max_gross < 0 or max_gross < min_gross then
    raise sqlstate 'PT422' using message='validation_failed',detail='maxGrossCents';
  end if;
  if p_kind='payments' then
    if requested_status is not null and not pg_input_is_valid(requested_status,'public.payment_status') then
      raise sqlstate 'PT422' using message='validation_failed',detail='status';
    end if;
    payment_filter := requested_status::public.payment_status;
  else
    if requested_status is not null and not pg_input_is_valid(requested_status,'public.earning_status') then
      raise sqlstate 'PT422' using message='validation_failed',detail='status';
    end if;
    earning_filter := requested_status::public.earning_status;
  end if;

  filter_key := md5(jsonb_build_array(p_kind,from_day,to_day,requested_status,client_filter,
    barber_filter,min_gross,max_gross)::text);
  if cursor_value is not null then
    if char_length(cursor_value) <> 69 or left(cursor_value,33) <> filter_key || ':' then
      raise sqlstate 'PT422' using message='validation_failed',detail='cursor';
    end if;
    cutoff_id := private.admin_booking_uuid(right(cursor_value,36),'cursor');
    if p_kind='payments' then
      select created_at into cutoff_time from public.payments where id=cutoff_id;
    else
      select created_at into cutoff_time from public.barber_earnings where id=cutoff_id;
    end if;
    if cutoff_time is null or cutoff_time < start_at or cutoff_time >= end_at then
      raise sqlstate 'PT422' using message='validation_failed',detail='cursor';
    end if;
  end if;

  if p_kind='payments' then
    with filtered as materialized (
      select p.id,p.created_at,p.row,p.captured_cents,p.refunded_cents,p.commission,p.fee,p.platform_net,p.applies_to_totals
      from private.admin_financial_payments p where p.created_at>=start_at and p.created_at<end_at
        and (payment_filter is null or p.status=payment_filter)
        and (client_filter is null or p.client_id=client_filter)
        and (barber_filter is null or p.barber_id=barber_filter)
        and (min_gross is null or p.gross_cents>=min_gross)
        and (max_gross is null or p.gross_cents<=max_gross)
    ), page as (
      select id,created_at,row from filtered
      where cutoff_id is null or (created_at,id)<(cutoff_time,cutoff_id)
      order by created_at desc,id desc limit page_size+1
    ), totals as (
      select count(*) as matching,coalesce(sum(captured_cents),0) as captured,
        coalesce(sum(refunded_cents),0) as refunded,coalesce(sum(commission),0) as commission,
        coalesce(sum(fee),0) as fee,coalesce(sum(platform_net),0) as net,
        count(*) filter(where applies_to_totals and commission is null) as missing_commission,
        count(*) filter(where applies_to_totals and fee is null) as missing_fee,
        count(*) filter(where applies_to_totals and platform_net is null) as missing_net
      from filtered
    )
    select private.admin_booking_page((select jsonb_agg(row order by created_at desc,id desc) from page),page_size,'reference')
      || jsonb_build_object('totals',jsonb_build_object('count',matching,'capturedCents',captured,'refundedCents',refunded,
        'retainedCommissionCents',case when missing_commission=0 then commission end,
        'retainedFeeCents',case when missing_fee=0 then fee end,
        'platformNetCents',case when missing_net=0 then net end,
        'incompleteCommissionCount',missing_commission,'incompleteFeeCount',missing_fee,'incompleteNetCount',missing_net))
      into result from totals;
  else
    with filtered as materialized (
      select e.id,e.created_at,e.row,e.gross_cents,e.commission_cents,e.barber_net_cents
      from private.admin_financial_earnings e where e.created_at>=start_at and e.created_at<end_at
        and (earning_filter is null or e.status=earning_filter)
        and (barber_filter is null or e.barber_id=barber_filter)
    ), page as (
      select id,created_at,row from filtered where cutoff_id is null or (created_at,id)<(cutoff_time,cutoff_id)
      order by created_at desc,id desc limit page_size+1
    )
    select private.admin_booking_page((select jsonb_agg(row order by created_at desc,id desc) from page),page_size,'reference')
      || jsonb_build_object('totals',jsonb_build_object('count',count(*),
        'grossCents',coalesce(sum(gross_cents),0),'commissionCents',coalesce(sum(commission_cents),0),
        'barberNetCents',coalesce(sum(barber_net_cents),0)))
      into result from filtered;
  end if;
  if result->>'nextCursor' is not null then
    result := jsonb_set(result,'{nextCursor}',to_jsonb(filter_key || ':' || (result->>'nextCursor')));
  end if;
  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id)
    values(auth.uid(),'admin','admin.financial_records_listed',p_kind,auth.uid());
  return result || jsonb_build_object('kind',p_kind,'from',from_day,'to',to_day);
end
$$;

create function private.admin_financial_record(
  p_kind text,p_reference uuid,p_section text,p_cursor uuid,p_refund uuid
) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  max_size integer;
  parent_ref uuid;
  item jsonb;
  related jsonb;
  detail jsonb;
begin
  if p_reference is null or p_kind not in ('payments','earnings') or p_kind is null
    or p_section not in ('refunds','reviews') or p_section is null
    or (p_kind='earnings' and (p_section <> 'refunds' or p_cursor is not null or p_refund is not null))
    or (p_refund is not null and (p_cursor is not null or p_section <> 'refunds')) then
    raise sqlstate 'PT422' using message='validation_failed',detail='_request';
  end if;
  select (value->>'pageSize')::integer into strict max_size from private.platform_config where key='admin_overview';
  if p_kind='earnings' then
    select e.row into item from private.admin_financial_earnings e where e.id=p_reference;
    parent_ref := (item->>'paymentId')::uuid;
    select p.row into related from private.admin_financial_payments p where p.id=parent_ref;
  else
    select p.row into item from private.admin_financial_payments p where p.id=p_reference;
    parent_ref := p_reference;
  end if;
  if item is null then raise sqlstate 'PT404' using message='not_found'; end if;

  if p_section='refunds' then
    if p_refund is not null and not exists(select from private.stripe_refund_mappings
      where payment_id=parent_ref and operation_id=p_refund) then
      raise sqlstate 'PT404' using message='not_found';
    end if;
    if p_cursor is not null and not exists(select from private.stripe_refund_mappings
      where payment_id=parent_ref and operation_id=p_cursor) then
      raise sqlstate 'PT422' using message='validation_failed',detail='cursor';
    end if;
    select private.admin_booking_page(jsonb_agg(jsonb_build_object(
      'reference',operation_id,'stripeReference',stripe_refund_id,'amountCents',amount_cents,
      'status',provider_status,'isCancellation',is_cancellation
      ) order by operation_id),max_size,'reference')
    into detail from (
      select m.operation_id,m.stripe_refund_id,m.amount_cents,m.provider_status,m.is_cancellation
      from private.stripe_refund_mappings m where m.payment_id=parent_ref
        and (p_cursor is null or m.operation_id>p_cursor) and (p_refund is null or m.operation_id=p_refund)
      order by m.operation_id limit max_size+1
    ) page;
  else
    if p_cursor is not null and not exists(select from private.stripe_payment_reviews
      where payment_id=parent_ref and id=p_cursor) then
      raise sqlstate 'PT422' using message='validation_failed',detail='cursor';
    end if;
    select private.admin_booking_page(jsonb_agg(jsonb_build_object(
      'reference',id,'stripeReference',object_id,'amountCents',observed_cents,
      'status',provider_status,'source',source,'createdAt',created_at
      ) order by id),max_size,'reference')
    into detail from (
      select r.id,r.object_id,r.observed_cents,r.provider_status,r.source,r.created_at
      from private.stripe_payment_reviews r where r.payment_id=parent_ref and (p_cursor is null or r.id>p_cursor)
      order by r.id limit max_size+1
    ) page;
  end if;

  return detail || jsonb_build_object('kind',p_kind,'record',item,'payment',related,'section',p_section);
end
$$;

create function public.admin_get_financial_record(
  p_kind text,p_reference uuid,p_section text default 'refunds',p_cursor uuid default null,p_refund uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  perform private.require_active_dashboard_admin();
  result := private.admin_financial_record(p_kind,p_reference,p_section,p_cursor,p_refund);
  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id,metadata)
    values(auth.uid(),'admin','admin.financial_record_viewed',p_kind,p_reference,jsonb_build_object('section',p_section));
  return result;
end
$$;

revoke all on private.admin_financial_payments,private.admin_financial_earnings from public,anon,authenticated,service_role;
revoke all on function private.admin_financial_record(text,uuid,text,uuid,uuid),public.admin_list_financial_records(text,jsonb),
  public.admin_get_financial_record(text,uuid,text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_list_financial_records(text,jsonb),
  public.admin_get_financial_record(text,uuid,text,uuid,uuid) to authenticated;

commit;
