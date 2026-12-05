-- P5-T03 / TRIMR-91. Safe Connect snapshots and audited barber reads.
begin;

insert into private.platform_config (key, value)
values ('admin_barber_reads', '{"pageSize":20,"maxSearchLength":254}');

alter table private.stripe_connect_accounts
  add column requirements_summary jsonb,
  add column requirements_checked_at timestamptz,
  add constraint connect_requirements_summary_safe check (
    (requirements_summary is null and requirements_checked_at is null)
    or (
      requirements_summary is not null and requirements_checked_at is not null
      and jsonb_typeof(requirements_summary) = 'object'
      and requirements_summary ?& array['actionDue', 'underReview']
      and requirements_summary - array['actionDue', 'underReview'] = '{}'::jsonb
      and jsonb_typeof(requirements_summary->'actionDue') = 'array'
      and jsonb_typeof(requirements_summary->'underReview') = 'array'
      and requirements_summary->'actionDue' <@ '["identity","business","payout_setup","terms","other"]'::jsonb
      and requirements_summary->'underReview' <@ '["identity","business","payout_setup","terms","other"]'::jsonb
    )
  );

-- Keep the existing refresh lease, deduplication and public response contract.
create or replace function public.finish_stripe_connect_refresh(
  p_platform text, p_account_id text, p_token uuid, p_state jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  a private.stripe_connect_accounts;
  previous_state jsonb;
  next_state jsonb;
  next_status public.verification_status := (p_state->>'accountStatus')::public.verification_status;
  charges boolean := (p_state->>'chargesEnabled')::boolean;
  payouts boolean := (p_state->>'payoutsEnabled')::boolean;
  submitted boolean := (p_state->>'detailsSubmitted')::boolean;
  requirements jsonb := nullif(p_state->'requirementsSummary', 'null'::jsonb);
  checked timestamptz;
begin
  select * into strict a from private.stripe_connect_accounts where
    platform_account_id = p_platform and stripe_account_id = p_account_id for update;
  if a.refresh_token is distinct from p_token or a.refresh_until <= clock_timestamp() then
    raise exception using errcode = 'PT409', message = 'stripe_connect_refresh_expired';
  end if;
  if next_status is null or charges is null or payouts is null or submitted is null
    or next_status = 'not_started' or (next_status = 'verified' and not (charges and payouts)) then
    raise invalid_parameter_value using message = 'stripe_connect_invalid_projection';
  end if;
  previous_state := jsonb_build_object('accountStatus', a.account_status,
    'chargesEnabled', a.charges_enabled, 'payoutsEnabled', a.payouts_enabled,
    'detailsSubmitted', a.details_submitted);
  next_state := jsonb_build_object('accountStatus', next_status, 'chargesEnabled', charges,
    'payoutsEnabled', payouts, 'detailsSubmitted', submitted);
  checked := clock_timestamp();

  update private.stripe_connect_accounts set account_status = next_status,
    charges_enabled = charges, payouts_enabled = payouts, details_submitted = submitted,
    checked_at = checked, ever_verified = ever_verified or next_status = 'verified',
    requirements_summary = coalesce(requirements, requirements_summary),
    requirements_checked_at = case when requirements is not null then checked else requirements_checked_at end,
    refresh_token = null, refresh_until = null, refresh_actor = null,
    refresh_event_id = null, refresh_event_type = null
    where barber_id = a.barber_id;
  update public.profiles set verification_status = next_status
    where id = a.barber_id and role = 'barber' and verification_status is distinct from next_status;

  if previous_state <> next_state then
    insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id,
      previous_value, new_value, metadata)
    values (a.refresh_actor, case when a.refresh_actor is null then null else 'barber'::public.user_role end,
      'stripe.connect_status_changed', 'barber_profiles', a.barber_id, previous_state, next_state,
      jsonb_build_object('source', case when a.refresh_actor is null then 'webhook' else 'refresh' end,
        'actionRequired', a.account_status = 'verified' and next_status <> 'verified'));
  end if;
  if a.refresh_event_id is not null then
    insert into private.stripe_webhook_events (platform_account_id, event_id, event_type, stripe_account_id)
      values (a.platform_account_id, a.refresh_event_id, a.refresh_event_type, a.stripe_account_id);
  end if;
  return next_state;
end;
$$;

create index profiles_admin_barber_directory_idx
  on public.profiles (created_at desc, id desc) where role = 'barber';
create index profiles_admin_barber_verification_idx
  on public.profiles (verification_status, created_at desc, id desc) where role = 'barber';
create index barber_profiles_admin_name_prefix_idx on public.barber_profiles (lower(display_name) text_pattern_ops);
create index barber_services_admin_history_idx on public.barber_services (barber_id, created_at desc, id desc);
create index barber_sessions_admin_history_idx on public.available_now_sessions (barber_id, created_at desc, id desc);
create index bookings_admin_barber_history_idx on public.bookings (barber_id, created_at desc, id desc);
create index earnings_admin_barber_history_idx on public.barber_earnings (barber_id, created_at desc, id desc);
create index payouts_admin_barber_history_idx on public.payout_batch_items (barber_id, created_at desc, id desc);
create index reliability_admin_barber_history_idx on public.barber_reliability_events (barber_id, created_at, id);

create function public.admin_list_barbers(
  p_search text default '', p_verification text default null,
  p_reliability text default null,
  p_after_at timestamptz default null, p_after_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  config jsonb;
  search_term text;
  search_prefix text;
  exact_reference uuid;
  verification public.verification_status;
  reliability public.reliability_level;
  page_size integer;
  rows jsonb;
  server_now timestamptz := statement_timestamp();
begin
  perform private.require_active_dashboard_admin();
  perform private.validate_admin_client_cursor(p_after_at, p_after_id);

  select value into strict config from private.platform_config where key = 'admin_barber_reads';
  page_size := (config->>'pageSize')::integer;
  search_term := regexp_replace(coalesce(p_search, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if char_length(search_term) > (config->>'maxSearchLength')::integer then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'search';
  end if;

  if p_verification is not null and not pg_input_is_valid(p_verification, 'public.verification_status') then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'verification';
  end if;
  if p_reliability is not null and not pg_input_is_valid(p_reliability, 'public.reliability_level') then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'reliability';
  end if;
  verification := p_verification::public.verification_status;
  reliability := p_reliability::public.reliability_level;

  if pg_input_is_valid(search_term, 'uuid') and char_length(search_term) = 36 then
    exact_reference := search_term::uuid;
  end if;
  search_prefix := replace(replace(replace(lower(search_term), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with candidates as (
    select p.id, p.created_at, p.verification_status, b.display_name
    from public.profiles p left join public.barber_profiles b on b.id = p.id
    where search_term = '' and p.role = 'barber'
      and (verification is null or p.verification_status = verification)
      and (p_after_id is null or (p.created_at, p.id) < (p_after_at, p_after_id))
    union all
    select p.id, p.created_at, p.verification_status, b.display_name
    from (
      select id from public.barber_profiles
      where search_term <> '' and lower(display_name) like search_prefix
      union
      select exact_reference where exact_reference is not null
    ) matched
    join public.profiles p on p.id = matched.id
    left join public.barber_profiles b on b.id = p.id
    where p.role = 'barber'
      and (verification is null or p.verification_status = verification)
      and (p_after_id is null or (p.created_at, p.id) < (p_after_at, p_after_id))
  ), page as (
    select c.*, effective.level
    from candidates c
    left join public.barber_reliability_state r on r.id = c.id
    cross join lateral (
      select case when r.next_recovery_at <= server_now
        then (private.reliability_at(c.id, server_now)).level
        else coalesce(r.level, 'good_standing') end as level
    ) effective
    where reliability is null or effective.level = reliability
    order by created_at desc, id desc limit page_size + 1
  )
  select jsonb_agg(jsonb_build_object('reference', id, 'displayName', display_name,
    'joinedAt', created_at, 'verificationStatus', verification_status, 'reliabilityLevel', level)
    order by created_at desc, id desc)
    into rows from page;

  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id)
  values (auth.uid(), 'admin', 'admin.barbers_listed', 'barber_directory', auth.uid());

  return private.admin_client_page(rows, page_size, 'joinedAt');
end
$$;

-- History sections deliberately return one allowlisted page per request.
create function private.admin_barber_history(
  barber_id uuid, section text, after_at timestamptz, after_id uuid, page_size integer
) returns jsonb language plpgsql stable set search_path = '' as $$
declare rows jsonb;
begin
  if section = 'reliability' then
    select jsonb_agg(jsonb_build_object(
      'reference', e.id, 'createdAt', e.created_at, 'offence', e.cancellation_offence,
      'bookingReference', e.booking_id, 'correctionReference', e.corrected_event_id,
      'actorReference', e.actor_id, 'reason', e.reason, 'previousLevel', e.previous_level,
      'resultingLevel', e.resulting_level, 'overrideLevel', e.admin_level,
      'possibleCooldownUntil', e.possible_cooldown_until,
      'policy', case when e.policy is not null then jsonb_build_object(
        'windowDays', e.policy->'windowDays', 'resetDays', e.policy->'resetDays',
        'cooldownMinutes', e.policy->'cooldownMinutes', 'thresholds', jsonb_build_object(
          'watch', e.policy#>'{thresholds,watch}', 'limited', e.policy#>'{thresholds,limited}',
          'restricted', e.policy#>'{thresholds,restricted}',
          'suspensionReview', e.policy#>'{thresholds,suspension_review}'
        ), 'searchPenalty', e.policy->'searchPenalty'
      ) end
    ) order by e.created_at, e.id) into rows
    from (
      select id, created_at, cancellation_offence, booking_id, corrected_event_id, actor_id,
        reason, previous_level, resulting_level, admin_level, possible_cooldown_until, policy
      from public.barber_reliability_events e
      where e.barber_id = admin_barber_history.barber_id
        and (after_id is null or (e.created_at, e.id) > (after_at, after_id))
      order by created_at, id limit page_size + 1
    ) e;
    return private.admin_client_page(rows, page_size, 'createdAt');
  end if;

  with candidates as (
    select s.id, s.created_at, jsonb_build_object('name', c.display_name, 'priceCents', s.price_cents,
      'archived', s.archived_at is not null or c.archived_at is not null) as summary
    from public.barber_services s join public.service_categories c on c.id = s.service_category_id
    where section = 'services' and s.barber_id = admin_barber_history.barber_id
      and (after_id is null or (s.created_at, s.id) < (after_at, after_id))
    union all
    select s.id, s.created_at, jsonb_build_object('status', s.status, 'availableUntil', s.available_until)
    from public.available_now_sessions s
    where section = 'sessions' and s.barber_id = admin_barber_history.barber_id
      and (after_id is null or (s.created_at, s.id) < (after_at, after_id))
    union all
    select b.id, b.created_at, jsonb_build_object('type', b.booking_type, 'status', b.status)
    from public.bookings b
    where section = 'bookings' and b.barber_id = admin_barber_history.barber_id
      and (after_id is null or (b.created_at, b.id) < (after_at, after_id))
    union all
    select e.id, e.created_at, jsonb_build_object('status', e.status, 'netCents', e.barber_net_cents)
    from public.barber_earnings e
    where section = 'earnings' and e.barber_id = admin_barber_history.barber_id
      and (after_id is null or (e.created_at, e.id) < (after_at, after_id))
    union all
    select p.id, p.created_at, jsonb_build_object('status', p.status, 'netCents', p.barber_net_cents)
    from public.payout_batch_items p
    where section = 'payouts' and p.barber_id = admin_barber_history.barber_id
      and (after_id is null or (p.created_at, p.id) < (after_at, after_id))
    order by created_at desc, id desc limit page_size + 1
  )
  select jsonb_agg(summary || jsonb_build_object('reference', id, 'createdAt', created_at)
    order by created_at desc, id desc) into rows from candidates;
  return private.admin_client_page(rows, page_size, 'createdAt');
end
$$;

create function public.admin_read_barber_detail(
  p_barber_id uuid, p_section text default 'services',
  p_after_at timestamptz default null, p_after_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  barber record;
  standing public.barber_reliability_state;
  policy jsonb;
  common_blockers text[];
  now_blockers text[];
  scheduled_blockers text[];
  review_threshold integer;
  demoted boolean;
  page_size integer;
  history jsonb;
  server_now timestamptz := statement_timestamp();
begin
  perform private.require_active_dashboard_admin();
  perform private.validate_admin_client_cursor(p_after_at, p_after_id);
  if p_barber_id is null or p_section is null
    or p_section not in ('services', 'reliability', 'sessions', 'bookings', 'earnings', 'payouts')
  then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'section';
  end if;

  select p.created_at, p.onboarding_completed_at, p.verification_status,
    b.display_name, b.bio, b.years_experience, a.label, b.service_radius_km,
    (a.id is not null and b.service_area is not null and b.service_radius_km is not null) as scheduled_coverage,
    c.stripe_account_id is not null as linked,
    coalesce(c.account_status, 'not_started') as account_status,
    coalesce(c.charges_enabled, false) as charges_enabled,
    coalesce(c.payouts_enabled, false) as payouts_enabled,
    c.requirements_summary, c.requirements_checked_at
  into barber
  from public.profiles p
  left join public.barber_profiles b on b.id = p.id
  left join public.public_areas a on a.id = b.public_area_id
  left join private.stripe_connect_accounts c on c.barber_id = p.id
  where p.id = p_barber_id and p.role = 'barber';
  if not found then
    raise sqlstate 'PT404' using message = 'not_found';
  end if;

  standing := private.reliability_at(p_barber_id, server_now);
  policy := private.reliability_config();
  review_threshold := (policy#>>'{thresholds,suspension_review}')::integer;
  demoted := standing.level = 'restricted' and policy->>'searchPenalty' = 'after_non_restricted';

  common_blockers := array_remove(array[
    case when not exists (select 1 from private.connect_eligible_barbers where barber_id = p_barber_id)
      then 'connect_incomplete' end,
    case when not exists (
      select 1 from public.barber_services s join public.service_categories c on c.id = s.service_category_id
      where s.barber_id = p_barber_id and s.archived_at is null and c.archived_at is null
        and s.price_cents between c.min_price_cents and c.max_price_cents
    ) then 'no_eligible_services' end,
    case when nullif(btrim(barber.display_name), '') is null or barber.bio is null or barber.years_experience is null
      then 'public_profile_incomplete' end,
    case when standing.level = 'suspended' then 'barber_suspended' end
  ], null);
  now_blockers := common_blockers || array_remove(array[
    case when standing.cooldown_until > server_now then 'available_now_cooldown' end,
    case when not exists (
      select 1 from public.available_now_sessions s
      where s.barber_id = p_barber_id and s.status = 'active' and s.available_until > server_now
        and s.location_source is not null and s.public_area_id is not null and s.radius_km is not null
    ) then 'no_live_session' end
  ], null);
  scheduled_blockers := common_blockers || array_remove(array[
    case when not barber.scheduled_coverage then 'scheduled_area_missing' end
  ], null);

  select (value->>'pageSize')::integer into strict page_size
    from private.platform_config where key = 'admin_barber_reads';
  history := private.admin_barber_history(p_barber_id, p_section, p_after_at, p_after_id, page_size);

  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'admin', 'admin.barber_viewed', 'barber_profile', p_barber_id,
    jsonb_build_object('section', p_section));

  return jsonb_build_object(
    'section', p_section,
    'profile', jsonb_build_object('reference', p_barber_id, 'displayName', barber.display_name,
      'joinedAt', barber.created_at, 'verificationStatus', barber.verification_status,
      'onboardingComplete', barber.onboarding_completed_at is not null,
      'bio', barber.bio, 'yearsExperience', barber.years_experience,
      'publicArea', barber.label, 'scheduledRadiusKm', barber.service_radius_km),
    'connect', jsonb_build_object('linked', barber.linked, 'status', barber.account_status,
      'chargesEnabled', barber.charges_enabled, 'payoutsEnabled', barber.payouts_enabled,
      'requirements', barber.requirements_summary, 'requirementsCheckedAt', barber.requirements_checked_at),
    'standing', jsonb_build_object('level', standing.level, 'automaticLevel', standing.automatic_level,
      'overrideLevel', standing.admin_level, 'overrideUntil', standing.override_until,
      'offenceCount', standing.offence_count,
      'cooldownUntil', case when standing.cooldown_until > server_now then standing.cooldown_until end,
      'reviewEligible', case when standing.offence_count is not null then standing.offence_count >= review_threshold end,
      'recoveryEligibleAt', case when standing.level <> 'suspended' then standing.recovery_eligible_at end,
      'nextChangeAt', case when standing.level <> 'suspended' then standing.next_recovery_at end,
      'requiresHumanReinstatement', standing.level = 'suspended'),
    'discoverability', jsonb_build_object(
      'availableNow', jsonb_build_object('blockers', now_blockers,
        'demoted', cardinality(now_blockers) = 0 and demoted),
      'scheduled', jsonb_build_object('blockers', scheduled_blockers,
        'demoted', cardinality(scheduled_blockers) = 0 and demoted))
  ) || history;
end
$$;

revoke all on function private.admin_barber_history(uuid, text, timestamptz, uuid, integer),
  public.admin_list_barbers(text, text, text, timestamptz, uuid),
  public.admin_read_barber_detail(uuid, text, timestamptz, uuid)
  from public, anon, authenticated, service_role;

grant execute on function public.admin_list_barbers(text, text, text, timestamptz, uuid),
  public.admin_read_barber_detail(uuid, text, timestamptz, uuid) to authenticated;

commit;
