-- P4-T15 / TRIMR-87. Owner-only review recovery and anonymous profile pages.
begin;

insert into private.platform_config (key, value)
values ('profile_review_page_size', '20');

create index reviews_visible_profile_page_idx on public.reviews (barber_id, created_at desc, id desc)
where visible and rating is not null;

create function public.list_public_barber_reviews(p_barber_id uuid, p_after uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  page_size integer;
  cursor_at timestamptz;
begin
  perform private.require_booking_request_client();
  if not exists (
    select from private.barber_public_profiles p
    join private.connect_eligible_barbers e on e.barber_id = p.id
    where p.id = p_barber_id and nullif(btrim(p.display_name), '') is not null
      and p.bio is not null and p.years_experience is not null
  ) then return null; end if;

  if p_after is not null then
    select r.created_at into cursor_at from public.reviews r
      where r.id = p_after and r.barber_id = p_barber_id and r.rating is not null;
    if not found then raise sqlstate 'PT422' using message = 'invalid_review_cursor'; end if;
  end if;
  select (value #>> '{}')::integer into strict page_size
    from private.platform_config where key = 'profile_review_page_size';

  return (
    with page as materialized (
      select r.id, r.rating, r.text, r.created_at
      from public.reviews r
      where r.barber_id = p_barber_id and r.visible and r.rating is not null
        and (p_after is null or (r.created_at, r.id) < (cursor_at, p_after))
      order by r.created_at desc, r.id desc limit page_size + 1
    ), visible as (
      select * from page order by created_at desc, id desc limit page_size
    )
    select jsonb_build_object(
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'rating', rating, 'text', text
      ) order by created_at desc, id desc), '[]'::jsonb),
      'nextCursor', case when (select count(*) from page) > page_size then
        (select id from visible order by created_at, id limit 1) end
    ) from visible
  );
end
$$;

create function public.read_client_bookings_with_review_facts(
  p_booking_id uuid, p_segment text, p_cursor jsonb, p_include_saved_review boolean
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  -- The original RPC authorizes the stored role and booking before returning any data.
  result jsonb := public.read_client_bookings_with_review_facts(p_booking_id, p_segment, p_cursor);
  saved jsonb;
begin
  if p_include_saved_review and p_booking_id is not null then
    select jsonb_build_object('id', r.id, 'rating', r.rating, 'text', r.text)
      into saved from public.reviews r
      where r.booking_id = p_booking_id and r.rating is not null;
  end if;
  return result || jsonb_build_object('savedReview', saved);
end
$$;

revoke all on function public.list_public_barber_reviews(uuid, uuid),
  public.read_client_bookings_with_review_facts(uuid, text, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.list_public_barber_reviews(uuid, uuid),
  public.read_client_bookings_with_review_facts(uuid, text, jsonb, boolean) to authenticated;

commit;
