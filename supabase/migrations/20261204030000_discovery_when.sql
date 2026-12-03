-- RULE-DISCOVERY-08. Apply When before ranking, including Scheduled coverage for active barbers.
begin;

drop function public.browse_discover_barbers(uuid,uuid,uuid,text);

create function public.browse_discover_barbers(
  p_client_id uuid,
  p_address_id uuid,
  p_service_category_id uuid,
  p_query text,
  p_booking_type public.booking_type default null
)
returns jsonb
language plpgsql stable security definer set search_path = '' set jit = off as $$
declare
  address public.client_addresses;
  config jsonb;
  radius_meters double precision;
  page_size integer;
  server_now timestamptz := statement_timestamp();
  term text := lower(btrim(coalesce(p_query, '')));
  sections jsonb;
begin
  if auth.role() is distinct from 'service_role'
    or not exists(select 1 from public.profiles where id = p_client_id and role = 'client') then
    raise insufficient_privilege using message = 'discovery_forbidden';
  end if;

  select a.* into address
  from public.client_addresses a
  where a.client_id = p_client_id and a.archived_at is null and a.directory_id is not null
    and (p_address_id is null or a.id = p_address_id)
  order by a.created_at desc, a.id
  limit 1;

  if address.id is null then
    if p_address_id is not null then
      raise sqlstate 'PT422' using message = 'validation_failed',
        detail = '{"addressId":"Choose an active saved address."}';
    end if;
    return '{"address":null,"topRated":[],"nearby":[]}'::jsonb;
  end if;

  config := public.get_discovery_config();
  radius_meters := (config->'radiusKm'->>'max')::double precision * 1000;
  page_size := (config->'pageSize'->>'default')::integer;

  with geographic as materialized (
    select * from private.discovery_coverage(p_booking_type::text, address.location, radius_meters, server_now)
  ), covered as (
    -- A live eligible session wins over the same barber's Scheduled centre.
    select distinct on (g.barber_id) g.*, e.search_demoted as demoted
    from geographic g
    cross join lateral private.barber_booking_eligibility(g.barber_id, server_now) e
    where case when g.available_until is null then e.scheduled_allowed else e.available_now_allowed end
      and exists(select 1 from private.connect_eligible_barbers p where p.barber_id = g.barber_id)
    order by g.barber_id, g.available_until desc nulls last
  ), matches as materialized (
    select g.barber_id, g.available_until, g.distance_meters, g.demoted,
      b.display_name, b.photo_id, a.id as area_id, a.label as area_label, a.map_point,
      s.category_id, s.service_name, s.price_cents, r.rating, coalesce(r.rating_count, 0) as rating_count
    from covered g
    join public.barber_profiles b on b.id = g.barber_id
    join public.public_areas a on a.id = g.public_area_id
    left join private.barber_review_ratings r on r.barber_id = g.barber_id
    cross join lateral (
      select c.id as category_id, c.display_name as service_name, s.price_cents
      from public.barber_services s
      join public.service_categories c on c.id = s.service_category_id
      where s.barber_id = g.barber_id and s.archived_at is null and c.archived_at is null
        and s.price_cents between c.min_price_cents and c.max_price_cents
        and (p_service_category_id is null or c.id = p_service_category_id)
        and (term = '' or strpos(lower(b.display_name), term) > 0
             or strpos(lower(c.display_name), term) > 0)
      order by s.price_cents, c.display_order, c.id
      limit 1
    ) s
    where nullif(btrim(b.display_name), '') is not null and b.bio is not null and b.years_experience is not null
  ), top_rated as (
    select m.*, row_number() over (
      order by demoted, rating desc, rating_count desc, distance_meters, barber_id
    ) as position
    from matches m where m.rating is not null
    order by position limit page_size
  ), nearby as (
    select m.*, row_number() over (
      order by demoted, distance_meters, price_cents, rating desc nulls last, rating_count desc, barber_id
    ) as position
    from matches m order by position limit page_size
  ), ranked as (
    select 'topRated' as section, t.* from top_rated t
    union all
    select 'nearby' as section, n.* from nearby n
  ), projected as (
    select section, position, jsonb_build_object(
      'photoId', photo_id,
      'result', jsonb_build_object(
        'barberId', barber_id, 'displayName', display_name, 'photoUrl', null,
        'serviceCategoryId', category_id, 'serviceName', service_name, 'priceCents', price_cents,
        'rating', rating, 'ratingCount', rating_count, 'availableUntil', available_until,
        'distanceBand', private.discovery_distance_band(distance_meters, config->'distanceBands'),
        'approximateArea', jsonb_build_object(
          'id', area_id, 'label', area_label,
          'mapPoint', jsonb_build_object('lat', extensions.st_y(map_point), 'lng', extensions.st_x(map_point))
        )
      )
    ) as row
    from ranked
  )
  select jsonb_build_object(
    'address', jsonb_build_object('id', address.id, 'suburb', address.suburb, 'state', address.state),
    'topRated', coalesce(jsonb_agg(row order by position) filter (where section = 'topRated'), '[]'::jsonb),
    'nearby', coalesce(jsonb_agg(row order by position) filter (where section = 'nearby'), '[]'::jsonb)
  ) into sections from projected;
  return sections;
end;
$$;

revoke all on function public.browse_discover_barbers(uuid,uuid,uuid,text,public.booking_type) from public, anon, authenticated;
grant execute on function public.browse_discover_barbers(uuid,uuid,uuid,text,public.booking_type) to service_role;

commit;
