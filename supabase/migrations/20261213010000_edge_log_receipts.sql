-- P6-T05. Only an authorized Edge transport receives operational receipts.
-- Status writes and their existing audit and history rows are unchanged.
begin;

insert into private.platform_config(key, value)
values ('edge_log_receipt_key', to_jsonb(encode(extensions.gen_random_bytes(32), 'hex')));

create function public.read_edge_log_receipt_key() returns text
language sql stable security definer set search_path = '' as $$
  select value #>> '{}' from private.platform_config
  where key = 'edge_log_receipt_key' and auth.role() = 'service_role';
$$;
revoke all on function public.read_edge_log_receipt_key() from public, anon, authenticated, service_role;
grant execute on function public.read_edge_log_receipt_key() to service_role;

create function private.collect_edge_transition() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  accumulator jsonb := nullif(current_setting('quicktrimr.edge_log_receipt', true), '')::jsonb;
  headers jsonb;
  trace_id text;
  role_name text;
  actor uuid;
  key_text text;
  before_status text;
  after_status text := new.status::text;
  entity text;
  transition_key text;
  booking_id uuid;
  request_id uuid;
  payment_id uuid;
  next_ref jsonb;
  ref_name text;
  response_headers jsonb;
  details jsonb;
begin
  if accumulator = 'false'::jsonb then return null; end if;

  if accumulator is null then
    headers := nullif(current_setting('request.headers', true), '')::jsonb;
    trace_id := headers->>'x-quicktrimr-correlation-id';
    role_name := auth.role();
    if trace_id is null or trace_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or role_name is null or role_name not in ('service_role', 'authenticated') then
      perform set_config('quicktrimr.edge_log_receipt', 'false', true);
      return null;
    end if;
    if role_name = 'authenticated' then
      -- An ordinary client can set the trace header. Only the Edge runtime can
      -- sign it with the receipt key fetched using its verified service role.
      select value #>> '{}' into strict key_text
        from private.platform_config where key = 'edge_log_receipt_key';
      if headers->>'x-quicktrimr-log-proof' is distinct from encode(
        extensions.hmac(trace_id, key_text, 'sha256'), 'hex'
      ) then
        perform set_config('quicktrimr.edge_log_receipt', 'false', true);
        return null;
      end if;
      actor := auth.uid();
      select p.role::text into role_name from public.profiles p where p.id = actor;
    end if;
    accumulator := jsonb_build_object(
      'userId', actor, 'role', role_name, 'transitions', '{}'::jsonb,
      'references', '{}'::jsonb
    );
  end if;

  if tg_op = 'UPDATE' then before_status := old.status::text; end if;
  case tg_table_name
    when 'payments' then
      entity := 'payment';
      payment_id := new.id;
      booking_id := new.booking_id;
      request_id := new.booking_request_id;
    when 'bookings' then
      entity := 'booking';
      booking_id := new.id;
      request_id := new.request_id;
    when 'booking_requests' then
      entity := 'request';
      request_id := new.id;
  end case;

  transition_key := concat_ws(':', entity, before_status, after_status);
  accumulator := jsonb_set(accumulator, array['transitions', transition_key], jsonb_build_object(
    'entity', entity, 'before', before_status, 'after', after_status,
    'count', coalesce((accumulator#>>array['transitions', transition_key, 'count'])::bigint, 0) + 1
  ));
  for ref_name, next_ref in
    select key, value from jsonb_each(jsonb_strip_nulls(jsonb_build_object(
      'bookingId', booking_id, 'requestId', request_id, 'paymentId', payment_id
    )))
  loop
    -- Keep a reference only while it uniquely describes this transaction.
    if (accumulator->'references')->ref_name is not null
      and (accumulator->'references')->ref_name <> next_ref then
      next_ref := 'null'::jsonb;
    end if;
    accumulator := jsonb_set(accumulator, array['references', ref_name], next_ref);
  end loop;
  perform set_config('quicktrimr.edge_log_receipt', accumulator::text, true);

  -- PostgREST returns the receipt only on successful RPC commit. Each change
  -- updates an aggregate keyed by the finite status enums; it emits no log.
  select coalesce(jsonb_agg(header), '[]'::jsonb) into response_headers
    from jsonb_array_elements(coalesce(nullif(current_setting('response.headers', true), '')::jsonb,'[]'::jsonb)) header
    where not header ? 'x-quicktrimr-log-receipt';
  details := (accumulator - 'references' - 'transitions') || (accumulator->'references')
    || jsonb_build_object('transitions', (
      select jsonb_agg(value) from jsonb_each(accumulator->'transitions')
    ));
  -- Keep this diagnostic header well below proxy header limits. Large batches
  -- still commit and retain their full authoritative audit and history records.
  if octet_length(details::text) > 4096 then
    details := details || '{"transitions":[],"overflow":true}'::jsonb;
  end if;
  perform set_config('response.headers', (response_headers || jsonb_build_array(jsonb_build_object(
    'x-quicktrimr-log-receipt', details::text
  )))::text, true);
  return null;
exception when others then
  -- Operational logging cannot change a financial or booking outcome.
  return null;
end $$;
revoke all on function private.collect_edge_transition() from public, anon, authenticated, service_role;

create trigger edge_log_payment_created after insert on public.payments
  for each row execute function private.collect_edge_transition();
create trigger edge_log_payment_status after update of status on public.payments
  for each row when (old.status is distinct from new.status) execute function private.collect_edge_transition();
create trigger edge_log_booking_created after insert on public.bookings
  for each row execute function private.collect_edge_transition();
create trigger edge_log_booking_status after update of status on public.bookings
  for each row when (old.status is distinct from new.status) execute function private.collect_edge_transition();
create trigger edge_log_booking_request_created after insert on public.booking_requests
  for each row execute function private.collect_edge_transition();
create trigger edge_log_booking_request_status after update of status on public.booking_requests
  for each row when (old.status is distinct from new.status) execute function private.collect_edge_transition();

commit;
