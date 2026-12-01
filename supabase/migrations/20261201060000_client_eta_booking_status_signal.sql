-- P4-T06. Wake a viewing client at the edges of on-the-way eligibility.
-- The ordinary client booking RPC remains the source of status and authorization.
begin;

create policy client_booking_status_signal_read on realtime.messages
for select to authenticated
using (
  extension = 'broadcast'
  and (select private.current_user_role()) = 'client'
  and exists (
    select from public.bookings b where b.client_id = (select auth.uid())
      and 'client-booking-status:' || b.id::text = (select realtime.topic())
  )
);

create function private.signal_client_eta_booking_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'booking-changed',
    'client-booking-status:' || new.id::text, true);
  return new;
end
$$;

create trigger signal_client_eta_booking_status after update of status on public.bookings
  for each row when (old.status is distinct from new.status
    and (old.status = 'on_the_way' or new.status = 'on_the_way'))
  execute function private.signal_client_eta_booking_status();

revoke all on function private.signal_client_eta_booking_status()
  from public, anon, authenticated, service_role;
commit;
