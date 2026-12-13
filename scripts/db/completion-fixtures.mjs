import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { apiJson, makeUsers } from './api-test-helpers.mjs';
import {
  invariantWorkdir,
  verifierDatabase,
} from './backend-invariant-target.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

function completionTarget(workdir) {
  assert.ok(workdir, 'Pass the disposable completion test workdir.');
  const project =
    /^project_id = "(quicktrimr_(?:completion|dispute|dispute_form|review|review_ui)_test)"$/m.exec(
      readFileSync(workdir + '/supabase/config.toml', 'utf8'),
    )?.[1];
  assert.ok(
    project,
    'Use a disposable completion, dispute or review verification project.',
  );
  return { workdir, port: 59321, project };
}

export async function completionFixtures(workdir) {
  const { project, stack, sql } = verifierDatabase(
    invariantWorkdir ? undefined : completionTarget(workdir),
  );
  const { users, tokens } = await makeUsers(stack, {
    additional: ['admin'],
    adversarialMetadata: true,
  });
  const barber = q(users.barberA);
  const client = q(users.clientA);

  sql(`begin;
    insert into public.profiles(id,role,verification_status,onboarding_completed_at) values
      (${client},'client','not_started',now()),(${q(users.clientB)},'client','not_started',now()),
      (${barber},'barber','verified',now()),(${q(users.barberB)},'barber','verified',now()),
      (${q(users.admin)},'admin','not_started',now());
    insert into public.client_profiles(id) values(${client}),(${q(users.clientB)});
    insert into public.barber_profiles(id,display_name,service_area) values
      (${barber},'Synthetic Completion Barber','SRID=4326;POINT(151.2 -33.8)'::extensions.geography),
      (${q(users.barberB)},'Other Synthetic Barber',null);
    commit;`);

  function fixture({
    barberUser = 'barberA',
    status = 'paid_confirmed',
    requestStatus = 'accepted',
    captured = true,
    proof = true,
    withContact = false,
    deadlineSeconds = null,
    bookingType = 'scheduled',
    appointmentSeconds = withContact ? 0 : 3600,
    capturedSeconds = 0,
    publicationProof = true,
  } = {}) {
    const barber = q(users[barberUser]);
    const id = randomUUID();
    const request = randomUUID();
    const payment = randomUUID();
    const address = randomUUID();
    const session =
      bookingType === 'available_now' && withContact ? randomUUID() : null;
    const suffix = payment.replaceAll('-', '');
    sql(`begin;
      ${
        session
          ? `
      insert into public.available_now_sessions(id,barber_id,location,status,location_source,radius_km,available_until)
        values(${q(session)},${barber},'SRID=4326;POINT(151.2 -33.8)'::extensions.geography,
          'expired','gps',12,now()-interval '1 minute');
      `
          : ''
      }
      insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,expires_at,available_now_session_id)
        values(${q(request)},${client},${barber},${q(bookingType)},${q(requestStatus)},
          ${bookingType === 'scheduled' ? `now()+make_interval(secs=>${q(appointmentSeconds)})` : 'null'},
          now()+interval '1 hour',${q(session)});
      ${
        withContact
          ? `
      insert into public.client_addresses(id,client_id,location)
        values(${q(address)},${client},'SRID=4326;POINT(151.2 -33.8)'::extensions.geography);
      insert into private.booking_request_snapshots(request_id,service_price_cents,commission_pct_snapshot,
        gross_cents,commission_cents,barber_net_cents,cancellation_refund_pct,cancellation_inconvenience_pct,
        late_cancel_window_hours,client_address_id,address_snapshot,address_location,client_snapshot,
        barber_snapshot,service_snapshot,created_at)
        select ${q(request)},4503,20,4503,900,3603,
          ${bookingType === 'scheduled' ? '75,25' : '50,50'},12,id,
          '{"line1":"10 Example Street","unit":"2","suburb":"Sydney","state":"NSW","postcode":"2000","accessNotes":"Synthetic side entry"}',
          location,'{"displayName":"Synthetic Client","mobile":"+61400000000"}','{}','{"displayName":"Haircut"}',now()
        from public.client_addresses where id=${q(address)};
      `
          : ''
      }
      insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
        commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents,client_respond_by)
        values(${q(id)},${q(request)},${client},${barber},${q(bookingType)},${q(status)},4503,20,4503,900,3603,
          ${deadlineSeconds === null ? 'null' : `clock_timestamp()+make_interval(secs=>${q(deadlineSeconds)})`});
      insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,
        refunded_cents,stripe_payment_intent_id,authorisation_expires_at,stripe_charge_id,
        stripe_balance_transaction_id,processing_fee_cents)
        values(${q(payment)},${q(request)},${q(id)},'${captured ? 'captured' : 'authorised'}',4503,900,3603,0,
          ${q('pi_Completion' + suffix)},now()+interval '1 day',
          ${captured ? `${q('ch_Completion' + suffix)},${q('txn_Completion' + suffix)},100` : 'null,null,null'});
      ${
        captured && proof
          ? `insert into private.payment_capture_events(payment_id,booking_id,outcome,created_at)
        values(${q(payment)},${q(id)},'captured',now()+make_interval(secs=>${q(capturedSeconds)}));`
          : ''
      }

      ${
        publicationProof &&
        status === 'completion_prompt_sent' &&
        deadlineSeconds !== null
          ? `do $proof$
              begin
                if to_regclass('private.booking_final_prompt_events') is not null then
                  with history as (
                    insert into public.booking_status_history
                      (booking_id,from_status,to_status,reason,created_at,updated_at)
                    select id,'paid_confirmed','completion_prompt_sent','RULE-COMPLETE-04',
                      client_respond_by - make_interval(mins => private.booking_completion_interval('final_dispute_window_min')),
                      client_respond_by - make_interval(mins => private.booking_completion_interval('final_dispute_window_min'))
                    from public.bookings where id=${q(id)}
                    returning id, booking_id, created_at
                  )
                  insert into private.booking_final_prompt_events
                    (booking_id,client_id,status_history_id,published_at,client_respond_by)
                  select b.id,b.client_id,h.id,h.created_at,b.client_respond_by
                    from history h join public.bookings b on b.id=h.booking_id;
                end if;
              end
            $proof$;`
          : ''
      }
      commit;`);
    return { id, payment, request };
  }

  function post(path, input, token) {
    return apiJson(stack, path, token, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }
  const rpc = (name, input, token) =>
    post('/rest/v1/rpc/' + name, input, token);
  return { project, stack, sql, users, tokens, fixture, post, rpc };
}
