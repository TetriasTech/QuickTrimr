import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { completionFixtures } from '../db/completion-fixtures.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';

const { sql, users } = await completionFixtures(process.argv[2]);
const cfg = JSON.parse(sql('select private.booking_auto_completion_config()'));
const client = q(users.clientA);
const barber = q(users.barberA);
const sample = q(randomUUID());
const bookingId = `md5(${sample} || ':booking:' || n)::uuid`;
const setJobs = (active) =>
  sql(`select cron.alter_job(jobid, active := ${active})
    from cron.job where jobname like 'quicktrimr.auto_completion.%';`);
const historical = cfg.peakHistoricalBookings;
const due = cfg.peakDueBookings;
setJobs(false);
const dueAt = sql(`begin;
  create temporary table capacity_cases on commit drop as
    select n, ${bookingId} as booking_id, md5(${sample} || ':request:' || n)::uuid as request_id,
      md5(${sample} || ':payment:' || n)::uuid as payment_id,
      case n % 3 when 0 then 'completed_by_barber' when 1 then 'completion_prompt_sent'
        else 'paid_confirmed' end::public.booking_status as status,
      case n % 2 when 0 then 'scheduled' else 'available_now' end::public.booking_type as booking_type
    from generate_series(1, ${historical + due}) n;

  insert into public.booking_requests (id,client_id,barber_id,booking_type,status,scheduled_for,expires_at)
    select request_id,${client},${barber},booking_type,'accepted',
      case when booking_type='scheduled' then now() else null end,now()+interval '1 hour'
    from capacity_cases;
  insert into public.bookings (id,request_id,client_id,barber_id,booking_type,status,
    service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
    select booking_id,request_id,${client},${barber},booking_type,
      case when n <= ${due} then status else 'completed' end,
      4503,20,4503,900,3603 from capacity_cases;
  insert into public.payments (id,booking_request_id,booking_id,status,gross_cents,commission_cents,
    barber_net_cents,refunded_cents,stripe_payment_intent_id,authorisation_expires_at,
    stripe_charge_id,stripe_balance_transaction_id,processing_fee_cents)
    select payment_id,request_id,booking_id,'captured',4503,900,3603,0,
      'pi_Peak'||replace(payment_id::text,'-',''),now()+interval '1 day',
      'ch_Peak'||replace(payment_id::text,'-',''),'txn_Peak'||replace(payment_id::text,'-',''),100
    from capacity_cases where n <= ${due};
  insert into private.payment_capture_events (payment_id,booking_id,outcome)
    select payment_id,booking_id,'captured' from capacity_cases where n <= ${due};

  analyze public.bookings;
  create temporary table capacity_deadline on commit drop as
    select clock_timestamp()+make_interval(secs => ${cfg.sweepSeconds * 2}) as due_at;
  -- Privileged fixture setup gives all three stages the same due instant.
  update public.bookings b set client_respond_by=deadline.due_at
    from capacity_cases c, capacity_deadline deadline where c.n <= ${due}
      and c.status in ('completed_by_barber','completion_prompt_sent') and b.id=c.booking_id;
  update public.bookings b set completion_warning_due_at=deadline.due_at
    from capacity_cases c, capacity_deadline deadline where c.n <= ${due}
      and c.status='paid_confirmed' and b.id=c.booking_id;
  with warned as (
    insert into public.booking_status_history (booking_id,from_status,to_status,reason,created_at,updated_at)
      select b.id,'paid_confirmed','completion_prompt_sent','RULE-COMPLETE-04',
        b.client_respond_by - make_interval(mins => private.booking_completion_interval('final_dispute_window_min')),
        b.client_respond_by - make_interval(mins => private.booking_completion_interval('final_dispute_window_min'))
      from public.bookings b join capacity_cases c on b.id=c.booking_id
      where c.n <= ${due} and c.status='completion_prompt_sent' returning id,booking_id,created_at
  )
  insert into private.booking_final_prompt_events (booking_id,client_id,status_history_id,published_at,client_respond_by)
    select h.booking_id,${client},h.id,h.created_at,b.client_respond_by
    from warned h join public.bookings b on b.id=h.booking_id;
  select due_at from capacity_deadline;
  commit;`)
  .split('\n')
  .at(-2);
assert.ok(
  Number.isFinite(Date.parse(dueAt)),
  'The mixed-load fixture must have one finite due time.',
);

const expected = {
  barber: Math.floor(due / 3),
  final: Math.floor((due + 2) / 3),
  warning: Math.floor((due + 1) / 3),
};
function measure() {
  return JSON.parse(
    sql(`with cases as (
    select n, ${bookingId} as id from generate_series(1,${due}) n
  ), effects as (
    select case c.n % 3 when 0 then 'barber' when 1 then 'final' else 'warning' end as stage,
      extract(epoch from h.created_at - ${q(dueAt)}::timestamptz) as lateness,
      b.status, e.status as earning,
      f.published_at, f.client_respond_by, h.created_at as effect_at
    from cases c join public.bookings b using (id)
    join public.booking_status_history h on h.booking_id=b.id
      and h.to_status=case when c.n % 3 = 2 then 'completion_prompt_sent' else 'completed' end::public.booking_status
      and h.actor_id is null and h.actor_role is null
    join public.barber_earnings e on e.booking_id=b.id
    left join private.booking_final_prompt_events f on f.booking_id=b.id
  ), summary as (
    select stage,count(*) as count,min(lateness) as minimum,max(lateness) as maximum,
      bool_and(case when stage='warning' then status='completion_prompt_sent' and earning='pending'
          and effect_at=published_at and client_respond_by-published_at=
              make_interval(mins => private.booking_completion_interval('final_dispute_window_min'))
        when stage='final' then status='completed' and earning='available' and published_at<effect_at
          and client_respond_by<=effect_at
        else status='completed' and earning='available' end) as valid
    from effects group by stage
  ) select coalesce(jsonb_object_agg(stage, to_jsonb(summary)-'stage'),'{}') from summary;`),
  );
}

try {
  assert.equal(
    Number(
      sql(
        `select count(*) from public.bookings where client_id=${client} and status='completed';`,
      ),
    ),
    historical,
  );
  setJobs(true);
  const stopAt = Date.parse(dueAt) + cfg.peakLatenessSecondsExclusive * 1000;
  let result;
  do {
    result = measure();
    if (
      Object.values(result).reduce((total, stage) => total + stage.count, 0) >=
      due
    )
      break;
    await delay(500);
  } while (Date.now() < stopAt);

  for (const [name, count] of Object.entries(expected)) {
    const stage = result[name];
    assert.equal(
      stage?.count,
      count,
      `${name} did not drain in time: ${JSON.stringify(result)}`,
    );
    assert.equal(stage.valid, true);
    assert.ok(stage.minimum >= 0, `${name} ran before its deadline`);
    assert.ok(
      stage.maximum < cfg.peakLatenessSecondsExclusive,
      `${name} exceeded approved lateness`,
    );
  }
  const runs = JSON.parse(
    sql(`select jsonb_build_object(
    'maximumBatch', max(attempted), 'total', sum(processed), 'failures', sum(failed),
    'overlaps', (select count(*) from private.booking_auto_completion_runs a
      join private.booking_auto_completion_runs b on a.id < b.id and a.finished_at > b.started_at
      where a.started_at >= ${q(dueAt)} and b.started_at >= ${q(dueAt)}))
    from private.booking_auto_completion_runs where started_at >= ${q(dueAt)};`),
  );
  assert.ok(runs.maximumBatch <= cfg.batchSize);
  assert.equal(runs.overlaps, 0);
  assert.ok(runs.total >= due);
  assert.equal(runs.failures, 0);
  console.log(JSON.stringify({ historical, due, result, runs }, null, 2));
  console.log(
    'PASS approved mixed peak on real pg_cron; no early transition, one shared batch bound, final prompts retain the full window',
  );
} finally {
  setJobs(false);
}
