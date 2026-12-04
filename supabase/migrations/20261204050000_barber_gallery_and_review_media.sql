-- RULE-BARBER-GALLERY-01, RULE-REVIEW-09, RULE-REVIEW-10
begin;

insert into private.platform_config (key, value)
values ('barber_gallery_max_photos', '12'), ('review_max_photos', '3');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('barber-gallery', 'barber-gallery', false, 5242880, array['image/jpeg']),
  ('review-media', 'review-media', false, 5242880, array['image/jpeg']);

create function private.limit_barber_gallery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  gallery_owner text := split_part(new.name, '/', 1);
  photo_limit integer;
begin
  if new.name !~ '^[a-f0-9-]{36}/[a-f0-9]{64}\.jpg$' or not exists (
    select from public.profiles where id = gallery_owner::uuid and role = 'barber'
  ) then raise insufficient_privilege using message = 'invalid_gallery_owner'; end if;

  perform pg_advisory_xact_lock(hashtextextended('quicktrimr-gallery:' || gallery_owner, 0));
  select (value #>> '{}')::integer into strict photo_limit
  from private.platform_config where key = 'barber_gallery_max_photos';

  if (select count(*) from storage.objects
    where bucket_id = 'barber-gallery' and name like gallery_owner || '/%'
      and name <> new.name) >= photo_limit
  then raise sqlstate 'PT409' using message = 'gallery_full'; end if;
  return new;
end
$$;

create trigger quicktrimr_limit_barber_gallery
before insert or update of name, bucket_id on storage.objects for each row
when (new.bucket_id = 'barber-gallery')
execute function private.limit_barber_gallery();

create function private.audit_barber_gallery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  object_name text := case when tg_op = 'DELETE' then old.name else new.name end;
  barber_id uuid := split_part(object_name, '/', 1)::uuid;
begin
  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
  values (barber_id, 'barber',
    case when tg_op = 'DELETE' then 'barber_gallery.photo_removed' else 'barber_gallery.photo_added' end,
    'barber_gallery', barber_id);
  return null;
end
$$;
create trigger quicktrimr_audit_gallery_add after insert on storage.objects
for each row when (new.bucket_id = 'barber-gallery') execute function private.audit_barber_gallery();
create trigger quicktrimr_audit_gallery_remove after delete on storage.objects
for each row when (old.bucket_id = 'barber-gallery') execute function private.audit_barber_gallery();

create function public.list_barber_gallery(p_barber_id uuid, p_owner boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not p_owner and not exists (
    select from private.barber_public_profiles p
    join private.connect_eligible_barbers e on e.barber_id = p.id
    where p.id = p_barber_id and nullif(btrim(p.display_name), '') is not null
      and p.bio is not null and p.years_experience is not null
  ) then return '[]'::jsonb; end if;
  return (
    select coalesce(jsonb_agg(split_part(split_part(name, '/', 2), '.', 1)
      order by created_at desc, name), '[]'::jsonb)
    from storage.objects
    where bucket_id = 'barber-gallery' and name like p_barber_id::text || '/%'
  );
end
$$;

create table private.review_media (
  review_id uuid primary key references public.reviews(id) on delete cascade,
  display_name text,
  avatar_id uuid,
  photo_ids uuid[] not null default '{}',
  check (display_name is not null or avatar_id is null)
);
alter table private.review_media enable row level security;
revoke all on private.review_media from public, anon, authenticated, service_role;

create function private.review_display_name(p_client_id uuid) returns text
language sql stable set search_path = '' as $$
  select nullif(name[1], '') ||
    case when cardinality(name) > 1 then ' ' || left(name[cardinality(name)], 1) || '.' else '' end
  from (
    select regexp_split_to_array(regexp_replace(display_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
      '[[:space:]]+') as name
    from public.client_profiles where id = p_client_id
  ) as parts;
$$;

create function public.commit_booking_review_media(
  p_client_id uuid, p_booking_id uuid, p_rating numeric, p_text text,
  p_facts jsonb, p_window_days integer, p_deadline bigint,
  p_publish boolean, p_avatar_id uuid, p_photo_ids uuid[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  author_name text;
  photo_limit integer;
begin
  select (value #>> '{}')::integer into strict photo_limit
  from private.platform_config where key = 'review_max_photos';
  if p_photo_ids is null or cardinality(p_photo_ids) > photo_limit or
      array_position(p_photo_ids, null::uuid) is not null
  then raise sqlstate 'PT422' using message = 'invalid_review_photos'; end if;
  result := public.commit_booking_review(
    p_client_id, p_booking_id, p_rating, p_text, p_facts, p_window_days, p_deadline
  );
  if result ? 'reviewId' then
    if p_publish then author_name := private.review_display_name(p_client_id); end if;
    insert into private.review_media (review_id, display_name, avatar_id, photo_ids)
    values ((result->>'reviewId')::uuid, author_name,
      case when author_name is not null then p_avatar_id end, p_photo_ids);
  end if;
  return result;
end
$$;

create function public.set_review_author(
  p_client_id uuid, p_booking_id uuid, p_publish boolean, p_avatar_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  existing_id uuid;
  author_name text;
  previous_avatar uuid;
begin
  select r.id into existing_id from public.bookings b
  join public.reviews r on r.booking_id = b.id
  join public.profiles p on p.id = b.client_id and p.role = 'client'
  where b.id = p_booking_id and b.client_id = p_client_id and r.rating is not null
  for update of r;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  if p_publish then author_name := private.review_display_name(p_client_id); end if;
  select avatar_id into previous_avatar from private.review_media where review_id = existing_id;
  insert into private.review_media (review_id, display_name, avatar_id)
  values (existing_id, author_name, case when author_name is not null then p_avatar_id end)
  on conflict (review_id) do update set
    display_name = excluded.display_name, avatar_id = excluded.avatar_id;
  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, new_value)
    values (p_client_id, 'client', 'review.author_publication_updated', 'reviews', existing_id,
      jsonb_build_object('published', author_name is not null));
  return jsonb_build_object('published', author_name is not null, 'previousAvatar', previous_avatar);
end
$$;

create function public.review_public_media(p_barber_id uuid, p_review_ids uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.review_id, 'displayName', m.display_name,
    'avatarId', m.avatar_id, 'photoIds', m.photo_ids
  )), '[]'::jsonb)
  from private.review_media m join public.reviews r on r.id = m.review_id
  where r.id = any(p_review_ids) and r.barber_id = p_barber_id and r.visible and r.rating is not null;
$$;

create function public.get_own_review_publication(p_booking_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
begin
  return exists (
    select from public.bookings b
    join public.reviews r on r.booking_id = b.id
    join private.review_media m on m.review_id = r.id
    where b.id = p_booking_id and b.client_id = caller and m.display_name is not null
  );
end
$$;

revoke all on function private.limit_barber_gallery(), private.audit_barber_gallery(), private.review_display_name(uuid),
  public.list_barber_gallery(uuid, boolean),
  public.commit_booking_review_media(uuid, uuid, numeric, text, jsonb, integer, bigint, boolean, uuid, uuid[]),
  public.set_review_author(uuid, uuid, boolean, uuid), public.review_public_media(uuid, uuid[]),
  public.get_own_review_publication(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.list_barber_gallery(uuid, boolean),
  public.commit_booking_review_media(uuid, uuid, numeric, text, jsonb, integer, bigint, boolean, uuid, uuid[]),
  public.set_review_author(uuid, uuid, boolean, uuid), public.review_public_media(uuid, uuid[])
  to service_role;
grant execute on function public.get_own_review_publication(uuid) to authenticated;

commit;
