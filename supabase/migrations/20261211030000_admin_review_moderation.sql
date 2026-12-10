-- P5-T12 / TRIMR-100. Guarded directory and rating-checked moderation.
begin;

create index reviews_admin_created_idx on public.reviews(created_at desc, id desc)
  where rating is not null;
create index reviews_admin_barber_idx on public.reviews(barber_id, created_at desc, id desc)
  where rating is not null;
create index reviews_admin_stars_idx on public.reviews(rating, created_at desc, id desc)
  where rating is not null;
create index reviews_admin_hidden_idx on public.reviews(created_at desc, id desc)
  where rating is not null and not visible;

create function private.admin_review_json(review public.reviews, client uuid) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', review.id, 'bookingId', review.booking_id,
    'barberId', review.barber_id, 'clientId', client, 'rating', review.rating,
    'text', review.text, 'visible', review.visible, 'createdAt', review.created_at)
$$;

create function public.admin_list_reviews(
  p_barber_id uuid default null, p_client_id uuid default null, p_rating numeric default null,
  p_visible boolean default null, p_before timestamptz default null, p_before_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  page_size integer;
  result jsonb;
begin
  perform private.require_active_dashboard_admin();
  if (p_rating is not null and (p_rating not between 0.5 and 5 or mod(p_rating, 0.5) <> 0))
    or (p_before is null) <> (p_before_id is null)
    or not coalesce(isfinite(p_before), true)
  then raise sqlstate 'PT422' using message = 'invalid_review_filters'; end if;
  select (value->>'pageSize')::integer into strict page_size
    from private.platform_config where key = 'admin_overview';

  with page as (
    select r as review, b.client_id, r.created_at, r.id
    from public.reviews r join public.bookings b on b.id = r.booking_id
    where r.rating is not null
      and (p_barber_id is null or r.barber_id = p_barber_id)
      and (p_client_id is null or b.client_id = p_client_id)
      and (p_rating is null or r.rating = p_rating)
      and (p_visible is null or r.visible = p_visible)
      and (p_before_id is null or (r.created_at, r.id) < (p_before, p_before_id))
    order by r.created_at desc, r.id desc limit page_size + 1
  ), numbered as (
    select page.*, row_number() over (order by created_at desc, id desc) as position from page
  )
  select jsonb_build_object(
    'rows', coalesce(jsonb_agg(private.admin_review_json(review, client_id) order by position)
      filter (where position <= page_size), '[]'::jsonb),
    'nextCursor', case when count(*) > page_size then
      (array_agg(jsonb_build_object('createdAt', created_at, 'id', id))
        filter (where position = page_size))[1] end
  ) into result from numbered;
  insert into public.audit_logs(actor_id, actor_role, action, entity_type, entity_id)
    values (auth.uid(), 'admin', 'admin.reviews_listed', 'reviews', auth.uid());
  return result;
end
$$;

-- Shared arithmetic for the stored public rating and impact previews.
create function private.visible_review_totals(p_barber_id uuid)
returns table(total numeric, review_count bigint)
language sql stable set search_path = '' as $$
  select coalesce(sum(r.rating), 0), count(*)
  from public.reviews r where r.barber_id = p_barber_id and r.visible and r.rating is not null
$$;

create function private.public_review_average(total numeric, review_count bigint)
returns numeric language sql immutable strict set search_path = '' as $$
  select round(total / nullif(review_count, 0), 2)
$$;

create or replace function private.refresh_barber_review_rating(barber uuid)
returns private.barber_review_ratings language plpgsql set search_path = '' as $$
declare aggregate private.barber_review_ratings;
begin
  select barber, private.public_review_average(t.total, t.review_count), t.review_count into aggregate
  from private.visible_review_totals(barber) t;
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

create function private.admin_review_impact(p_review_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('reviewId', r.id, 'visible', r.visible,
    'before', jsonb_build_object('rating', private.public_review_average(t.total, t.review_count),
      'count', t.review_count),
    'after', jsonb_build_object(
      'rating', private.public_review_average(t.total + direction.sign * r.rating, t.review_count + direction.sign),
      'count', t.review_count + direction.sign))
  from public.reviews r
  cross join lateral private.visible_review_totals(r.barber_id) t
  cross join lateral (select case when r.visible then -1 else 1 end as sign) direction
  where r.id = p_review_id and r.rating is not null
$$;

create function public.admin_preview_review_visibility(p_review_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  perform private.require_active_dashboard_admin();
  select private.admin_review_impact(r.id) ||
    jsonb_build_object('review', private.admin_review_json(r, b.client_id))
  into result
  from public.reviews r join public.bookings b on b.id = r.booking_id
  where r.id = p_review_id and r.rating is not null;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  insert into public.audit_logs(actor_id, actor_role, action, entity_type, entity_id)
    values (auth.uid(), 'admin', 'admin.review_previewed', 'reviews', p_review_id);
  return result;
end
$$;

create function public.admin_confirm_review_visibility(
  p_review_id uuid, p_visible boolean, p_reason text, p_expected jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  barber uuid;
  impact jsonb;
begin
  perform private.require_active_dashboard_admin();
  if p_visible is null or p_reason is null or p_reason !~ '[^[:space:]]'
    or p_expected is null or jsonb_typeof(p_expected) <> 'object'
  then raise sqlstate 'PT422' using message = 'invalid_review_moderation'; end if;
  select r.barber_id into barber from public.reviews r where r.id = p_review_id and r.rating is not null;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;

  -- This lock is shared with submissions and the existing moderation RPC.
  perform private.lock_barber_review_rating(barber);
  impact := private.admin_review_impact(p_review_id);
  if impact is distinct from p_expected or (impact->>'visible')::boolean = p_visible then
    raise sqlstate 'PT409' using message = 'review_preview_stale';
  end if;
  return public.update_review_admin_visibility(p_review_id, p_visible, p_reason);
end
$$;

revoke all on function private.admin_review_json(public.reviews, uuid), private.visible_review_totals(uuid),
  private.public_review_average(numeric, bigint), private.admin_review_impact(uuid),
  public.admin_list_reviews(uuid, uuid, numeric, boolean, timestamptz, uuid),
  public.admin_preview_review_visibility(uuid), public.admin_confirm_review_visibility(uuid, boolean, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_list_reviews(uuid, uuid, numeric, boolean, timestamptz, uuid),
  public.admin_preview_review_visibility(uuid), public.admin_confirm_review_visibility(uuid, boolean, text, jsonb)
  to authenticated;

commit;
