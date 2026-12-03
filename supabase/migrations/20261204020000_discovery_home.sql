-- RULE-DISCOVERY-08. Browse from a saved address and expose public barber fields only.
begin;

create function private.discovery_coverage(
  p_mode text,
  p_point extensions.geography,
  p_radius_meters double precision,
  p_now timestamptz
)
returns table(barber_id uuid, public_area_id text, available_until timestamptz, distance_meters double precision)
language sql stable as $$
  select s.barber_id, s.public_area_id, s.available_until, extensions.st_distance(s.location, p_point)
  from public.available_now_sessions s
  where (p_mode is null or p_mode = 'available_now')
    and s.status = 'active' and s.available_until > p_now
    and s.location_source is not null and s.public_area_id is not null
    and extensions.st_dwithin(s.location, p_point, p_radius_meters)
    and extensions.st_dwithin(s.location, p_point, s.radius_km::double precision * 1000)
  union all
  select b.id, b.public_area_id, null::timestamptz, extensions.st_distance(b.service_area, p_point)
  from public.barber_profiles b
  where (p_mode is null or p_mode = 'scheduled')
    and b.public_area_id is not null
    and extensions.st_dwithin(b.service_area, p_point, p_radius_meters)
    and extensions.st_dwithin(b.service_area, p_point, b.service_radius_km::double precision * 1000)
$$;

revoke all on function private.discovery_coverage(text,extensions.geography,double precision,timestamptz)
  from public, anon, authenticated, service_role;

create function public.browse_discover_barbers(
  p_client_id uuid,
  p_address_id uuid,
  p_service_category_id uuid,
  p_query text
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
    select * from private.discovery_coverage(null, address.location, radius_meters, server_now)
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

revoke all on function public.browse_discover_barbers(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.browse_discover_barbers(uuid,uuid,uuid,text) to service_role;

-- Keep timed search on the same spatial coverage checks.
create or replace function private.discovery_candidates(booking_type text,category uuid,point extensions.geography,radius_meters double precision,
 server_now timestamptz,after_key jsonb,page_size integer,config jsonb)
returns table(barber_id uuid,display_name text,photo_id text,approximate_area jsonb,price_cents integer,
 distance_meters double precision,available_until timestamptz,demoted boolean,rating numeric,rating_count bigint)
language sql stable as $$
 with geography_candidates as materialized (
  select * from private.discovery_coverage(booking_type,point,radius_meters,server_now)
 ), eligible as (
  select g.barber_id,b.display_name,b.photo_id,
   jsonb_build_object('id',a.id,'label',a.label,'mapPoint',jsonb_build_object('lat',extensions.st_y(a.map_point),'lng',extensions.st_x(a.map_point))) as approximate_area,
   s.price_cents,g.distance_meters,g.available_until,e.search_demoted as demoted,
   r.rating,coalesce(r.rating_count,0) as rating_count
  from geography_candidates g join public.barber_profiles b on b.id=g.barber_id
  left join private.barber_review_ratings r on r.barber_id=g.barber_id
  join public.public_areas a on a.id=g.public_area_id
  join public.barber_services s on s.barber_id=g.barber_id and s.service_category_id=category and s.archived_at is null
  join public.service_categories c on c.id=s.service_category_id and c.archived_at is null
   and s.price_cents between c.min_price_cents and c.max_price_cents
  join lateral(select 1 from private.connect_eligible_barbers p where p.barber_id=g.barber_id limit 1) connected on true
  cross join lateral private.barber_booking_eligibility(g.barber_id,server_now) e
  where nullif(btrim(b.display_name),'') is not null and b.bio is not null and b.years_experience is not null
   and case when booking_type='available_now' then e.available_now_allowed else e.scheduled_allowed end
 )
 select * from eligible q where after_key is null or
  (q.demoted,q.distance_meters,q.price_cents,-coalesce(q.rating,0),-q.rating_count,q.barber_id) >
  ((after_key->>'demoted')::boolean,(after_key->>'distanceMeters')::double precision,(after_key->>'priceCents')::integer,
   -coalesce((after_key->>'rating')::numeric,0),-(after_key->>'ratingCount')::bigint,(after_key->>'barberId')::uuid)
 order by q.demoted,q.distance_meters,q.price_cents,q.rating desc nulls last,q.rating_count desc,q.barber_id
 limit least(page_size+1,(config->'pageSize'->>'max')::integer+1);
$$;

commit;
