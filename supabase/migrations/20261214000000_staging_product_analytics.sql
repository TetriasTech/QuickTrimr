-- P6-T09. Select a dedicated synthetic-only staging destination in Vault.
begin;

create or replace function private.capture_product_analytics(
  event_name private.product_analytics_event,
  account_id uuid,
  milestone_id uuid default null,
  booking_kind public.booking_type default null,
  category_id uuid default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  settings jsonb;
  configured_environment text;
  properties jsonb;
  outcome text;
begin
  if account_id is null
    or pg_catalog.to_regclass('vault.decrypted_secrets') is null
    or pg_catalog.to_regclass('net.http_request_queue') is null then
    return;
  end if;

  -- A single matching entry selects the destination. Conflicting configuration
  -- disables capture so a staging database cannot silently send to development.
  select s.decrypted_secret::jsonb, case s.name
    when 'quicktrimr_product_analytics_development' then 'development'
    when 'quicktrimr_product_analytics_staging' then 'staging'
  end into settings, configured_environment
  from vault.decrypted_secrets s
  where s.name in ('quicktrimr_product_analytics_development', 'quicktrimr_product_analytics_staging')
    and (
      select count(*) from vault.secrets v
      where v.name in ('quicktrimr_product_analytics_development', 'quicktrimr_product_analytics_staging')
    ) = 1;

  if configured_environment is null
    or settings->>'environment' is distinct from configured_environment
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

commit;
