-- P3-T09 / TRIMR-68. Owner-only, atomic barber cancellation review.
begin;

alter table private.booking_cancellations add column barber_standing_snapshot jsonb;

-- Use the same live and prospective calculations as P3-T12. The review key
-- represents relative deadlines as durations so normal time spent reading
-- the dialog does not invalidate a consequence.
create function private.barber_cancellation_standing(
  p_barber uuid, p_at timestamptz, p_offence boolean
) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  standing public.barber_reliability_state := private.reliability_at(p_barber,p_at);
  policy jsonb := private.reliability_config();
  automatic record;
  starts_cooldown boolean;
  level public.reliability_level;
  cooldown timestamptz;
  recovery timestamptz;
  projection jsonb;
begin
  select * into strict automatic
    from private.reliability_automatic(p_barber,p_at,policy,p_offence);
  level := case when p_offence and standing.level <> 'suspended'
    then automatic.level else standing.level end;
  starts_cooldown := p_offence and automatic.offence_count >= (policy->'thresholds'->>'limited')::integer;
  cooldown := case when starts_cooldown
    then p_at + (policy->>'cooldownMinutes')::integer * interval '1 minute'
    when standing.cooldown_until > p_at then standing.cooldown_until end;
  recovery := case when level <> 'suspended'
    then case when p_offence then automatic.recovery_at else standing.recovery_eligible_at end end;
  projection := jsonb_build_object(
    'level',level,'cooldownUntil',cooldown,'recoveryEligibleAt',recovery,
    'availableNowAllowed',level <> 'suspended' and cooldown is null,
    'reviewRequired',level in ('restricted','suspended'),
    'suspensionReviewEligible',level <> 'suspended'
      and automatic.offence_count >= (policy->'thresholds'->>'suspension_review')::integer,
    'requiresHumanReinstatement',level = 'suspended'
  );
  return jsonb_build_object('actual',projection,'review',
    projection || jsonb_build_object(
      'cooldownUntil',case when starts_cooldown then jsonb_build_object('minutes',policy->'cooldownMinutes')
        else to_jsonb(cooldown) end,
      'recoveryEligibleAt',case when p_offence and recovery is not null
        then jsonb_build_object('elapsedDays',policy->'resetDays') else to_jsonb(recovery) end
    )
  );
end
$$;

-- A null token is a read-only RPC call. The Edge Function requires an explicit
-- preview request or a token and derives p_actor_id from the verified JWT.
create function public.review_barber_booking_cancellation(
  p_booking_id uuid,p_actor_id uuid,p_review_token text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  terms jsonb;
  at_time timestamptz;
  request_id uuid;
  offence boolean;
  rule text;
  refund integer;
  consequence jsonb;
  token text;
  receipt jsonb;
  committed jsonb;
  event_time timestamptz;
begin
  perform private.require_stripe_worker();
  select b.request_id into request_id from public.bookings b
    join public.profiles p on p.id=b.barber_id and p.role='barber'
    where b.id=p_booking_id and b.barber_id=p_actor_id;
  if not found then raise insufficient_privilege using message='forbidden'; end if;

  if p_review_token is not null then
    -- Match P3-T12 and the existing booking-before-payment transaction.
    perform from public.profiles where id=p_actor_id and role='barber' for update;
    if not found then raise insufficient_privilege using message='forbidden'; end if;
    perform from public.booking_requests r where r.id=request_id for update;
    perform from public.bookings b where b.id=p_booking_id for update;
    perform from private.platform_config where key='barber_reliability' for share;
  end if;

  terms := public.read_booking_cancellation_terms(p_booking_id,p_actor_id);
  at_time := (terms->>'evaluatedAt')::timestamptz;
  -- SQL counterpart of bookingCancellationQuote for a barber. Use the saved
  -- cancellation window and preserve the exact at-boundary late case.
  offence := not coalesce(terms->>'bookingType'='scheduled'
    and (terms->>'scheduledAtMs')::numeric - (terms->>'evaluatedAtMs')::numeric
      > extract(epoch from (terms->>'lateCancellationHours')::integer * interval '1 hour') * 1000,false);
  rule := case when offence then 'RULE-CANCEL-04' else 'RULE-CANCEL-02' end;
  refund := (terms->>'capturedCents')::integer;
  consequence := private.barber_cancellation_standing(p_actor_id,at_time,offence);
  token := encode(extensions.digest(jsonb_build_array(
    'barber-cancellation',p_booking_id,p_actor_id,rule,refund,consequence->'review'
  )::text,'sha256'),'hex');

  if p_review_token is null then
    return jsonb_build_object('bookingId',p_booking_id,'refundCents',refund,'barberInconvenienceCents',0,
      'ruleApplied',rule,'recordsReliabilityOffence',offence,
      'reliability',consequence->'actual','reviewToken',token);
  end if;
  if p_review_token is distinct from token then
    raise sqlstate 'PT409' using message='review_changed';
  end if;

  receipt := private.record_booking_cancellation(p_booking_id,p_actor_id,at_time,rule,refund,0);
  -- Capture the standing at the actual event (or the confirmed time for an
  -- outside-window case). If a deadline moved the effect across a boundary
  -- inside this transaction, roll back and require a fresh preview.
  select e.created_at into event_time from public.barber_reliability_events e
    where e.booking_id=p_booking_id and e.cancellation_offence;
  if offence is distinct from (event_time is not null) then
    raise sqlstate 'PT409' using message='review_changed';
  end if;
  committed := private.barber_cancellation_standing(p_actor_id,coalesce(event_time,at_time),false)->'actual';
  if offence then
    if (committed - array['cooldownUntil','recoveryEligibleAt'])
      is distinct from ((consequence->'actual') - array['cooldownUntil','recoveryEligibleAt']) then
      raise sqlstate 'PT409' using message='review_changed';
    end if;
  elsif committed is distinct from consequence->'actual' then
    raise sqlstate 'PT409' using message='review_changed';
  end if;

  update private.booking_cancellations set barber_standing_snapshot=committed
    where booking_id=p_booking_id;
  return receipt || jsonb_build_object('reliability',committed,'recordsReliabilityOffence',offence);
end
$$;

create or replace function public.get_barber_booking_status(p_booking_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',b.id,'status',b.status)
    || coalesce(private.booking_capture_notice(b.id),'{}'::jsonb)
    || case when b.status='cancelled' and cancellation.barber_standing_snapshot is not null
      then jsonb_build_object('cancellation',jsonb_build_object(
        'bookingId',b.id,'status','cancelled','ruleApplied',cancellation.rule_applied,
        'refundCents',cancellation.refund_cents,'barberInconvenienceCents',cancellation.inconvenience_cents,
        'capturedCents',b.gross_cents,'platformRetainedCents',0,'refundStatus',cancellation.status,
        'recordsReliabilityOffence',cancellation.rule_applied='RULE-CANCEL-04',
        'reliability',cancellation.barber_standing_snapshot
      )) else '{}'::jsonb end
  from public.bookings b
  left join private.booking_cancellations cancellation on cancellation.booking_id=b.id and cancellation.actor_id=b.barber_id
  where b.id=p_booking_id and b.barber_id=auth.uid() and private.current_user_role()='barber'
$$;

revoke all on function private.barber_cancellation_standing(uuid,timestamptz,boolean)
  from public,anon,authenticated,service_role;
revoke all on function public.review_barber_booking_cancellation(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.review_barber_booking_cancellation(uuid,uuid,text) to service_role;

commit;
