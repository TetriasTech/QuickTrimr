-- P4-T14 / TRIMR-86. RULE-REVIEW-01..07 and ADR-013.
begin;

insert into private.platform_config (key, value) values ('review_deadline_days', '14');

-- Keep the foundation's ID-only rows readable without inventing a star rating.
alter table public.reviews
  add column barber_id uuid references public.barber_profiles(id) on delete restrict,
  add column rating numeric,
  add column text text,
  add column visible boolean not null default true,
  add constraint reviews_rating_check check (
    (barber_id is null and rating is null and text is null)
    or (barber_id is not null and rating is not null and rating between 0.5 and 5 and mod(rating, 0.5) = 0)
  );
create index reviews_barber_visible_rating_idx on public.reviews (barber_id) include (rating)
  where visible and rating is not null;
-- Existing review RLS and its column grants are preserved. Writes go through RPCs.
alter table public.disputes add column resolved_at timestamptz;
create index disputes_review_booking_idx on public.disputes (booking_id, created_at desc, id desc);

create table private.barber_review_ratings (
  barber_id uuid primary key references public.barber_profiles(id) on delete restrict,
  rating numeric not null check (rating between 0.5 and 5),
  rating_count bigint not null check (rating_count > 0)
);
alter table private.barber_review_ratings enable row level security;
revoke all on private.barber_review_ratings from public, anon, authenticated, service_role;

-- Use exact database instants at the strict cutoff, including fractional milliseconds.
create function private.review_instant(instant timestamptz) returns bigint
language sql immutable strict set search_path = '' as $$
  select (extract(epoch from instant) * 1000000)::bigint;
$$;

create function private.review_deadline_days() returns integer
language sql stable set search_path = '' as $$
  select (value #>> '{}')::integer
    from private.platform_config where key = 'review_deadline_days';
$$;

-- Only server facts. packages/domain interprets them for both reads and submissions.
create function private.booking_review_facts(booking public.bookings) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'bookingStatus', booking.status,
    'fullyRefunded', exists (
      select from public.payments p where p.booking_request_id = booking.request_id
        and p.booking_id = booking.id
        and (p.status = 'refunded' or (p.gross_cents > 0 and p.refunded_cents >= p.gross_cents))
    ),
    'disputeStatus', d.status, 'resolvedAt', private.review_instant(d.resolved_at),
    'completionReason', h.reason, 'completedAt', private.review_instant(h.created_at)
  )
  from (values (1)) as root(n)
  left join lateral (
    select status, resolved_at from public.disputes where booking_id = booking.id
    order by (status in ('open', 'under_review')) desc, created_at desc, id desc limit 1
  ) d on true
  left join lateral (
    select reason, created_at from public.booking_status_history
    where booking_id = booking.id and booking.status = 'completed' and to_status = 'completed'
    order by created_at desc, id desc limit 1
  ) h on true;
$$;

create function public.read_booking_review_state(p_booking_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  booking public.bookings;
begin
  select * into booking from public.bookings where id = p_booking_id and client_id = caller;
  if not found then raise insufficient_privilege using message = 'forbidden'; end if;
  return jsonb_build_object(
    'clientId', caller,
    'reviewId', (select id from public.reviews where booking_id = booking.id),
    'facts', private.booking_review_facts(booking),
    'windowDays', private.review_deadline_days(),
    'serverNow', private.review_instant(statement_timestamp())
  );
end
$$;

-- Read the existing owner-scoped page or detail and its review facts in one
-- snapshot. Scope lookups to the returned page, and keep existing strict RPCs intact.
create function public.read_client_bookings_with_review_facts(
  p_booking_id uuid, p_segment text, p_cursor jsonb
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  value jsonb;
  states jsonb;
begin
  if p_booking_id is not null then
    value := public.get_client_booking(p_booking_id, true);
  else
    value := public.list_client_bookings(p_segment, p_cursor);
  end if;

  select coalesce(jsonb_object_agg(b.id, jsonb_build_object(
    'reviewId', r.id, 'facts', private.booking_review_facts(b)
  )), '{}'::jsonb) into states
  from jsonb_array_elements(coalesce(value->'items', jsonb_build_array(value))) item
  join public.bookings b on b.id = (item->>'id')::uuid and b.client_id = caller
  left join public.reviews r on r.booking_id = b.id
  where item->>'kind' = 'booking';

  return jsonb_build_object('value', value, 'states', states,
    'windowDays', private.review_deadline_days(),
    'serverNow', private.review_instant(statement_timestamp()));
end
$$;

-- Serialize review mutations per barber so concurrent inserts or moderation
-- cannot save an aggregate computed from an older set of reviews.
create function private.lock_barber_review_rating(barber uuid) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('quicktrimr-review-rating:' || barber::text, 0));
$$;

create function private.refresh_barber_review_rating(barber uuid)
returns private.barber_review_ratings language plpgsql set search_path = '' as $$
declare aggregate private.barber_review_ratings;
begin
  select barber, round(avg(r.rating), 2), count(*) into aggregate
  from public.reviews r where r.barber_id = barber and r.visible and r.rating is not null;
  if aggregate.rating_count = 0 then
    delete from private.barber_review_ratings where barber_id = barber;
  else
    insert into private.barber_review_ratings (barber_id, rating, rating_count)
    values (barber, aggregate.rating, aggregate.rating_count)
    on conflict (barber_id) do update set rating = excluded.rating, rating_count = excluded.rating_count;
  end if;
  return aggregate;
end
$$;

-- The worker is called only with a server-verified actor and a domain-approved
-- snapshot. Recheck the facts and the cutoff after acquiring the state locks.
create function public.commit_booking_review(
  p_client_id uuid, p_booking_id uuid, p_rating numeric, p_text text,
  p_facts jsonb, p_window_days integer, p_deadline bigint
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  booking public.bookings;
  review_id uuid;
  aggregate private.barber_review_ratings;
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select from public.profiles where id = p_client_id and role = 'client'
  ) then raise insufficient_privilege using message = 'forbidden'; end if;
  select * into booking from public.bookings where id = p_booking_id and client_id = p_client_id for update;
  if not found then raise insufficient_privilege using message = 'forbidden'; end if;
  perform private.lock_barber_review_rating(booking.barber_id);

  if p_facts is distinct from private.booking_review_facts(booking)
    or p_window_days is distinct from private.review_deadline_days()
  then return '{"stale":true}'::jsonb; end if;
  if p_deadline is null or p_deadline <= private.review_instant(clock_timestamp()) then
    raise sqlstate 'PT409' using message = 'review_window_closed';
  end if;

  insert into public.reviews (booking_id, barber_id, rating, text)
  values (booking.id, booking.barber_id, p_rating, p_text)
  on conflict (booking_id) do nothing returning id into review_id;
  if review_id is null then raise sqlstate 'PT409' using message = 'review_already_exists'; end if;
  aggregate := private.refresh_barber_review_rating(booking.barber_id);
  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, new_value)
  values (p_client_id, 'client', 'review.created', 'reviews', review_id,
    jsonb_build_object('bookingId', booking.id, 'rating', p_rating, 'visible', true));
  return jsonb_build_object('reviewId', review_id, 'rating', p_rating,
    'barberRating', aggregate.rating, 'barberRatingCount', aggregate.rating_count);
end
$$;

-- Share the existing session guard with dispute and review operations.
create function private.require_active_dashboard_admin()
returns void language plpgsql set search_path = '' as $$
begin
  if auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or private.current_user_role() is distinct from 'admin'
    or (public.admin_dashboard_session('check')->>'status') is distinct from 'active'
  then
    raise insufficient_privilege using message = 'forbidden';
  end if;
end
$$;

create or replace function private.require_dispute_admin()
returns void language sql set search_path = '' as $$
  select private.require_active_dashboard_admin();
$$;

create function public.update_review_admin_visibility(p_review_id uuid, p_visible boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  barber uuid;
  was_visible boolean;
  audit_id uuid;
begin
  perform private.require_active_dashboard_admin();
  p_reason := regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if p_visible is null or nullif(p_reason, '') is null then
    raise sqlstate 'PT422' using message = 'invalid_review_moderation';
  end if;
  select barber_id into barber from public.reviews where id = p_review_id and rating is not null;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  perform private.lock_barber_review_rating(barber);
  select visible into was_visible from public.reviews where id = p_review_id for update;
  update public.reviews set visible = p_visible where id = p_review_id;
  perform private.refresh_barber_review_rating(barber);
  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id,
    previous_value, new_value, reason)
  values (auth.uid(), 'admin', 'review.visibility_updated', 'reviews', p_review_id,
    jsonb_build_object('visible', was_visible), jsonb_build_object('visible', p_visible), p_reason)
  returning id into audit_id;
  return jsonb_build_object('reviewId', p_review_id, 'visible', p_visible, 'auditLogId', audit_id);
end
$$;

revoke all on function private.review_instant(timestamptz), private.review_deadline_days(),
  private.booking_review_facts(public.bookings), private.lock_barber_review_rating(uuid),
  private.refresh_barber_review_rating(uuid), private.require_active_dashboard_admin(),
  public.read_booking_review_state(uuid), public.read_client_bookings_with_review_facts(uuid, text, jsonb),
  public.commit_booking_review(uuid, uuid, numeric, text, jsonb, integer, bigint),
  public.update_review_admin_visibility(uuid, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.read_booking_review_state(uuid),
  public.read_client_bookings_with_review_facts(uuid, text, jsonb),
  public.update_review_admin_visibility(uuid, boolean, text) to authenticated;
grant execute on function public.commit_booking_review(uuid, uuid, numeric, text, jsonb, integer, bigint)
  to service_role;

-- Use the same stored mean for display, sorting and keyset pagination.
create or replace function public.get_public_barber_profile(p_client_id uuid, p_barber_id uuid, p_after jsonb, p_service_category_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.profiles where id = p_client_id and role = 'client'
  ) then raise insufficient_privilege using message = 'public_profile_forbidden'; end if;

  with eligible as materialized (
    select p.id, p.display_name, p.bio, p.years_experience, p.approximate_area, b.photo_id
    from private.barber_public_profiles p
    join private.connect_eligible_barbers e on e.barber_id = p.id
    join public.barber_profiles b on b.id = p.id
    where p.id = p_barber_id and nullif(btrim(p.display_name), '') is not null
      and p.bio is not null and p.years_experience is not null
  ), selected_service as (
    select jsonb_build_object(
      'id', s.id, 'serviceCategoryId', s.service_category_id,
      'displayName', c.display_name, 'description', coalesce(c.description, ''),
      'priceCents', s.price_cents
    ) as value
    from public.barber_services s
    join public.service_categories c on c.id = s.service_category_id
    join eligible p on p.id = s.barber_id
    where s.service_category_id = p_service_category_id
      and s.archived_at is null and c.archived_at is null
  ), page as materialized (
    select s.id, s.service_category_id, c.display_name, coalesce(c.description, '') as description,
      s.price_cents, c.display_order, c.slug
    from public.barber_services s
    join public.service_categories c on c.id = s.service_category_id
    join eligible p on p.id = s.barber_id
    where s.archived_at is null and c.archived_at is null
      and (p_after is null or (c.display_order, c.slug, s.id) >
        ((p_after->>'displayOrder')::integer, p_after->>'slug', (p_after->>'id')::uuid))
    order by c.display_order, c.slug, s.id
    limit 21 -- Transport page: 20 visible rows plus one continuation probe, not a business cap.
  ), visible as (
    select * from page order by display_order, slug, id limit 20
  )
  select jsonb_build_object('photoId', p.photo_id, 'profile', jsonb_build_object(
    'barberId', p.id, 'displayName', p.display_name, 'bio', p.bio,
    'yearsExperience', p.years_experience, 'approximateArea', p.approximate_area,
    'rating', r.rating, 'ratingCount', coalesce(r.rating_count, 0),
    'services', coalesce((select jsonb_agg(jsonb_build_object(
      'id', v.id, 'serviceCategoryId', v.service_category_id, 'displayName', v.display_name,
      'description', v.description, 'priceCents', v.price_cents
    ) order by v.display_order, v.slug, v.id) from visible v), '[]'::jsonb),
    'nextServicesCursor', case when (select count(*) from page) > 20 then (
      select jsonb_build_object('displayOrder', v.display_order, 'slug', v.slug, 'id', v.id)
      from visible v order by v.display_order desc, v.slug desc, v.id desc limit 1
    ) else null end
  ) || case when p_service_category_id is null then '{}'::jsonb
    else jsonb_build_object('selectedService', (select value from selected_service)) end)
  into result from eligible p
  left join private.barber_review_ratings r on r.barber_id = p.id;
  return coalesce(result, '{"profile":null,"photoId":null}'::jsonb);
end;
$$;

create or replace function private.discovery_candidates(booking_type text,category uuid,point extensions.geography,radius_meters double precision,
 server_now timestamptz,after_key jsonb,page_size integer,config jsonb)
returns table(barber_id uuid,display_name text,photo_id text,approximate_area jsonb,price_cents integer,
 distance_meters double precision,available_until timestamptz,demoted boolean,rating numeric,rating_count bigint)
language sql stable as $$
 with geography_candidates as materialized (
  select s.barber_id,s.public_area_id,s.available_until,extensions.st_distance(s.location,point) as distance_meters
  from public.available_now_sessions s
  where booking_type='available_now' and s.status='active' and s.available_until>server_now
   and s.location_source is not null and s.public_area_id is not null
   and extensions.st_dwithin(s.location,point,radius_meters)
   and extensions.st_dwithin(s.location,point,s.radius_km::double precision*1000)
  union all
  select b.id,b.public_area_id,null::timestamptz,extensions.st_distance(b.service_area,point)
  from public.barber_profiles b
  where booking_type='scheduled' and b.public_area_id is not null
   and extensions.st_dwithin(b.service_area,point,radius_meters)
   and extensions.st_dwithin(b.service_area,point,b.service_radius_km::double precision*1000)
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
