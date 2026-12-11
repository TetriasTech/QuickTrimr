-- P5-T13 / TRIMR-101. Admin decision context and durable owner-only notices.
begin;

create table private.barber_reliability_notices (
  event_id uuid primary key references public.barber_reliability_events(id) on delete restrict,
  barber_id uuid not null references public.barber_profiles(id) on delete restrict,
  occurred_at timestamptz not null,
  previous_level public.reliability_level not null,
  level public.reliability_level not null,
  previous_cooldown_until timestamptz,
  cooldown_until timestamptz
);
alter table private.barber_reliability_notices enable row level security;
revoke all on private.barber_reliability_notices from public, anon, authenticated, service_role;
create index barber_reliability_notices_owner_idx
  on private.barber_reliability_notices(barber_id, occurred_at desc, event_id desc);

create function private.publish_barber_reliability_notice() returns trigger
language plpgsql set search_path = '' as $$
declare
  occurred timestamptz;
  event uuid := (new.metadata->>'eventId')::uuid;
  before_cooldown timestamptz := (new.previous_value->>'cooldownUntil')::timestamptz;
  after_cooldown timestamptz := (new.new_value->>'cooldownUntil')::timestamptz;
  before_level public.reliability_level := (new.previous_value->>'level')::public.reliability_level;
  after_level public.reliability_level := (new.new_value->>'level')::public.reliability_level;
begin
  if before_level is not distinct from after_level
    and before_cooldown is not distinct from after_cooldown then return null; end if;
  select e.created_at into strict occurred from public.barber_reliability_events e
    where e.id = event and e.barber_id = new.entity_id and e.actor_id = new.actor_id;
  -- The existing adjustment uses the same instant for the event and its active cooldowns.
  insert into private.barber_reliability_notices
    (event_id, barber_id, occurred_at, previous_level, level, previous_cooldown_until, cooldown_until)
  values (event, new.entity_id, occurred, before_level, after_level, before_cooldown, after_cooldown);
  return null;
end
$$;

-- Both approved write routes produce the same audit and notice atomically.
create trigger publish_barber_reliability_notice
  after insert on public.audit_logs
  for each row when (
    new.action = 'reliability.admin_adjusted' and new.entity_type = 'barber_reliability_state'
      and new.actor_role = 'admin'
  ) execute function private.publish_barber_reliability_notice();

create function public.read_my_barber_reliability_notice() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or private.current_user_role() is distinct from 'barber'
  then raise insufficient_privilege using message = 'forbidden'; end if;
  return (
    select jsonb_build_object('eventId', n.event_id, 'occurredAt', n.occurred_at,
      'previousLevel', n.previous_level, 'level', n.level,
      'previousCooldownUntil', n.previous_cooldown_until, 'cooldownUntil', n.cooldown_until)
    from private.barber_reliability_notices n where n.barber_id = auth.uid()
    order by n.occurred_at desc, n.event_id desc limit 1
  );
end
$$;

create function public.admin_barber_reliability_context(p_barber_id uuid, p_corrected_event_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  at_time timestamptz := statement_timestamp();
  policy jsonb;
  window_days integer;
  available_now_count bigint;
  scheduled_count bigint;
  standing public.barber_reliability_state;
  projected_level public.reliability_level;
  correction jsonb;
begin
  perform private.require_active_dashboard_admin();
  if not exists (select from public.barber_profiles b where b.id=p_barber_id)
    then raise sqlstate 'PT404' using message = 'not_found'; end if;
  policy := private.reliability_config();
  window_days := (policy->>'windowDays')::integer;
  standing := private.reliability_at(p_barber_id, at_time);
  select count(*) filter (where b.booking_type='available_now'),
    count(*) filter (where b.booking_type='scheduled')
    into available_now_count, scheduled_count
    from public.bookings b
    where b.barber_id=p_barber_id and b.created_at>at_time-window_days*interval '24 hours'
      and b.created_at<=at_time and b.status not in ('requested','expired','declined');

  if p_corrected_event_id is not null then
    if exists (
      select from public.barber_reliability_events e
      where e.id=p_corrected_event_id and e.barber_id=p_barber_id and e.cancellation_offence
        and not exists (select from public.barber_reliability_events c where c.corrected_event_id=e.id)
    ) then
      select case when standing.level='suspended' then standing.level else a.level end
        into projected_level
        from private.reliability_automatic(p_barber_id, at_time, policy, false, p_corrected_event_id) a;
      correction := jsonb_build_object('eligible', true, 'level', projected_level,
        'cooldownUntil', private.corrected_reliability_cooldown(p_barber_id, at_time, p_corrected_event_id));
    else
      correction := jsonb_build_object('eligible', false);
    end if;
  end if;

  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id)
    values (auth.uid(),'admin','admin.barber_reliability_context_viewed','barber_reliability_state',p_barber_id);
  return jsonb_build_object('windowDays',window_days,
    'suspensionThreshold',(policy->'thresholds'->>'suspension_review')::integer,
    'acceptedAvailableNow',available_now_count,'acceptedScheduled',scheduled_count,
    'level', standing.level, 'automaticLevel', standing.automatic_level,
    'suspensionReview', standing.level<>'suspended'
      and standing.offence_count>=(policy->'thresholds'->>'suspension_review')::integer,
    'correction',correction);
end
$$;

revoke all on function private.publish_barber_reliability_notice(),
  public.read_my_barber_reliability_notice(), public.admin_barber_reliability_context(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.read_my_barber_reliability_notice(),
  public.admin_barber_reliability_context(uuid,uuid) to authenticated;

commit;
