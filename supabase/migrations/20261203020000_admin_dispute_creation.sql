-- P4-T12 / TRIMR-84. Extend the existing dispute transaction and admin guard.
begin;

create table private.dispute_admin_notice_events (
  dispute_id uuid primary key references public.disputes(id) on delete restrict,
  created_at timestamptz not null
);
alter table private.dispute_admin_notice_events enable row level security;
revoke all on private.dispute_admin_notice_events from public, anon, authenticated, service_role;
create trigger reject_append_only_mutation before update or delete on private.dispute_admin_notice_events
  for each row execute function private.reject_append_only_mutation();
create trigger reject_append_only_truncate before truncate on private.dispute_admin_notice_events
  for each statement execute function private.reject_append_only_mutation();

-- P4-T09 was the only writer of these paired submission fields. Preserve the
-- original opening time for its existing disputes. Foundation rows without
-- a recorded submission are outside this notice stream.
insert into private.dispute_admin_notice_events (dispute_id, created_at)
select id, created_at from public.disputes
where reason_category is not null and description is not null;

create index disputes_active_newest_idx on public.disputes (created_at desc, id desc)
  where status in ('open', 'under_review') and reason_category is not null;

create function private.require_dispute_admin()
returns void language plpgsql set search_path = '' as $$
begin
  if auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or (public.admin_dashboard_session('check')->>'status') is distinct from 'active'
  then
    raise insufficient_privilege using message = 'forbidden';
  end if;
end
$$;

create function public.get_latest_dispute_notice()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare notice jsonb;
begin
  perform private.require_dispute_admin();
  select jsonb_build_object('disputeId', d.id, 'status', d.status)
    into notice
    from public.disputes d join private.dispute_admin_notice_events n on n.dispute_id = d.id
    where d.status in ('open', 'under_review') and d.reason_category is not null
    order by d.created_at desc, d.id desc limit 1;
  return jsonb_build_object('notice', notice);
end
$$;

-- Reuse the prior earning lock, state/history and barber notice for both callers.
create or replace function private.record_booking_dispute(
  p_booking public.bookings, p_actor_id uuid, p_actor_role public.user_role,
  p_reason_category text, p_description text, p_recorded_at timestamptz
) returns uuid language plpgsql set search_path = '' as $$
declare
  dispute_id uuid;
begin
  perform from public.barber_earnings e
    where e.booking_id = p_booking.id and e.barber_id = p_booking.barber_id
      and e.status = 'pending' and e.available_at is null
    for update;
  if not found then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;

  insert into public.disputes (booking_id, status, reason_category, description, created_at, updated_at)
    values (p_booking.id, 'open', p_reason_category, p_description, p_recorded_at, p_recorded_at)
    returning id into dispute_id;
  perform private.record_completion_outcome(
    p_booking, 'disputed', p_actor_id, p_actor_role, 'RULE-DISPUTE-02', p_recorded_at
  );
  insert into public.audit_logs
    (actor_id, actor_role, action, entity_type, entity_id, new_value, reason, created_at, updated_at)
    values (p_actor_id, p_actor_role, 'dispute.opened', 'disputes', dispute_id,
      jsonb_build_object('bookingId', p_booking.id, 'status', 'open'),
      'RULE-DISPUTE-06', p_recorded_at, p_recorded_at);
  insert into private.dispute_admin_notice_events (dispute_id, created_at)
    values (dispute_id, p_recorded_at);
  return dispute_id;
end
$$;

create or replace function public.open_booking_dispute(
  p_booking_id uuid, p_reason_category text, p_description text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  caller_role public.user_role := private.current_user_role();
  booking public.bookings;
  capture public.payments;
  recorded_at timestamptz;
  dispute_id uuid;
begin
  if caller_role = 'admin' then
    perform private.require_dispute_admin();
  else
    caller := private.require_booking_request_client();
    caller_role := 'client';
  end if;

  p_reason_category := regexp_replace(p_reason_category, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  p_description := regexp_replace(p_description, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if nullif(p_reason_category, '') is null or nullif(p_description, '') is null then
    raise sqlstate 'PT422' using message = 'invalid_dispute_details';
  end if;

  -- Both roles serialize against completion and cancellation on the same
  -- accepted request and booking. Only the verified admin may omit ownership.
  booking := private.lock_booking_for_completion(
    p_booking_id, case when caller_role = 'client' then caller end
  );
  if booking.id is null then
    if caller_role = 'admin' then
      raise sqlstate 'PT409' using message = 'invalid_status_transition';
    end if;
    raise insufficient_privilege using message = 'forbidden';
  end if;
  if exists (
    select from public.disputes where booking_id = booking.id and status in ('open', 'under_review')
  ) then raise sqlstate 'PT409' using message = 'dispute_already_open'; end if;

  if caller_role = 'admin' then
    if booking.status not in ('paid_confirmed', 'on_the_way', 'arrived', 'completed_by_barber', 'completion_prompt_sent') then
      raise sqlstate 'PT409' using message = 'invalid_status_transition';
    end if;
    capture := private.earning_capture(booking);
    if capture.status <> 'captured' or capture.refunded_cents <> 0 then
      raise sqlstate 'PT409' using message = 'invalid_status_transition';
    end if;
  end if;

  recorded_at := clock_timestamp();
  if caller_role = 'client'
    and (booking.status not in ('completed_by_barber', 'completion_prompt_sent')
      or not private.booking_response_window_open(booking.client_respond_by, recorded_at))
  then raise sqlstate 'PT409' using message = 'dispute_window_closed'; end if;

  dispute_id := private.record_booking_dispute(
    booking, caller, caller_role, p_reason_category, p_description, recorded_at
  );
  return jsonb_build_object('disputeId', dispute_id, 'status', 'open',
    'bookingStatus', 'disputed', 'earningStatus', 'pending');
end
$$;

revoke all on function private.require_dispute_admin(), public.get_latest_dispute_notice(),
  public.open_booking_dispute(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_latest_dispute_notice(), public.open_booking_dispute(uuid, text, text)
  to authenticated;

commit;
