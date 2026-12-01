-- P4-T05. Durable consent and throttle metadata only. Coordinates and estimates
-- are processed in the Edge request and never written to this table.
begin;

insert into private.platform_config(key, value) values ('eta_refresh_min', '3');

create table private.booking_eta_control (
  booking_id uuid primary key references public.bookings(id) on delete restrict,
  sharing boolean not null,
  next_attempt_at timestamptz not null default '-infinity',
  next_signal_at timestamptz,
  permit uuid,
  permit_until timestamptz,
  active_attempt uuid,
  check ((permit is null) = (permit_until is null))
);
alter table private.booking_eta_control enable row level security;
revoke all on private.booking_eta_control from public, anon, authenticated, service_role;
create index booking_eta_due_idx on private.booking_eta_control(next_signal_at, booking_id)
  where next_signal_at is not null;

create function private.booking_eta_eligible(p_booking_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from public.bookings b
    join public.booking_requests r on r.id = b.request_id and r.status = 'accepted'
      and r.barber_id = b.barber_id and r.client_id = b.client_id
    join public.payments p on p.booking_id = b.id and p.booking_request_id = r.id
    join private.payment_capture_events c on c.payment_id = p.id and c.booking_id = b.id
      and c.outcome = 'captured'
    where b.id = p_booking_id and b.status = 'on_the_way'
      and p.status = 'captured' and p.stripe_charge_id is not null and p.refunded_cents = 0
      and p.gross_cents = b.gross_cents and p.commission_cents = b.commission_cents
      and p.barber_net_cents = b.barber_net_cents
      and not private.barber_travel_has_hold(b.id)
  );
$$;

create function public.booking_eta_step(
  p_booking_id uuid, p_barber_id uuid, p_step text, p_permit uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.bookings;
  control private.booking_eta_control;
  interval_min integer;
  now_at timestamptz;
  destination jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise insufficient_privilege using message = 'forbidden';
  end if;
  if not exists (select from public.profiles where id = p_barber_id and role = 'barber') then
    raise insufficient_privilege using message = 'forbidden';
  end if;

  select * into job from public.bookings where id = p_booking_id and barber_id = p_barber_id for update;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  now_at := clock_timestamp();

  if p_step in ('pause', 'stop') then
    update private.booking_eta_control set permit = null, permit_until = null,
      active_attempt = null, next_signal_at = null, sharing = p_step = 'pause'
      where booking_id = job.id and sharing returning * into control;
    if found then
      perform realtime.send(jsonb_build_object('invalidatedAt', now_at),
        'eta-unavailable', 'client-booking-eta:' || job.id::text, true);
      if p_step = 'stop' then
        insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, reason)
        values (p_barber_id, 'barber', 'booking.eta_consent_revoked', 'bookings', job.id, 'RULE-ETA-09');
      end if;
    end if;
    return jsonb_build_object('sharing', coalesce(control.sharing, false));
  end if;

  if not private.booking_eta_eligible(job.id) then
    if p_step = 'finish' then return 'null'::jsonb; end if;
    raise sqlstate 'PT409' using message = 'invalid_status_transition';
  end if;

  if p_step = 'start' then
    insert into private.booking_eta_control (booking_id, sharing) values (job.id, true)
      on conflict (booking_id) do update set sharing = true where not booking_eta_control.sharing;
    if found then
      insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, reason)
      values (p_barber_id, 'barber', 'booking.eta_consent_granted', 'bookings', job.id, 'RULE-ETA-09');
    end if;
  end if;

  select * into control from private.booking_eta_control where booking_id = job.id for update;
  if p_step = 'finish' then
    if control.sharing and p_permit is not null and control.active_attempt = p_permit then
      update private.booking_eta_control set active_attempt = null where booking_id = job.id;
      return to_jsonb(now_at);
    end if;
    return 'null'::jsonb;
  end if;
  if not coalesce(control.sharing, false) then return '{"sharing":false}'::jsonb; end if;

  select (value #>> '{}')::integer into strict interval_min
    from private.platform_config where key = 'eta_refresh_min';

  if p_step in ('start', 'prepare') then
    if now_at < control.next_attempt_at or now_at < control.permit_until then
      update private.booking_eta_control set next_signal_at =
        greatest(control.next_attempt_at, control.permit_until) where booking_id = job.id;
      return '{"sharing":true}'::jsonb;
    end if;
    update private.booking_eta_control set permit = gen_random_uuid(),
      permit_until = now_at + make_interval(mins => interval_min),
      next_signal_at = now_at + make_interval(mins => interval_min), active_attempt = null
      where booking_id = job.id returning permit into p_permit;
    return jsonb_build_object('sharing', true, 'samplePermit', p_permit);
  end if;

  if p_step <> 'sample' or p_permit is null or control.permit is distinct from p_permit
    or now_at >= control.permit_until or now_at < control.next_attempt_at then
    return '{"sharing":true}'::jsonb;
  end if;

  update private.booking_eta_control set active_attempt = p_permit, permit = null, permit_until = null,
    next_attempt_at = now_at + make_interval(mins => interval_min),
    next_signal_at = now_at + make_interval(mins => interval_min) where booking_id = job.id;
  select jsonb_build_object('lat', extensions.st_y(s.address_location::extensions.geometry),
    'lng', extensions.st_x(s.address_location::extensions.geometry)) into destination
    from private.booking_request_snapshots s where s.request_id = job.request_id and s.address_location is not null;
  return jsonb_build_object('sharing', true, 'destination', destination,
    'expiresAt', now_at + make_interval(mins => interval_min));
end
$$;

-- This channel receives duration data only through the non-replayable Realtime REST API.
create policy client_booking_eta_read on realtime.messages for select to authenticated
using (
  extension = 'broadcast' and (select private.current_user_role()) = 'client'
  and exists (select from public.bookings b where b.client_id = (select auth.uid())
    and b.status = 'on_the_way' and 'client-booking-eta:' || b.id::text = (select realtime.topic()))
);

create function private.clear_ineligible_booking_eta() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  case tg_table_name
    when 'bookings' then target := new.id;
    when 'booking_requests' then select id into target from public.bookings where request_id = new.id;
    when 'payments' then target := new.booking_id;
    when 'disputes' then target := new.booking_id;
    when 'stripe_payment_reviews' then select booking_id into target from public.payments where id = new.payment_id;
  end case;
  if target is not null and not private.booking_eta_eligible(target) then
    update private.booking_eta_control set sharing = false, permit = null,
      permit_until = null, active_attempt = null, next_signal_at = null
      where booking_id = target and sharing;
    if found then
      perform realtime.send(jsonb_build_object('invalidatedAt', clock_timestamp()),
        'eta-unavailable', 'client-booking-eta:' || target::text, true);
    end if;
  end if;
  return new;
end
$$;

create trigger clear_eta_on_booking_status after update of status on public.bookings
  for each row when (old.status is distinct from new.status)
  execute function private.clear_ineligible_booking_eta();
create trigger clear_eta_on_request_status after update of status on public.booking_requests
  for each row when (old.status = 'accepted' and old.status is distinct from new.status)
  execute function private.clear_ineligible_booking_eta();
create trigger clear_eta_on_dispute after insert or update of status on public.disputes
  for each row when (new.status in ('open', 'under_review'))
  execute function private.clear_ineligible_booking_eta();
create trigger clear_eta_on_payment_review after insert on private.stripe_payment_reviews
  for each row execute function private.clear_ineligible_booking_eta();
create trigger clear_eta_on_payment_change after update of status, refunded_cents, stripe_charge_id on public.payments
  for each row when (old.status is distinct from new.status
    or old.refunded_cents is distinct from new.refunded_cents
    or old.stripe_charge_id is distinct from new.stripe_charge_id)
  execute function private.clear_ineligible_booking_eta();

create function private.signal_booking_eta_due() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  signals integer := 0;
  batch_size integer := (private.available_now_worker_config()->>'batchSize')::integer;
begin
  for target in
    with due as (
      select booking_id from private.booking_eta_control where next_signal_at <= statement_timestamp()
      order by next_signal_at, booking_id limit batch_size for update skip locked
    )
    update private.booking_eta_control e set next_signal_at = null, permit = null, permit_until = null
    from due where e.booking_id = due.booking_id returning e.booking_id
  loop
    if private.booking_eta_eligible(target) then
      perform realtime.send('{}'::jsonb, 'eta-due', 'barber-booking:' || target::text, true);
      signals := signals + 1;
    end if;
  end loop;
  return signals;
end
$$;

revoke all on function private.booking_eta_eligible(uuid), private.clear_ineligible_booking_eta(),
  private.signal_booking_eta_due(), public.booking_eta_step(uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.booking_eta_step(uuid, uuid, text, uuid) to service_role;
commit;
