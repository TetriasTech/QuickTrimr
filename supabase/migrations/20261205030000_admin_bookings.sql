-- P5-T04 / TRIMR-92. Verified, audited booking reconciliation reads.
begin;

insert into private.platform_config (key, value)
values ('admin_booking_reads', '{"pageSize":20,"timezone":"Australia/Sydney"}');

create index bookings_admin_directory_idx on public.bookings (created_at desc, id desc);
create index bookings_admin_status_idx on public.bookings (status, created_at desc, id desc);
create index bookings_admin_type_idx on public.bookings (booking_type, created_at desc, id desc);
create index booking_history_admin_order_idx on public.booking_status_history (booking_id, created_at, id);
create index payments_admin_booking_order_idx on public.payments (booking_id, created_at desc, id desc)
  where booking_id is not null;
create index refund_mappings_admin_payment_idx on private.stripe_refund_mappings (payment_id, operation_id);

-- Reuse one projection across list and detail. Orders and limits remain in callers.
create view private.admin_booking_summaries with (security_invoker = true) as
  select b.id, b.request_id, b.status, b.booking_type, b.client_id, b.barber_id, b.created_at,
    jsonb_build_object('bookingId', b.id, 'status', b.status, 'bookingType', b.booking_type,
      'clientId', b.client_id, 'barberId', b.barber_id, 'scheduledFor', r.scheduled_for,
      'createdAt', b.created_at, 'grossCents', b.gross_cents) as summary
  from public.bookings b join public.booking_requests r on r.id = b.request_id;
revoke all on private.admin_booking_summaries from public, anon, authenticated, service_role;

create function private.admin_booking_uuid(value text, field text) returns uuid
language plpgsql immutable strict set search_path = '' as $$
begin
  if char_length(value) <> 36 or not pg_input_is_valid(value, 'uuid') then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = field;
  end if;
  return value::uuid;
end
$$;

-- Input arrays contain at most one extra item. Use the last displayed row as the cursor.
create function private.admin_booking_page(items jsonb, page_size integer, id_key text)
returns jsonb language sql immutable set search_path = '' as $$
  select case when jsonb_array_length(items) > page_size
    then jsonb_build_object('rows', items - page_size, 'nextCursor', items->(page_size - 1)->id_key)
    else jsonb_build_object('rows', coalesce(items, '[]'::jsonb), 'nextCursor', null)
  end;
$$;

create function public.admin_list_bookings(
  p_reference text default null, p_status text default null, p_type text default null,
  p_client_id text default null, p_barber_id text default null,
  p_from text default null, p_to text default null, p_cursor text default null,
  p_limit integer default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  config jsonb;
  max_size integer;
  page_size integer;
  selected_status public.booking_status;
  selected_type public.booking_type;
  search_reference uuid;
  client_filter uuid;
  barber_filter uuid;
  start_at timestamptz;
  end_at timestamptz;
  after_id uuid;
  after_time timestamptz;
  result jsonb;
begin
  perform private.require_active_dashboard_admin();
  select value into strict config from private.platform_config where key = 'admin_booking_reads';
  max_size := (config->>'pageSize')::integer;
  page_size := coalesce(p_limit, max_size);
  if page_size < 1 or page_size > max_size then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'limit';
  end if;
  if p_status is not null and not pg_input_is_valid(p_status, 'public.booking_status') then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'statusFilter';
  end if;
  if p_type is not null and not pg_input_is_valid(p_type, 'public.booking_type') then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'bookingType';
  end if;
  selected_status := p_status::public.booking_status;
  selected_type := p_type::public.booking_type;
  search_reference := private.admin_booking_uuid(nullif(btrim(p_reference), ''), 'reference');
  client_filter := private.admin_booking_uuid(p_client_id, 'clientId');
  barber_filter := private.admin_booking_uuid(p_barber_id, 'barberId');

  if p_from is not null then
    start_at := private.admin_overview_boundary(p_from, config->>'timezone', false, 'from');
  end if;
  if p_to is not null then
    end_at := private.admin_overview_boundary(p_to, config->>'timezone', true, 'to');
  end if;
  if end_at < start_at or (char_length(p_from) = 10 and char_length(p_to) = 10 and end_at = start_at) then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'to';
  end if;

  after_id := private.admin_booking_uuid(p_cursor, 'cursor');
  if after_id is not null then
    select created_at into after_time from public.bookings where id = after_id;
    if not found then raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor'; end if;
  end if;

  select private.admin_booking_page(jsonb_agg(summary order by created_at desc, id desc), page_size, 'bookingId')
    into result
  from (
    select id, created_at, summary from private.admin_booking_summaries b
    where (search_reference is null or b.id = search_reference or b.request_id = search_reference)
      and (selected_status is null or b.status = selected_status)
      and (selected_type is null or b.booking_type = selected_type)
      and (client_filter is null or b.client_id = client_filter)
      and (barber_filter is null or b.barber_id = barber_filter)
      and (start_at is null or b.created_at >= start_at)
      and (end_at is null or b.created_at < end_at)
      and (after_id is null or (b.created_at, b.id) < (after_time, after_id))
    order by b.created_at desc, b.id desc limit page_size + 1
  ) candidates;

  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
  values (auth.uid(), 'admin', 'admin.bookings_listed', 'booking_directory', auth.uid());
  return jsonb_build_object('results', result->'rows', 'nextCursor', result->'nextCursor');
end
$$;

create function private.admin_booking_history(
  booking_ref uuid, after_id uuid, page_size integer
) returns jsonb language plpgsql stable set search_path = '' as $$
declare after_time timestamptz;
begin
  if after_id is not null then
    select created_at into after_time from public.booking_status_history
    where id = after_id and booking_id = booking_ref;
    if not found then raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor'; end if;
  end if;
  return (
    select private.admin_booking_page(jsonb_agg(jsonb_build_object(
      'reference', id, 'createdAt', created_at, 'fromStatus', from_status, 'toStatus', to_status,
      'actorId', actor_id, 'actorRole', actor_role, 'reason', reason
    ) order by created_at, id), page_size, 'reference')
    from (
      select id, created_at, from_status, to_status, actor_id, actor_role, reason
      from public.booking_status_history
      where booking_id = booking_ref and (after_id is null or (created_at, id) > (after_time, after_id))
      order by created_at, id limit page_size + 1
    ) candidates
  );
end
$$;

create function private.admin_booking_disputes(
  booking_ref uuid, after_id uuid, page_size integer
) returns jsonb language plpgsql stable set search_path = '' as $$
declare after_time timestamptz;
begin
  if after_id is not null then
    select created_at into after_time from public.disputes
    where id = after_id and booking_id = booking_ref;
    if not found then raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor'; end if;
  end if;
  return (
    select private.admin_booking_page(jsonb_agg(jsonb_build_object(
      'reference', id, 'createdAt', created_at, 'status', status, 'reasonCategory', reason_category
    ) order by created_at desc, id desc), page_size, 'reference')
    from (
      select id, created_at, status, reason_category from public.disputes
      where booking_id = booking_ref and (after_id is null or (created_at, id) < (after_time, after_id))
      order by created_at desc, id desc limit page_size + 1
    ) candidates
  );
end
$$;

create function private.admin_booking_payments(
  booking_ref uuid, request_ref uuid, after_id uuid, page_size integer
) returns jsonb language plpgsql stable set search_path = '' as $$
declare after_time timestamptz;
begin
  if after_id is not null then
    select created_at into after_time from public.payments where id = after_id
      and (booking_id = booking_ref or (booking_id is null and booking_request_id = request_ref));
    if not found then raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor'; end if;
  end if;
  return (
    with candidates as (
      select id, created_at, status, gross_cents, refunded_cents, stripe_payment_intent_id,
        capture_failure_reason, recovery_deadline
      from public.payments
      where (booking_id = booking_ref or (booking_id is null and booking_request_id = request_ref))
        and (after_id is null or (created_at, id) < (after_time, after_id))
      order by created_at desc, id desc limit page_size + 1
    )
    select private.admin_booking_page(jsonb_agg(jsonb_build_object(
      'reference', p.id, 'createdAt', p.created_at, 'status', p.status, 'grossCents', p.gross_cents,
      'capturedCents', case
        when p.status in ('captured', 'refunded', 'partially_refunded') or exists (
          select 1 from private.payment_capture_events e
          where e.payment_id = p.id and e.booking_id = booking_ref and e.outcome = 'captured'
        ) then p.gross_cents
        when p.status = 'disputed' then null
        else 0 end,
      'refundedCents', p.refunded_cents, 'captureFailureReason', p.capture_failure_reason,
      'recoveryDeadline', p.recovery_deadline,
      'stripePaymentIntentId', case when p.stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]+$'
        then p.stripe_payment_intent_id end,
      'retiredStripePaymentIntentId', case when r.stripe_intent_id ~ '^pi_[A-Za-z0-9]+$'
        then r.stripe_intent_id end,
      'retiredAt', r.released_at
    ) order by p.created_at desc, p.id desc), page_size, 'reference')
    from candidates p left join private.retired_request_payment_intents r on r.payment_id = p.id
  );
end
$$;

create function private.admin_booking_refunds(
  booking_ref uuid, request_ref uuid, after_id uuid, page_size integer
) returns jsonb language sql stable set search_path = '' as $$
  with candidates as (
    select r.operation_id, r.payment_id, r.stripe_refund_id, r.amount_cents, r.provider_status, r.is_cancellation
    from public.payments p join private.stripe_refund_mappings r on r.payment_id = p.id
    where (p.booking_id = booking_ref or (p.booking_id is null and p.booking_request_id = request_ref))
      and (after_id is null or r.operation_id > after_id)
    order by r.operation_id limit page_size + 1
  )
  select private.admin_booking_page(jsonb_agg(jsonb_build_object(
    'reference', operation_id, 'paymentId', payment_id, 'refundId', stripe_refund_id,
    'refundCents', amount_cents, 'status', provider_status, 'isCancellation', is_cancellation
  ) order by operation_id), page_size, 'reference')
  from candidates;
$$;

-- A stable read uses one statement snapshot for the booking summary and all
-- related facts, even when a worker commits a transition during this request.
create function private.admin_booking_record(
  p_booking_id uuid, p_section text, p_cursor text
) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  page_size integer;
  after_id uuid;
  booking jsonb;
  request jsonb;
  request_ref uuid;
  earning jsonb;
  cancellation jsonb;
  page jsonb;
begin
  if p_booking_id is null or p_section is null or p_section not in ('history', 'payments', 'disputes', 'refunds') then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'section';
  end if;
  after_id := private.admin_booking_uuid(p_cursor, 'cursor');

  select summary, request_id into booking, request_ref
  from private.admin_booking_summaries where id = p_booking_id;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  if p_section = 'refunds' and after_id is not null and not exists (
    select 1 from private.stripe_refund_mappings r join public.payments p on p.id = r.payment_id
    where r.operation_id = after_id
      and (p.booking_id = p_booking_id or (p.booking_id is null and p.booking_request_id = request_ref))
  ) then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor';
  end if;

  select jsonb_build_object('requestId', r.id, 'status', r.status, 'createdAt', r.created_at,
    'expiresAt', r.expires_at, 'serviceName', s.service_snapshot->>'displayName',
    'servicePriceCents', coalesce(s.service_price_cents, b.service_price_cents),
    'commissionPctSnapshot', coalesce(s.commission_pct_snapshot, b.commission_pct_snapshot),
    'commissionCents', coalesce(s.commission_cents, b.commission_cents),
    'barberNetCents', coalesce(s.barber_net_cents, b.barber_net_cents),
    'cancellationRefundPct', s.cancellation_refund_pct,
    'cancellationInconveniencePct', s.cancellation_inconvenience_pct,
    'lateCancelWindowHours', s.late_cancel_window_hours)
    into request
  from public.bookings b join public.booking_requests r on r.id = b.request_id
  left join private.booking_request_snapshots s on s.request_id = r.id
  where b.id = p_booking_id;

  select jsonb_build_object('earningId', id, 'status', status, 'barberNetCents', barber_net_cents)
    into earning from public.barber_earnings where booking_id = p_booking_id;
  select jsonb_build_object('ruleApplied', rule_applied, 'status', status, 'confirmedAt', confirmed_at,
    'actorId', actor_id, 'refundCents', refund_cents, 'barberInconvenienceCents', inconvenience_cents)
    into cancellation from private.booking_cancellations where booking_id = p_booking_id;

  select (value->>'pageSize')::integer into strict page_size
  from private.platform_config where key = 'admin_booking_reads';
  page := case p_section
    when 'history' then private.admin_booking_history(p_booking_id, after_id, page_size)
    when 'disputes' then private.admin_booking_disputes(p_booking_id, after_id, page_size)
    when 'payments' then private.admin_booking_payments(p_booking_id, request_ref, after_id, page_size)
    when 'refunds' then private.admin_booking_refunds(p_booking_id, request_ref, after_id, page_size)
  end;

  return jsonb_build_object('booking', booking, 'request', request, 'earning', earning,
    'cancellation', cancellation, 'section', p_section) || page;
end
$$;

create function public.admin_get_booking_detail(
  p_booking_id uuid, p_section text default 'history', p_cursor text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare record_page jsonb;
begin
  perform private.require_active_dashboard_admin();
  record_page := private.admin_booking_record(p_booking_id, p_section, p_cursor);

  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'admin', 'admin.booking_viewed', 'booking_detail', p_booking_id,
    jsonb_build_object('section', p_section));
  return record_page;
end
$$;

revoke all on function private.admin_booking_uuid(text, text),
  private.admin_booking_page(jsonb, integer, text),
  private.admin_booking_history(uuid, uuid, integer),
  private.admin_booking_disputes(uuid, uuid, integer),
  private.admin_booking_payments(uuid, uuid, uuid, integer),
  private.admin_booking_refunds(uuid, uuid, uuid, integer),
  private.admin_booking_record(uuid, text, text),
  public.admin_list_bookings(text, text, text, text, text, text, text, text, integer),
  public.admin_get_booking_detail(uuid, text, text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.admin_list_bookings(text, text, text, text, text, text, text, text, integer),
  public.admin_get_booking_detail(uuid, text, text) to authenticated;

commit;
