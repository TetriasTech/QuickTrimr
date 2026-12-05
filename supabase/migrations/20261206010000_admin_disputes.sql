-- P5-T06 / TRIMR-94. Audited operational dispute reads.
begin;

insert into private.platform_config (key, value)
values ('admin_dispute_reads', '{"pageSize":20}');

-- Active pages reuse disputes_open_overview_idx.
create index disputes_admin_closed_order_idx on public.disputes (created_at desc, id desc)
  where status not in ('open', 'under_review');
create index disputes_admin_status_order_idx on public.disputes (status, created_at, id);

create function private.admin_dispute_held_cents(
  p_dispute_status public.dispute_status, p_earning_status public.earning_status,
  p_available_at timestamptz, p_barber_net_cents integer
) returns integer language sql immutable set search_path = '' as $$
  select case when p_dispute_status in ('open', 'under_review')
    and p_earning_status = 'pending' and p_available_at is null then p_barber_net_cents end;
$$;

create function private.admin_dispute_queue(p_status text, p_cursor text, p_limit integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  selected_status public.dispute_status;
  maximum integer;
  page_size integer;
  cursor_parts text[];
  after_id uuid;
  after_time timestamptz;
  after_active boolean;
  active_after timestamptz := '-infinity'::timestamptz;
  closed_before timestamptz := 'infinity'::timestamptz;
  page jsonb;
  next_id text;
  next_group text;
begin
  select (value->>'pageSize')::integer into strict maximum
    from private.platform_config where key = 'admin_dispute_reads';
  page_size := coalesce(p_limit, maximum);
  if page_size < 1 or page_size > maximum then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'limit';
  end if;
  if p_status not in ('active', 'all') then
    if not pg_input_is_valid(p_status, 'public.dispute_status') then
      raise sqlstate 'PT422' using message = 'validation_failed', detail = 'statusFilter';
    end if;
    selected_status := p_status::public.dispute_status;
  end if;

  if p_cursor is not null then
    cursor_parts := string_to_array(p_cursor, ':');
    if cardinality(cursor_parts) <> 3 or cursor_parts[1] is distinct from p_status
      or cursor_parts[2] not in ('0', '1') then
      raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor';
    end if;
    after_id := private.admin_booking_uuid(cursor_parts[3], 'cursor');
    select created_at, status in ('open', 'under_review') into after_time, after_active
    from public.disputes where id = after_id
      and (p_status = 'all' or status = selected_status
        or (p_status = 'active' and status in ('open', 'under_review')));
    if not found or after_active is distinct from (cursor_parts[2] = '1') then
      raise sqlstate 'PT422' using message = 'validation_failed', detail = 'cursor';
    end if;
    if after_active then
      active_after := after_time;
    else
      closed_before := after_time;
    end if;
  end if;

  -- Two index-ordered windows keep the All filter bounded before joining earnings.
  -- A cursor in the closed group skips active rows entirely.
  with candidates as (
    (select id, booking_id, status, created_at, true as active
      from public.disputes
      where status in ('open', 'under_review')
        and (p_status in ('active', 'all') or status = selected_status)
        and after_active is distinct from false
        and (created_at, id) > (active_after, after_id)
      order by created_at, id limit page_size + 1)
    union all
    (select id, booking_id, status, created_at, false as active
      from public.disputes
      where status not in ('open', 'under_review')
        and (p_status = 'all' or status = selected_status)
        and (created_at, id) < (closed_before, after_id)
      order by created_at desc, id desc limit page_size + 1)
  ), ordered as (
    select id, booking_id, status, created_at, row_number() over (
      order by active desc,
        case when active then created_at end, case when active then id end,
        case when not active then created_at end desc, case when not active then id end desc
    ) as position
    from candidates
  )
  select private.admin_booking_page(jsonb_agg(jsonb_build_object(
    'disputeId', d.id, 'bookingId', d.booking_id, 'status', d.status, 'createdAt', d.created_at,
    'heldEarningCents', private.admin_dispute_held_cents(d.status, e.status, e.available_at, e.barber_net_cents)
  ) order by d.position), page_size, 'disputeId')
  into page
  from ordered d left join public.barber_earnings e on e.booking_id = d.booking_id
  where d.position <= page_size + 1;

  next_id := page->>'nextCursor';
  next_group := case when page->'rows'->(page_size - 1)->>'status' in ('open', 'under_review')
    then '1' else '0' end;
  return jsonb_build_object('results', page->'rows',
    'nextCursor', case when next_id is not null then p_status || ':' || next_group || ':' || next_id end,
    'evaluatedAt', statement_timestamp());
end
$$;

create function public.admin_list_disputes(
  p_status text default 'active', p_cursor text default null, p_limit integer default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare page jsonb;
begin
  perform private.require_active_dashboard_admin();
  page := private.admin_dispute_queue(coalesce(p_status, 'active'), p_cursor, p_limit);
  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
    values (auth.uid(), 'admin', 'admin.disputes_listed', 'dispute_directory', auth.uid());
  return page;
end
$$;

create function private.admin_dispute_record(p_dispute_id uuid, p_section text, p_cursor text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  dispute jsonb;
  booking_ref uuid;
  request_ref uuid;
  booking_record jsonb;
  latest_payment jsonb;
begin
  select jsonb_build_object(
    'disputeId', d.id, 'bookingId', d.booking_id, 'status', d.status, 'createdAt', d.created_at,
    'reasonCategory', d.reason_category, 'description', d.description,
    'customer', jsonb_build_object('reference', b.client_id, 'displayName', c.display_name),
    'barber', jsonb_build_object('reference', b.barber_id, 'displayName', bp.display_name),
    'heldEarningCents', private.admin_dispute_held_cents(d.status, e.status, e.available_at, e.barber_net_cents)
  ), b.id, b.request_id
  into dispute, booking_ref, request_ref
  from public.disputes d join public.bookings b on b.id = d.booking_id
    left join public.client_profiles c on c.id = b.client_id
    left join public.barber_profiles bp on bp.id = b.barber_id
    left join public.barber_earnings e on e.booking_id = d.booking_id
  where d.id = p_dispute_id;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;

  booking_record := private.admin_booking_record(booking_ref, p_section, p_cursor) - 'completionOverrideDue';
  latest_payment := case when p_section = 'payments' then
      case when p_cursor is null then booking_record->'rows'->0 end
    else private.admin_booking_payments(booking_ref, request_ref, null, 1)->'rows'->0 end;
  return jsonb_build_object('dispute', dispute, 'bookingRecord', booking_record, 'latestPayment', latest_payment);
end
$$;

create function public.admin_get_dispute_detail(
  p_dispute_id uuid, p_section text default 'history', p_cursor text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare record_page jsonb;
begin
  perform private.require_active_dashboard_admin();
  record_page := private.admin_dispute_record(p_dispute_id, p_section, p_cursor);
  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (auth.uid(), 'admin', 'admin.dispute_viewed', 'dispute_detail', p_dispute_id,
      jsonb_build_object('section', p_section));
  return record_page;
end
$$;

revoke all on function
  private.admin_dispute_held_cents(public.dispute_status, public.earning_status, timestamptz, integer),
  private.admin_dispute_queue(text, text, integer),
  private.admin_dispute_record(uuid, text, text),
  public.admin_list_disputes(text, text, integer),
  public.admin_get_dispute_detail(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_list_disputes(text, text, integer),
  public.admin_get_dispute_detail(uuid, text, text) to authenticated;

commit;
