-- P5-T05 / TRIMR-93. A verified admin may recover a due completion.
begin;

-- Return the exact audit receipt from the shared write. Keep the worker,
-- customer and dispute entry points compatible with earlier migrations.
create function private.record_completion_outcome_with_audit(
  p_booking public.bookings, p_outcome public.booking_status, p_actor_id uuid,
  p_actor_role public.user_role, p_reason text, p_recorded_at timestamptz
) returns uuid language plpgsql set search_path = '' as $$
declare
  history_id uuid;
  audit_id uuid;
begin
  update public.bookings set status = p_outcome where id = p_booking.id;
  insert into public.booking_status_history
    (booking_id, from_status, to_status, actor_id, actor_role, reason, created_at, updated_at)
    values (p_booking.id, p_booking.status, p_outcome, p_actor_id, p_actor_role,
      p_reason, p_recorded_at, p_recorded_at)
    returning id into history_id;
  insert into public.audit_logs
    (actor_id, actor_role, action, entity_type, entity_id, previous_value, new_value, reason, created_at, updated_at)
    values (p_actor_id, p_actor_role, 'booking.' || p_outcome::text, 'bookings', p_booking.id,
      jsonb_build_object('status', p_booking.status), jsonb_build_object('status', p_outcome),
      p_reason, p_recorded_at, p_recorded_at)
    returning id into audit_id;
  insert into private.booking_completion_outcome_events
    (status_history_id, booking_id, barber_id, status, created_at)
    values (history_id, p_booking.id, p_booking.barber_id, p_outcome, p_recorded_at);
  return audit_id;
end
$$;

create or replace function private.record_completion_outcome(
  p_booking public.bookings, p_outcome public.booking_status, p_actor_id uuid,
  p_actor_role public.user_role, p_reason text, p_recorded_at timestamptz
) returns void language plpgsql set search_path = '' as $$
begin
  perform private.record_completion_outcome_with_audit(
    p_booking, p_outcome, p_actor_id, p_actor_role, p_reason, p_recorded_at
  );
end
$$;

create function private.finish_paid_booking_with_actor(
  p_booking public.bookings, p_actor_id uuid, p_actor_role public.user_role,
  p_reason text, p_recorded_at timestamptz
) returns uuid language plpgsql set search_path = '' as $$
declare
  earning_id uuid;
  audit_id uuid;
begin
  -- The caller owns the booking lock. The release helper locks capture and earning.
  select e.id into earning_id from public.barber_earnings e
    where e.booking_id = p_booking.id and e.status = 'pending' and e.available_at is null;
  if earning_id is null or private.has_stripe_payment_review_hold(p_booking.id) then
    raise sqlstate 'PT409' using message = 'invalid_status_transition';
  end if;
  audit_id := private.record_completion_outcome_with_audit(
    p_booking, 'completed', p_actor_id, p_actor_role, p_reason, p_recorded_at
  );
  p_booking.status := 'completed';
  if (private.release_barber_earning_locked(p_booking, earning_id)->>'applied') is distinct from 'true' then
    raise sqlstate 'PT409' using message = 'invalid_status_transition';
  end if;
  return audit_id;
end
$$;

create or replace function private.finish_paid_booking(
  p_booking public.bookings, p_client_id uuid, p_reason text, p_recorded_at timestamptz
) returns void language plpgsql set search_path = '' as $$
begin
  perform private.finish_paid_booking_with_actor(
    p_booking, p_client_id, case when p_client_id is not null then 'client'::public.user_role end,
    p_reason, p_recorded_at
  );
end
$$;

-- RULE-COMPLETE-04/06. The publication proof is tied to this exact deadline.
-- Mutating callers evaluate this after taking the existing completion lock.
create function private.booking_completion_is_due(p_booking public.bookings, p_server_now timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select case
    when p_booking.client_respond_by is null
      or private.booking_response_window_open(p_booking.client_respond_by, p_server_now) then false
    when p_booking.status = 'completed_by_barber' then true
    when p_booking.status = 'completion_prompt_sent' then exists (
      select from private.booking_final_prompt_events event
      join public.booking_status_history h on h.id = event.status_history_id
        and h.booking_id = event.booking_id and h.to_status = 'completion_prompt_sent'
        and h.actor_id is null and h.actor_role is null and h.reason = 'RULE-COMPLETE-04'
        and h.created_at = event.published_at
      where event.booking_id = p_booking.id and event.client_id = p_booking.client_id
        and event.client_respond_by = p_booking.client_respond_by
    )
    else false
  end
$$;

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
    or not private.booking_completion_is_due(booking, recorded_at)
  then return false; end if;

  perform private.finish_paid_booking(booking, null,
    case p_expected_status when 'completed_by_barber' then 'RULE-COMPLETE-02'
      else 'RULE-COMPLETE-04' end, recorded_at);
  return true;
end
$$;

-- The page can offer the action after the deadline and publication checks.
-- Financial eligibility is evaluated by the owning release operation at write time.
create or replace function private.admin_booking_record(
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
  completion_due boolean;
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
    'lateCancelWindowHours', s.late_cancel_window_hours),
    r.status = 'accepted' and private.booking_completion_is_due(b, statement_timestamp())
    into request, completion_due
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
    'cancellation', cancellation, 'completionOverrideDue', completion_due, 'section', p_section) || page;
end
$$;

create function public.admin_override_booking_status(
  p_booking_id uuid, p_to_status text, p_reason text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  booking public.bookings;
  recorded_at timestamptz;
  audit_id uuid;
begin
  perform private.require_active_dashboard_admin();

  p_reason := regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if nullif(p_reason, '') is null then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'reason';
  end if;
  if p_to_status is distinct from 'completed' then
    raise sqlstate 'PT409' using message = 'transition_not_allowed';
  end if;

  booking := private.lock_booking_for_completion(p_booking_id, null);
  if booking.id is null then
    if exists (select from public.bookings where id = p_booking_id) then
      raise sqlstate 'PT409' using message = 'transition_not_allowed';
    end if;
    raise sqlstate 'PT404' using message = 'not_found';
  end if;
  recorded_at := clock_timestamp();
  if not private.booking_completion_is_due(booking, recorded_at) then
    raise sqlstate 'PT409' using message = 'transition_not_allowed';
  end if;

  audit_id := private.finish_paid_booking_with_actor(booking, auth.uid(), 'admin', p_reason, recorded_at);
  return jsonb_build_object('bookingId', booking.id, 'status', 'completed',
    'earningStatus', 'available', 'auditLogId', audit_id);
end
$$;

revoke all on function
  private.record_completion_outcome_with_audit(
    public.bookings, public.booking_status, uuid, public.user_role, text, timestamptz),
  private.finish_paid_booking_with_actor(public.bookings, uuid, public.user_role, text, timestamptz),
  private.booking_completion_is_due(public.bookings, timestamptz),
  public.admin_override_booking_status(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_override_booking_status(uuid, text, text) to authenticated;

commit;
