-- P5-T02 / TRIMR-90. Bounded, audited admin-only customer reads.
begin;

insert into private.platform_config (key, value)
values ('admin_client_reads', '{"pageSize":20,"maxSearchLength":254}');

create index profiles_admin_client_directory_idx
  on public.profiles (created_at desc, id desc) where role = 'client';
create index profiles_admin_client_setup_idx
  on public.profiles ((onboarding_completed_at is not null), created_at desc, id desc)
  where role = 'client';
create index client_profiles_admin_name_prefix_idx
  on public.client_profiles (lower(display_name) text_pattern_ops);
create index client_addresses_admin_history_idx
  on public.client_addresses (client_id, created_at desc, id desc);
create index bookings_admin_client_history_idx
  on public.bookings (client_id, created_at desc, id desc);
create index booking_requests_admin_client_history_idx
  on public.booking_requests (client_id);
create index payments_admin_booking_history_idx
  on public.payments (booking_id) where booking_id is not null;

-- Only a bounded page plus its look-ahead row reaches this function.
create function private.admin_client_page(rows jsonb, page_size integer, date_key text)
returns jsonb language sql immutable set search_path = '' as $$
  select case when jsonb_array_length(rows) > page_size then
    jsonb_build_object('rows', rows - page_size, 'nextCursor', jsonb_build_object(
      'createdAt', rows->(page_size - 1)->date_key,
      'reference', rows->(page_size - 1)->'reference'
    ))
  else jsonb_build_object('rows', coalesce(rows, '[]'::jsonb), 'nextCursor', null)
  end;
$$;

create function private.validate_admin_client_cursor(after_at timestamptz, after_id uuid)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if (after_at is null) <> (after_id is null) or not isfinite(after_at) then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'after';
  end if;
end
$$;

create function public.admin_list_clients(
  p_search text default '', p_setup text default 'all',
  p_after_at timestamptz default null, p_after_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  config jsonb;
  search_term text;
  search_prefix text;
  exact_reference uuid;
  page_size integer;
  rows jsonb;
begin
  perform private.require_active_dashboard_admin();
  perform private.validate_admin_client_cursor(p_after_at, p_after_id);

  select value into strict config from private.platform_config where key = 'admin_client_reads';
  page_size := (config->>'pageSize')::integer;
  search_term := regexp_replace(coalesce(p_search, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if char_length(search_term) > (config->>'maxSearchLength')::integer then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'search';
  end if;
  if p_setup is null or p_setup not in ('all', 'complete', 'incomplete') then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'setup';
  end if;

  if pg_input_is_valid(search_term, 'uuid') and char_length(search_term) = 36 then
    exact_reference := search_term::uuid;
  end if;
  search_prefix := replace(replace(replace(lower(search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with candidates as (
    select p.id, p.created_at, p.onboarding_completed_at, c.display_name
    from public.profiles p left join public.client_profiles c on c.id = p.id
    where search_term = '' and p.role = 'client'
      and (p_setup = 'all' or (p.onboarding_completed_at is not null) = (p_setup = 'complete'))
      and (p_after_id is null or (p.created_at, p.id) < (p_after_at, p_after_id))
    union all
    select p.id, p.created_at, p.onboarding_completed_at, c.display_name
    from (
      select id from public.client_profiles
      where search_term <> '' and lower(display_name) like search_prefix
      union
      select exact_reference where exact_reference is not null
    ) matched
    join public.profiles p on p.id = matched.id
    left join public.client_profiles c on c.id = p.id
    where p.role = 'client'
      and (p_setup = 'all' or (p.onboarding_completed_at is not null) = (p_setup = 'complete'))
      and (p_after_id is null or (p.created_at, p.id) < (p_after_at, p_after_id))
    order by created_at desc, id desc limit page_size + 1
  )
  select jsonb_agg(jsonb_build_object('reference', id, 'displayName', display_name,
    'joinedAt', created_at, 'onboardingComplete', onboarding_completed_at is not null)
    order by created_at desc, id desc)
    into rows from candidates;

  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
  values (auth.uid(), 'admin', 'admin.clients_listed', 'client_directory', auth.uid());

  return private.admin_client_page(rows, page_size, 'joinedAt');
end
$$;

-- Keep each projection narrow and apply the ownership and cursor predicates
-- before aggregating any JSON. Only branches for the requested section run.
create function private.admin_client_history(
  client_id uuid, section text, after_at timestamptz, after_id uuid, page_size integer
) returns jsonb language sql stable set search_path = '' as $$
  with candidates as (
    select a.id, a.created_at,
      jsonb_build_object('label', a.label, 'street', a.line1, 'unit', a.unit,
        'locality', a.suburb, 'state', a.state, 'postcode', a.postcode,
        'archived', a.archived_at is not null) as summary
    from public.client_addresses a
    where section = 'addresses' and a.client_id = admin_client_history.client_id
      and (after_id is null or (a.created_at, a.id) < (after_at, after_id))
    union all
    select b.id, b.created_at, jsonb_build_object('type', b.booking_type, 'status', b.status)
    from public.bookings b
    where section = 'bookings' and b.client_id = admin_client_history.client_id
      and (after_id is null or (b.created_at, b.id) < (after_at, after_id))
    union all
    select p.id, p.created_at, jsonb_build_object(
      'status', p.status, 'grossCents', p.gross_cents, 'refundedCents', p.refunded_cents)
    from public.bookings b join public.payments p on p.booking_id = b.id
    where section = 'payments' and b.client_id = admin_client_history.client_id
      and (after_id is null or (p.created_at, p.id) < (after_at, after_id))
    union all
    select p.id, p.created_at, jsonb_build_object(
      'status', p.status, 'grossCents', p.gross_cents, 'refundedCents', p.refunded_cents)
    from public.booking_requests r join public.payments p on p.booking_request_id = r.id
    where section = 'payments' and p.booking_id is null and r.client_id = admin_client_history.client_id
      and (after_id is null or (p.created_at, p.id) < (after_at, after_id))
    union all
    select d.id, d.created_at, jsonb_build_object('status', d.status)
    from public.bookings b join public.disputes d on d.booking_id = b.id
    where section = 'disputes' and b.client_id = admin_client_history.client_id
      and (after_id is null or (d.created_at, d.id) < (after_at, after_id))
    union all
    select r.id, r.created_at, jsonb_build_object('rating', r.rating, 'visible', r.visible)
    from public.bookings b join public.reviews r on r.booking_id = b.id
    where section = 'reviews' and b.client_id = admin_client_history.client_id
      and (after_id is null or (r.created_at, r.id) < (after_at, after_id))
    order by created_at desc, id desc limit page_size + 1
  )
  select private.admin_client_page(jsonb_agg(summary || jsonb_build_object(
    'reference', id, 'createdAt', created_at) order by created_at desc, id desc), page_size, 'createdAt')
  from candidates;
$$;

create function public.admin_read_client_detail(
  p_client_id uuid, p_section text default 'addresses',
  p_after_at timestamptz default null, p_after_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  page_size integer;
  profile jsonb;
  history jsonb;
begin
  perform private.require_active_dashboard_admin();
  perform private.validate_admin_client_cursor(p_after_at, p_after_id);
  if p_client_id is null or p_section is null
    or p_section not in ('addresses', 'bookings', 'payments', 'disputes', 'reviews')
  then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'section';
  end if;

  select jsonb_build_object('reference', p.id, 'displayName', c.display_name,
    'email', u.email, 'mobile', c.mobile, 'joinedAt', p.created_at,
    'onboardingComplete', p.onboarding_completed_at is not null)
    into profile
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.client_profiles c on c.id = p.id
  where p.id = p_client_id and p.role = 'client';
  if not found then
    raise sqlstate 'PT404' using message = 'not_found';
  end if;

  select (value->>'pageSize')::integer into strict page_size
    from private.platform_config where key = 'admin_client_reads';
  history := private.admin_client_history(p_client_id, p_section, p_after_at, p_after_id, page_size);

  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'admin', 'admin.client_viewed', 'client_profile', p_client_id,
    jsonb_build_object('section', p_section));

  return jsonb_build_object('profile', profile, 'section', p_section) || history;
end
$$;

revoke all on function private.admin_client_page(jsonb, integer, text),
  private.validate_admin_client_cursor(timestamptz, uuid),
  private.admin_client_history(uuid, text, timestamptz, uuid, integer),
  public.admin_list_clients(text, text, timestamptz, uuid),
  public.admin_read_client_detail(uuid, text, timestamptz, uuid)
  from public, anon, authenticated, service_role;

grant execute on function public.admin_list_clients(text, text, timestamptz, uuid),
  public.admin_read_client_detail(uuid, text, timestamptz, uuid) to authenticated;

commit;
