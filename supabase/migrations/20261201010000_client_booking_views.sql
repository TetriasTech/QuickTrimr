-- P4-T01. Owned booking reads with server-side grouping, paging and actions.
begin;

insert into private.platform_config (key, value)
values ('client_booking_page_size', '20');

create index client_bookings_status_idx on public.bookings (client_id, status);
create index client_requests_status_idx on public.booking_requests (client_id, status, updated_at desc, id desc);
create index booking_history_latest_status_idx on public.booking_status_history (booking_id, created_at desc);

-- An explicit ID from history can refer to a request recorded before expiry was
-- enabled. Preserve the existing latest/active shortcuts and do not invent its deadline.
create or replace function private.get_client_booking_request(
  p_request_id uuid default null, p_active_available_now boolean default false
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  server_now timestamptz := clock_timestamp();
  request public.booking_requests;
begin
  if p_request_id is not null then
    select * into request from public.booking_requests r
      where r.id = p_request_id and r.client_id = caller;
  elsif p_active_available_now then
    select * into request from public.booking_requests r
      where r.client_id = caller and r.booking_type = 'available_now'
        and r.status = 'pending' and r.expires_at > server_now
      order by r.expires_at desc limit 1;
  else
    select * into request from public.booking_requests r
      where r.client_id = caller and r.expires_at is not null
      order by r.created_at desc, r.id desc limit 1;
  end if;
  if request.id is null then return null; end if;
  return jsonb_build_object(
    'id', request.id, 'bookingType', request.booking_type, 'status', request.status,
    'expiresAt', request.expires_at, 'serverNow', server_now
  );
end
$$;

-- Share cancellation eligibility with the existing preview/commit operation.
-- The private helper performs no authentication: both entry points authorize first.
create function private.booking_cancellation_terms(
  booking public.bookings, actor public.user_role, evaluated_at timestamptz
) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'actor', actor, 'bookingType', booking.booking_type,
    'evaluatedAt', evaluated_at, 'evaluatedAtMs', extract(epoch from evaluated_at) * 1000,
    'scheduledAtMs', extract(epoch from r.scheduled_for) * 1000,
    'lateCancellationHours', s.late_cancel_window_hours, 'refundPct', s.cancellation_refund_pct,
    'capturedCents', p.gross_cents, 'originalCommissionCents', booking.commission_cents,
    'retainedProcessingFeeCents', p.processing_fee_cents
  )
  from public.booking_requests r
  join private.booking_request_snapshots s on s.request_id = r.id
  join public.payments p on p.booking_request_id = r.id and p.booking_id = booking.id
  join private.payment_capture_events e on e.payment_id = p.id
    and e.booking_id = booking.id and e.outcome = 'captured'
  join public.barber_earnings earning on earning.booking_id = booking.id and earning.status = 'pending'
  where r.id = booking.request_id and r.status = 'accepted' and p.status = 'captured'
    and p.refunded_cents = 0 and p.gross_cents = booking.gross_cents and p.stripe_charge_id is not null
    and p.processing_fee_cents is not null
    and (booking.booking_type <> 'scheduled' or r.scheduled_for is not null)
    and booking.status in ('paid_confirmed', 'on_the_way', 'arrived')
    and not private.has_stripe_payment_review_hold(booking.id)
    and not exists (
      select from public.disputes where booking_id = booking.id and status in ('open', 'under_review')
    );
$$;

create or replace function public.read_booking_cancellation_terms(p_booking_id uuid, p_actor_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  booking public.bookings;
  actor public.user_role;
  terms jsonb;
begin
  perform private.require_stripe_worker();
  select * into booking from public.bookings where id = p_booking_id;
  select role into actor from public.profiles where id = p_actor_id;
  if not coalesce(
    (actor = 'client' and booking.client_id = p_actor_id)
    or (actor = 'barber' and booking.barber_id = p_actor_id), false
  ) then raise insufficient_privilege using message = 'forbidden'; end if;
  terms := private.booking_cancellation_terms(booking, actor, clock_timestamp());
  if terms is null then raise sqlstate 'PT409' using message = 'booking_not_cancellable'; end if;
  return terms;
end
$$;

create function private.client_booking_segment(
  status public.booking_status, kind public.booking_type, scheduled_for timestamptz, server_now timestamptz
) returns text language sql immutable set search_path = '' as $$
  select case
    when status in ('expired', 'declined', 'completed_by_client', 'completed', 'cancelled', 'refunded', 'admin_resolved')
      then 'past'
    when status = 'paid_confirmed' and kind = 'scheduled' and scheduled_for > server_now
      then 'upcoming'
    else 'active'
  end;
$$;

create function private.client_booking_summary(
  id uuid, kind text, booking_type public.booking_type, status public.booking_status,
  scheduled_for timestamptz, status_changed_at timestamptz, barber_name text, service_name text, price integer
) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', id, 'kind', kind, 'bookingType', booking_type, 'status', status,
    'scheduledFor', scheduled_for, 'statusChangedAt', status_changed_at,
    'barberName', barber_name, 'serviceName', service_name, 'servicePriceCents', price, 'currency', 'AUD'
  );
$$;

create function public.list_client_bookings(p_segment text, p_cursor jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  server_now timestamptz := statement_timestamp();
  page_size integer;
  cursor_at timestamptz;
  cursor_id uuid;
  cursor_kind text;
begin
  if p_segment is null or p_segment not in ('active', 'upcoming', 'past') then
    raise sqlstate 'PT422' using message = 'invalid_booking_segment';
  end if;
  if p_cursor is not null then
    cursor_at := (p_cursor->>'sortAt')::timestamptz;
    cursor_id := (p_cursor->>'id')::uuid;
    cursor_kind := p_cursor->>'kind';
    if p_cursor->>'segment' is distinct from p_segment or cursor_at is null or not isfinite(cursor_at)
      or cursor_id is null or cursor_kind is null or cursor_kind not in ('booking', 'request')
    then raise sqlstate 'PT422' using message = 'invalid_booking_cursor'; end if;
  end if;
  select (value #>> '{}')::integer into strict page_size
    from private.platform_config where key = 'client_booking_page_size';

  return (
    with source as (
      select b.id, 'booking'::text as kind, b.request_id, b.barber_id,
        b.booking_type, b.status, b.service_price_cents, r.service_category_id, r.scheduled_for,
        coalesce(h.created_at, b.created_at) as status_changed_at
      from public.bookings b
      join public.booking_requests r on r.id = b.request_id
      left join lateral (
        select created_at from public.booking_status_history
        where booking_id = b.id order by created_at desc limit 1
      ) h on true
      where b.client_id = caller and r.client_id = caller
        and private.client_booking_segment(b.status, b.booking_type, r.scheduled_for, server_now) = p_segment
      union all
      select r.id, 'request', r.id, r.barber_id, r.booking_type,
        (case when r.status = 'pending' then 'requested' else r.status::text end)::public.booking_status,
        null::integer, r.service_category_id, r.scheduled_for, r.updated_at
      from public.booking_requests r
      where r.client_id = caller
        and ((p_segment = 'active' and r.status = 'pending')
          or (p_segment = 'past' and r.status in ('expired', 'declined', 'cancelled')))
        and not exists (select from public.bookings where request_id = r.id)
    ), ordered as (
      select *, case when p_segment = 'upcoming' then scheduled_for else status_changed_at end as sort_at
      from source
    ), window_rows as (
      select *
      from ordered
      where cursor_id is null
        or (p_segment = 'upcoming' and (sort_at, id, kind) > (cursor_at, cursor_id, cursor_kind))
        or (p_segment <> 'upcoming'
          and (sort_at < cursor_at or (sort_at = cursor_at and (id, kind) > (cursor_id, cursor_kind))))
      order by case when p_segment = 'upcoming' then sort_at end,
        case when p_segment <> 'upcoming' then sort_at end desc, id, kind
      limit page_size + 1
    ), candidates as (
      select *, row_number() over (
        order by case when p_segment = 'upcoming' then sort_at end,
          case when p_segment <> 'upcoming' then sort_at end desc, id, kind
      ) as position from window_rows
    )
    select jsonb_build_object(
      'items', coalesce(jsonb_agg(private.client_booking_summary(
        c.id, c.kind, c.booking_type, c.status, c.scheduled_for, c.status_changed_at,
        coalesce(s.barber_snapshot->>'displayName', bp.display_name),
        coalesce(s.service_snapshot->>'displayName', service.display_name),
        coalesce(c.service_price_cents, s.service_price_cents)
      ) order by c.position), '[]'::jsonb),
      'nextCursor', case when (select count(*) from candidates) > page_size then
        (select jsonb_build_object('segment', p_segment, 'sortAt', sort_at, 'id', id, 'kind', kind)
         from candidates where position = page_size)
      end
    )
    from candidates c
    left join private.booking_request_snapshots s on s.request_id = c.request_id
    left join public.barber_profiles bp on bp.id = c.barber_id and s.request_id is null
    left join public.service_categories service on service.id = c.service_category_id and s.request_id is null
    where c.position <= page_size
  );
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message = 'invalid_booking_cursor';
end
$$;

create function public.get_client_booking(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  server_now timestamptz := statement_timestamp();
  booking public.bookings;
  request public.booking_requests;
  snapshot private.booking_request_snapshots;
  payment public.payments;
  cancellation jsonb;
  status_changed_at timestamptz;
  barber_name text;
  service_name text;
  actions text[] := array[]::text[];
  payment_presentation text;
begin
  select * into booking from public.bookings where id = p_booking_id and client_id = caller;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  select * into request from public.booking_requests where id = booking.request_id and client_id = caller;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  select * into snapshot from private.booking_request_snapshots where request_id = request.id;
  select * into payment from public.payments where booking_request_id = request.id and booking_id = booking.id;
  select created_at into status_changed_at from public.booking_status_history
    where booking_id = booking.id order by created_at desc limit 1;

  if snapshot.request_id is null then
    select display_name into barber_name from public.barber_profiles where id = booking.barber_id;
    select display_name into service_name from public.service_categories where id = request.service_category_id;
  else
    barber_name := snapshot.barber_snapshot->>'displayName';
    service_name := snapshot.service_snapshot->>'displayName';
  end if;

  if booking.status in ('paid_confirmed', 'on_the_way', 'arrived')
    and private.booking_cancellation_terms(booking, 'client', server_now) is not null then
    actions := array_append(actions, 'cancel_booking');
  end if;
  if request.status = 'accepted' and booking.status = 'accepted_pending_payment'
    and payment.recovery_deadline > server_now
    and payment.status in ('capture_failed', 'requires_authorisation') then
    actions := array_append(actions, 'retry_payment');
  end if;

  payment_presentation := case
    when payment.status in ('refunded', 'partially_refunded') and payment.stripe_charge_id is not null
      then payment.status::text
    when payment.stripe_charge_id is not null and exists (
      select from private.payment_capture_events
      where payment_id = payment.id and booking_id = booking.id and outcome = 'captured'
    ) then 'captured'
    when payment.status = 'authorisation_cancelled' then 'released'
    when payment.status = 'capture_failed'
      or (booking.status = 'accepted_pending_payment' and payment.status = 'requires_authorisation'
        and payment.recovery_deadline is not null) then 'capture_failed'
    when payment.status in ('authorised', 'capture_pending') and payment.authorisation_expires_at > server_now
      then 'held'
    else 'unverified'
  end;

  select jsonb_build_object(
    'bookingId', booking.id, 'status', 'cancelled', 'ruleApplied', c.rule_applied,
    'refundCents', c.refund_cents, 'barberInconvenienceCents', c.inconvenience_cents,
    'capturedCents', booking.gross_cents, 'platformRetainedCents', 0, 'refundStatus', c.status
  ) into cancellation from private.booking_cancellations c where c.booking_id = booking.id;

  return private.client_booking_summary(
    booking.id, 'booking', booking.booking_type, booking.status, request.scheduled_for,
    coalesce(status_changed_at, booking.created_at), barber_name, service_name, booking.service_price_cents
  ) || jsonb_build_object(
    'requestId', request.id, 'requestedAt', request.created_at,
    'serviceAddress', case when snapshot.address_snapshot->>'line1' is not null then concat_ws(', ',
      nullif(snapshot.address_snapshot->>'unit', ''), snapshot.address_snapshot->>'line1',
      concat_ws(' ', snapshot.address_snapshot->>'suburb', snapshot.address_snapshot->>'state',
        snapshot.address_snapshot->>'postcode')) end,
    'actions', to_jsonb(actions), 'paymentPresentation', payment_presentation,
    'recoveryEndsAt', case when booking.status = 'accepted_pending_payment' then payment.recovery_deadline end,
    'cancellation', cancellation
  );
end
$$;

revoke all on function private.booking_cancellation_terms(public.bookings, public.user_role, timestamptz),
  private.client_booking_segment(public.booking_status, public.booking_type, timestamptz, timestamptz),
  private.client_booking_summary(uuid, text, public.booking_type, public.booking_status, timestamptz, timestamptz,
    text, text, integer),
  public.list_client_bookings(text, jsonb), public.get_client_booking(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.list_client_bookings(text, jsonb), public.get_client_booking(uuid) to authenticated;

commit;
