-- P6-T02. Persist one logical notification in the same transaction as its source.
begin;

insert into private.platform_config (key, value) values ('booking_push_worker_operations',
  '{"sweepSeconds":10,"batchSize":100,"scheduledConcurrency":1,"maxSendAgeHours":24,"retryDelaySeconds":[30,120,300],"receiptPollMinutes":15,"receiptRetentionHours":24,"healthCheckSeconds":60,"staleHeartbeatSeconds":120,"overdueSeconds":60,"runRetentionDays":30}'::jsonb);

create type private.booking_push_kind as enum (
  'request_received', 'request_accepted', 'request_declined', 'request_expired',
  'request_cancelled', 'capture_confirmed', 'capture_failed', 'on_the_way',
  'completion_prompt', 'final_warning', 'service_completed', 'dispute_opened',
  'dispute_resolved', 'review_prompt', 'balance_changed', 'payout_updated',
  'payout_attention', 'reliability_updated'
);

create table private.booking_push_intents (
  id uuid primary key default gen_random_uuid(),
  kind private.booking_push_kind not null,
  source_id uuid not null,
  subject_id uuid not null,
  recipient_id uuid not null references public.profiles(id) on delete restrict,
  occurred_at timestamptz not null,
  expires_at timestamptz not null,
  scheduled_at timestamptz,
  unique (kind, source_id, recipient_id)
);
create index booking_push_intents_pending_idx
  on private.booking_push_intents (occurred_at, id) where scheduled_at is null;
alter table private.booking_push_intents enable row level security;
revoke all on private.booking_push_intents from public, anon, authenticated, service_role;

create function private.enqueue_booking_push(
  kind private.booking_push_kind, source_id uuid, subject_id uuid, recipient_id uuid,
  occurred_at timestamptz, deadline timestamptz default null
) returns void language sql set search_path = '' as $$
  insert into private.booking_push_intents(kind, source_id, subject_id, recipient_id, occurred_at, expires_at)
  select kind, source_id, subject_id, recipient_id, occurred_at, least(deadline,
    occurred_at + make_interval(hours => (value->>'maxSendAgeHours')::integer))
  from private.platform_config where key = 'booking_push_worker_operations'
  on conflict on constraint booking_push_intents_kind_source_id_recipient_id_key do nothing;
$$;

-- Only verified, bookable requests appear in the barber's inbox.
create function private.enqueue_authorised_request_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target public.booking_requests;
begin
  select * into target from public.booking_requests
    where id = new.booking_request_id and status = 'pending';
  if found then
    perform private.enqueue_booking_push('request_received', target.id, target.id, target.barber_id,
      clock_timestamp(), least(target.expires_at, new.authorisation_expires_at));
  end if;
  return null;
end $$;
create trigger booking_push_request_received after insert or update of status on public.payments
  for each row when (new.status = 'authorised' and new.request_authorised_at is not null)
  execute function private.enqueue_authorised_request_push();

create function private.enqueue_request_outcome_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare kind private.booking_push_kind;
begin
  kind := case new.status
    when 'accepted' then 'request_accepted'::private.booking_push_kind
    when 'declined' then 'request_declined'
    when 'expired' then 'request_expired'
    when 'cancelled' then 'request_cancelled' end;
  if kind is not null then
    perform private.enqueue_booking_push(kind, new.id, new.id, new.client_id, clock_timestamp());
    if old.status = 'accepted' and new.status = 'cancelled' then
      perform private.enqueue_booking_push(kind, new.id, new.id, new.barber_id, clock_timestamp());
    end if;
  end if;
  return null;
end $$;
create trigger booking_push_request_outcome after update of status on public.booking_requests
  for each row when (old.status is distinct from new.status)
  execute function private.enqueue_request_outcome_push();

-- Use each source table's durable event identity. No names, money, location,
-- free text or provider payloads enter the notification outbox.
create function private.enqueue_booking_source_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare booking public.bookings; kind private.booking_push_kind; deadline timestamptz;
begin
  case tg_table_name
    when 'payment_capture_events' then
      select * into strict booking from public.bookings where id = new.booking_id;
      if new.outcome = 'captured' then
        kind := 'capture_confirmed';
      else
        kind := 'capture_failed';
        select recovery_deadline into deadline from public.payments where id = new.payment_id;
      end if;
      perform private.enqueue_booking_push(kind, new.payment_id, booking.id, booking.client_id, new.created_at, deadline);
      perform private.enqueue_booking_push(kind, new.payment_id, booking.id, booking.barber_id, new.created_at, deadline);
    when 'booking_on_the_way_events' then
      perform private.enqueue_booking_push('on_the_way', new.booking_id, new.booking_id, new.client_id, new.created_at);
    when 'booking_barber_completed_events' then
      select client_respond_by into deadline from public.bookings where id = new.booking_id;
      perform private.enqueue_booking_push('completion_prompt', new.booking_id, new.booking_id, new.client_id, new.created_at, deadline);
    when 'booking_final_prompt_events' then
      perform private.enqueue_booking_push('final_warning', new.booking_id, new.booking_id, new.client_id, new.published_at, new.client_respond_by);
    when 'booking_completion_outcome_events' then
      if new.status = 'completed' then
        select * into strict booking from public.bookings where id = new.booking_id;
        perform private.enqueue_booking_push('service_completed', new.status_history_id, new.booking_id, new.barber_id, new.created_at);
        perform private.enqueue_booking_push('review_prompt', new.status_history_id, new.booking_id, booking.client_id, new.created_at);
      else
        perform private.enqueue_booking_push('dispute_opened', new.status_history_id, new.booking_id, new.barber_id, new.created_at);
      end if;
    when 'dispute_admin_notice_events' then
      select b.* into strict booking from public.disputes d join public.bookings b on b.id = d.booking_id
        where d.id = new.dispute_id;
      perform private.enqueue_booking_push('dispute_opened', new.dispute_id, booking.id, booking.client_id, new.created_at);
    when 'disputes' then
      select * into strict booking from public.bookings where id = new.booking_id;
      perform private.enqueue_booking_push('dispute_resolved', new.id, booking.id, booking.client_id, new.resolved_at);
      perform private.enqueue_booking_push('dispute_resolved', new.id, booking.id, booking.barber_id, new.resolved_at);
      if new.status in ('resolved_barber_paid', 'resolved_partial_refund') then
        perform private.enqueue_booking_push('review_prompt', new.id, booking.id, booking.client_id, new.resolved_at);
      end if;
    when 'booking_status_history' then
      select * into strict booking from public.bookings where id = new.booking_id;
      -- A later request closure can occur for the same unpaid booking.
      perform private.enqueue_booking_push('request_cancelled', booking.request_id, booking.request_id, booking.client_id, new.created_at);
      perform private.enqueue_booking_push('request_cancelled', booking.request_id, booking.request_id, booking.barber_id, new.created_at);
    when 'barber_earnings' then
      perform private.enqueue_booking_push('balance_changed', new.id, new.booking_id, new.barber_id, new.available_at);
    when 'payout_notice_events' then
      kind := case when new.notify_admin then 'payout_attention'::private.booking_push_kind
        else 'payout_updated' end;
      perform private.enqueue_booking_push(kind, new.id, coalesce(new.item_id, new.barber_id), new.barber_id, new.occurred_at);
    when 'barber_reliability_notices' then
      perform private.enqueue_booking_push('reliability_updated', new.event_id, new.barber_id, new.barber_id, new.occurred_at);
  end case;
  return null;
end $$;

create trigger booking_push_capture after insert on private.payment_capture_events
  for each row execute function private.enqueue_booking_source_push();
create trigger booking_push_travel after insert on private.booking_on_the_way_events
  for each row execute function private.enqueue_booking_source_push();
create trigger booking_push_completion_prompt after insert on private.booking_barber_completed_events
  for each row execute function private.enqueue_booking_source_push();
create trigger booking_push_final_warning after insert on private.booking_final_prompt_events
  for each row execute function private.enqueue_booking_source_push();
create trigger booking_push_completion_outcome after insert on private.booking_completion_outcome_events
  for each row execute function private.enqueue_booking_source_push();
create trigger booking_push_dispute_opened after insert on private.dispute_admin_notice_events
  for each row execute function private.enqueue_booking_source_push();
create trigger booking_push_dispute_resolved after update of resolved_at on public.disputes
  for each row when (new.resolved_at is not null and old.resolved_at is distinct from new.resolved_at)
  execute function private.enqueue_booking_source_push();
create trigger booking_push_cancellation after insert on public.booking_status_history
  for each row when (new.to_status = 'cancelled')
  execute function private.enqueue_booking_source_push();
create trigger booking_push_balance after update of status on public.barber_earnings
  for each row when (new.status = 'available' and old.status is distinct from new.status and new.available_at is not null)
  execute function private.enqueue_booking_source_push();
create trigger booking_push_payout after insert on private.payout_notice_events
  for each row execute function private.enqueue_booking_source_push();
create trigger booking_push_reliability after insert on private.barber_reliability_notices
  for each row execute function private.enqueue_booking_source_push();

revoke all on function private.enqueue_booking_push(private.booking_push_kind, uuid, uuid, uuid, timestamptz, timestamptz),
  private.enqueue_authorised_request_push(), private.enqueue_request_outcome_push(), private.enqueue_booking_source_push()
  from public, anon, authenticated, service_role;

commit;
