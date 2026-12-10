-- P5-T11 / TRIMR-99. Dashboard projections over the existing category writes.
begin;

create index service_categories_archived_order_idx
  on public.service_categories(display_order, slug) where archived_at is not null;
create index category_audit_admin_page_idx
  on public.audit_logs(entity_id, created_at desc, id desc)
  where entity_type = 'service_categories' and action in
    ('service_category.initialized', 'service_category.created', 'service_category.updated', 'service_category.archived');

create function public.admin_list_service_categories(
  p_archived boolean default false, p_after uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page_size integer;
  after_order integer;
  after_slug text;
  result jsonb;
begin
  perform private.require_active_dashboard_admin();
  select (value->>'pageSize')::integer into strict page_size
    from private.platform_config where key = 'admin_overview';
  if p_archived is null then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'archived';
  end if;
  if p_after is not null then
    select c.display_order, c.slug into after_order, after_slug
      from public.service_categories c
      where c.id = p_after and (c.archived_at is not null) = p_archived;
    if not found then
      raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor';
    end if;
  end if;

  -- Keep the two partial-index predicates explicit, even with a cached plan.
  with matching as (
    select c, c.display_order, c.slug from public.service_categories c
    where not p_archived and c.archived_at is null
      and (p_after is null or (c.display_order, c.slug) > (after_order, after_slug))
    union all
    select c, c.display_order, c.slug from public.service_categories c
    where p_archived and c.archived_at is not null
      and (p_after is null or (c.display_order, c.slug) > (after_order, after_slug))
  ), page as (
    select * from matching order by display_order, slug
    limit page_size + 1
  ), numbered as (
    select c, row_number() over (order by (c).display_order, (c).slug) as position from page
  )
  select jsonb_build_object(
    'rows', coalesce(jsonb_agg(private.service_category_json(c) order by position)
      filter (where position <= page_size), '[]'::jsonb),
    'nextCursor', case when count(*) > page_size then
      (array_agg((c).id) filter(where position = page_size))[1] end
  ) into result from numbered;

  insert into public.audit_logs(actor_id, actor_role, action, entity_type, entity_id)
    values (auth.uid(), 'admin', 'admin.service_categories_listed', 'service_categories', auth.uid());
  return result;
end
$$;

-- Explicit keys protect the dashboard if an existing event later carries additional fields.
create function private.admin_category_audit_value(record jsonb) returns jsonb
language sql immutable strict set search_path = '' as $$
  select jsonb_build_object(
    'displayName', record->'displayName', 'description', record->'description',
    'displayOrder', record->'displayOrder', 'minPriceCents', record->'minPriceCents',
    'maxPriceCents', record->'maxPriceCents', 'archivedAt', record->'archivedAt'
  )
$$;

create function private.admin_category_record(p_id uuid, p_after uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  page_size integer;
  after_at timestamptz;
  category jsonb;
  result jsonb;
begin
  select (value->>'pageSize')::integer into strict page_size
    from private.platform_config where key = 'admin_overview';
  select private.service_category_json(c) into category from public.service_categories c where c.id = p_id;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;

  if p_after is not null then
    select a.created_at into after_at from public.audit_logs a
    where a.entity_type = 'service_categories' and a.entity_id = p_id and a.id = p_after
      and a.action in ('service_category.initialized', 'service_category.created', 'service_category.updated', 'service_category.archived');
    if not found then
      raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor';
    end if;
  end if;

  with page as (
    select a.id, a.created_at, a.actor_id, a.action, a.previous_value, a.new_value
    from public.audit_logs a
    where a.entity_type = 'service_categories' and a.entity_id = p_id
      and a.action in ('service_category.initialized', 'service_category.created', 'service_category.updated', 'service_category.archived')
      and (p_after is null or (a.created_at, a.id) < (after_at, p_after))
    order by a.created_at desc, a.id desc
    limit page_size + 1
  ), numbered as (
    select p.*, row_number() over (order by created_at desc, id desc) as position from page p
  )
  select jsonb_build_object(
    'category', category,
    'events', coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'createdAt', created_at, 'actorId', actor_id, 'action', action,
      'before', private.admin_category_audit_value(previous_value),
      'after', private.admin_category_audit_value(new_value)
    ) order by position) filter (where position <= page_size), '[]'::jsonb),
    'nextCursor', case when count(*) > page_size then
      (array_agg(id) filter (where position = page_size))[1] end
  ) into result from numbered;
  return result;
end
$$;

create function public.admin_get_service_category(p_id uuid, p_after uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  perform private.require_active_dashboard_admin();
  result := private.admin_category_record(p_id, p_after);
  insert into public.audit_logs(actor_id, actor_role, action, entity_type, entity_id)
    values (auth.uid(), 'admin', 'admin.service_category_viewed', 'service_categories', p_id);
  return result;
end
$$;

create function public.admin_service_category_impact(
  p_id uuid, p_min_cents integer default null, p_max_cents integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare impact jsonb;
begin
  perform private.require_active_dashboard_admin();
  if (p_min_cents is null) <> (p_max_cents is null)
    or p_min_cents < 0 or p_max_cents <= p_min_cents then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'maxPriceCents';
  end if;

  select jsonb_build_object('affectedCount', case when p_min_cents is null then
    (select count(distinct s.barber_id) from public.barber_services s
      where s.service_category_id = c.id and s.archived_at is null)
    else (select count(*) from public.barber_services s
      where s.service_category_id = c.id and s.archived_at is null
        and (s.price_cents < p_min_cents or s.price_cents > p_max_cents)) end)
  into impact from public.service_categories c
    where c.id = p_id and c.archived_at is null;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  insert into public.audit_logs(actor_id, actor_role, action, entity_type, entity_id)
    values (auth.uid(), 'admin', 'admin.service_category_impact_viewed', 'service_categories', p_id);
  return impact;
end
$$;

revoke all on function private.admin_category_record(uuid, uuid), private.admin_category_audit_value(jsonb),
  public.admin_list_service_categories(boolean, uuid), public.admin_get_service_category(uuid, uuid),
  public.admin_service_category_impact(uuid, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_list_service_categories(boolean, uuid),
  public.admin_get_service_category(uuid, uuid), public.admin_service_category_impact(uuid, integer, integer)
  to authenticated;

commit;
