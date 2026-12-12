-- P6-T04. One best-effort transport for both apps, gated to explicit synthetic IDs.
begin;

create type private.product_analytics_event as enum (
  'signup_completed', 'onboarding_completed', 'search_performed', 'barber_viewed',
  'request_submitted', 'request_accepted', 'request_declined', 'request_expired',
  'payment_captured', 'booking_on_the_way', 'booking_completed',
  'booking_disputed', 'review_submitted'
);

-- Internal deduplication for once-per-source milestones. Interaction events
-- repeat by design and do not need a retained marker.
create table private.product_analytics_milestones (
  event private.product_analytics_event not null,
  source_id uuid not null,
  primary key (event, source_id)
);
alter table private.product_analytics_milestones enable row level security;
revoke all on private.product_analytics_milestones from public, anon, authenticated, service_role;

create function private.capture_product_analytics(
  event_name private.product_analytics_event,
  account_id uuid,
  milestone_id uuid default null,
  booking_kind public.booking_type default null,
  category_id uuid default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  settings jsonb;
  properties jsonb;
  outcome text;
begin
  if account_id is null
    or pg_catalog.to_regclass('vault.decrypted_secrets') is null
    or pg_catalog.to_regclass('net.http_request_queue') is null then
    return;
  end if;

  select s.decrypted_secret::jsonb into settings
  from vault.decrypted_secrets s where s.name = 'quicktrimr_product_analytics_development';

  if settings->>'environment' is distinct from 'development'
    or not coalesce(settings->>'host' in ('https://us.i.posthog.com', 'https://eu.i.posthog.com'), false)
    or not coalesce(settings->>'projectKey' ~ '^phc_[A-Za-z0-9]+$', false)
    or jsonb_typeof(settings->'syntheticAccountIds') is distinct from 'array'
    or not coalesce(settings->'syntheticAccountIds' ? account_id::text, false) then
    return;
  end if;

  if milestone_id is not null then
    insert into private.product_analytics_milestones(event, source_id)
    values (event_name, milestone_id)
    on conflict do nothing;
    if not found then return; end if;
  end if;

  outcome := case event_name
    when 'request_submitted' then 'submitted'
    when 'request_accepted' then 'accepted'
    when 'request_declined' then 'declined'
    when 'request_expired' then 'expired'
    when 'payment_captured' then 'captured'
    when 'booking_on_the_way' then 'on_the_way'
    when 'booking_completed' then 'completed'
    when 'booking_disputed' then 'disputed'
    when 'review_submitted' then 'submitted'
    else null
  end;

  -- Rebuild the object from typed dimensions. Never merge upstream JSON.
  properties := jsonb_strip_nulls(jsonb_build_object(
    'booking_type', booking_kind,
    'service_category', case when exists (
      select 1 from public.service_categories c where c.id = category_id
    ) then category_id end,
    'outcome', outcome,
    '$process_person_profile', false,
    '$geoip_disable', true
  ));

  -- pg_net starts the HTTP call after commit. Its response cannot affect any
  -- booking transaction. A queueing error also rolls back this event's marker.
  perform net.http_post(
    url := (settings->>'host') || '/i/v0/e/',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := jsonb_build_object(
      'api_key', settings->>'projectKey',
      'event', event_name,
      'distinct_id', account_id,
      'timestamp', clock_timestamp(),
      'properties', properties
    )
  );
exception when others then
  raise warning 'product_analytics_enqueue_failed';
end $$;

create function private.capture_profile_analytics() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.capture_product_analytics('signup_completed', new.id, new.id);
  end if;
  if new.onboarding_completed_at is not null
    and (tg_op = 'INSERT' or old.onboarding_completed_at is null) then
    perform private.capture_product_analytics('onboarding_completed', new.id, new.id);
  end if;
  return null;
end $$;

create trigger product_analytics_signup after insert on public.profiles
  for each row when (new.role in ('client', 'barber'))
  execute function private.capture_profile_analytics();
create trigger product_analytics_onboarding after update of onboarding_completed_at on public.profiles
  for each row when (new.role in ('client', 'barber') and old.onboarding_completed_at is null and new.onboarding_completed_at is not null)
  execute function private.capture_profile_analytics();

create function private.capture_request_analytics() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  request_row public.booking_requests;
  event_name private.product_analytics_event;
begin
  if tg_table_name = 'payments' then
    select * into request_row from public.booking_requests r
    where r.id = new.booking_request_id and r.status = 'pending';
    event_name := 'request_submitted';
  else
    request_row := new;
    event_name := case new.status
      when 'accepted' then 'request_accepted'::private.product_analytics_event
      when 'declined' then 'request_declined'
      when 'expired' then 'request_expired'
    end;
  end if;
  if event_name is not null then
    perform private.capture_product_analytics(event_name, request_row.client_id, request_row.id,
      request_row.booking_type, request_row.service_category_id);
  end if;
  return null;
end $$;

create trigger product_analytics_request_submitted after insert or update of status on public.payments
  for each row when (new.status = 'authorised' and new.request_authorised_at is not null)
  execute function private.capture_request_analytics();
create trigger product_analytics_request_outcome after update of status on public.booking_requests
  for each row when (old.status is distinct from new.status and new.status in ('accepted', 'declined', 'expired'))
  execute function private.capture_request_analytics();

create function private.capture_booking_analytics() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  customer uuid;
  booking_kind public.booking_type;
  category_id uuid;
  event_name private.product_analytics_event;
begin
  if tg_table_name = 'booking_status_history' then
    event_name := case new.to_status
      when 'on_the_way' then 'booking_on_the_way'::private.product_analytics_event
      when 'completed' then 'booking_completed'
      when 'disputed' then 'booking_disputed'
    end;
  elsif tg_table_name = 'payment_capture_events' then
    event_name := 'payment_captured';
  else
    event_name := 'review_submitted';
  end if;
  select b.client_id, b.booking_type, r.service_category_id
    into customer, booking_kind, category_id
  from public.bookings b
  join public.booking_requests r on r.id = b.request_id
  where b.id = new.booking_id;
  perform private.capture_product_analytics(event_name, customer, new.booking_id, booking_kind, category_id);
  return null;
end $$;

create trigger product_analytics_payment_capture after insert on private.payment_capture_events
  for each row when (new.outcome = 'captured')
  execute function private.capture_booking_analytics();
create trigger product_analytics_booking_status after insert on public.booking_status_history
  for each row when (new.to_status in ('on_the_way', 'completed', 'disputed'))
  execute function private.capture_booking_analytics();
create trigger product_analytics_review after insert on public.reviews
  for each row execute function private.capture_booking_analytics();

-- Keep the verified discovery implementations and their public RPC contracts.
-- Recording an interaction here reuses the successful read and its identity
-- without another app request or a client-writable analytics endpoint.
alter function public.browse_discover_barbers(uuid,uuid,uuid,text,public.booking_type) set schema private;
alter function public.search_nearby_barbers(uuid,jsonb,jsonb) set schema private;
alter function public.get_public_barber_profile(uuid,uuid,jsonb,uuid) set schema private;

create function public.browse_discover_barbers(
  p_client_id uuid, p_address_id uuid, p_service_category_id uuid, p_query text,
  p_booking_type public.booking_type default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  result := private.browse_discover_barbers(p_client_id, p_address_id, p_service_category_id, p_query, p_booking_type);
  if jsonb_typeof(result->'address') = 'object' then
    perform private.capture_product_analytics('search_performed', p_client_id,
      booking_kind := p_booking_type, category_id := p_service_category_id);
  end if;
  return result;
end $$;

create function public.search_nearby_barbers(
  p_client_id uuid, p_request jsonb, p_after jsonb default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  result := private.search_nearby_barbers(p_client_id, p_request, p_after);
  if p_after is null then
    perform private.capture_product_analytics('search_performed', p_client_id,
      booking_kind := (p_request->>'bookingType')::public.booking_type,
      category_id := (p_request->>'serviceCategoryId')::uuid);
  end if;
  return result;
end $$;

create function public.get_public_barber_profile(
  p_client_id uuid, p_barber_id uuid, p_after jsonb, p_service_category_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  result := private.get_public_barber_profile(p_client_id, p_barber_id, p_after, p_service_category_id);
  if p_after is null and jsonb_typeof(result->'profile') = 'object' then
    perform private.capture_product_analytics('barber_viewed', p_client_id,
      category_id := p_service_category_id);
  end if;
  return result;
end $$;

-- The legacy three-argument read delegates to the captured four-argument RPC.
create or replace function public.get_public_barber_profile(
  p_client_id uuid, p_barber_id uuid, p_after jsonb default null
) returns jsonb language sql volatile security definer set search_path = '' as $$
  select public.get_public_barber_profile(p_client_id, p_barber_id, p_after, null);
$$;

revoke all on function
  private.capture_product_analytics(private.product_analytics_event,uuid,uuid,public.booking_type,uuid),
  private.capture_profile_analytics(),
  private.capture_request_analytics(),
  private.capture_booking_analytics(),
  private.browse_discover_barbers(uuid,uuid,uuid,text,public.booking_type),
  private.search_nearby_barbers(uuid,jsonb,jsonb),
  private.get_public_barber_profile(uuid,uuid,jsonb,uuid)
  from public, anon, authenticated, service_role;

revoke all on function
  public.browse_discover_barbers(uuid,uuid,uuid,text,public.booking_type),
  public.search_nearby_barbers(uuid,jsonb,jsonb),
  public.get_public_barber_profile(uuid,uuid,jsonb,uuid)
  from public, anon, authenticated;
grant execute on function
  public.browse_discover_barbers(uuid,uuid,uuid,text,public.booking_type),
  public.search_nearby_barbers(uuid,jsonb,jsonb),
  public.get_public_barber_profile(uuid,uuid,jsonb,uuid)
  to service_role;

commit;
