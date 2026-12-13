import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import {
  apiJson,
  apiRequest,
  assertRawBody,
  makeUsers,
} from './api-test-helpers.mjs';
import {
  invariantTarget,
  verifierDatabase,
} from './backend-invariant-target.mjs';
import { coreFixtures, insertSql, sqlValue as q } from './core-fixtures.mjs';

invariantTarget();
const { stack, sql } = verifierDatabase();
const { users, tokens } = await makeUsers(stack, {
  additional: ['admin', 'noProfile'],
  adversarialMetadata: true,
});
const { rows, extra, after } = coreFixtures(users);
const area = {
  id: 'fixture-' + randomUUID(),
  code: randomUUID(),
  label: 'Synthetic area',
  vintage: 2000,
  source_url: 'https://example.invalid/fixture',
  attribution: 'QA',
  archive_sha256: '0'.repeat(64),
  boundary: 'SRID=4326;MULTIPOLYGON(((151 -34,151.1 -34,151.1 -33.9,151 -34)))',
};
rows.public_areas = area;
sql(`begin;
  ${extra.map(([table, row]) => insertSql(table, row)).join('\n')}
  ${Object.entries(rows)
    .map(([table, row]) => insertSql(table, row))
    .join('\n')}
  ${after.map(([table, row]) => insertSql(table, row)).join('\n')}
  insert into public.profiles(id,role,verification_status) values(${q(users.admin)},'admin','not_started');
commit;`);
const subjects = ['clientA', 'barberA', 'noProfile'];
const publicRead = new Set(['service_categories', 'public_barber_profiles']);
const views = {
  public_barber_profiles: { id: users.barberB },
  client_payments: { id: rows.payments.id },
};
const tables = JSON.parse(
  sql(`select json_agg(json_build_object(
  'schema', n.nspname, 'name', c.relname, 'rls', c.relrowsecurity)
  order by n.nspname,c.relname)
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('public','private') and c.relkind in ('r','p')`),
);
assert.deepEqual(
  tables
    .filter((table) => table.schema === 'public')
    .map((table) => table.name),
  Object.keys(rows).sort(),
  'Every exposed application table needs a populated fixture.',
);
assert.deepEqual(
  JSON.parse(
    sql(`select json_agg(table_name order by table_name)
    from information_schema.views where table_schema='public'`),
  ),
  Object.keys(views).sort(),
  'Every public view needs an explicit access check.',
);
for (const table of tables)
  assert.equal(table.rls, true, table.schema + '.' + table.name + ' RLS');

const cleanDenial = ({ status, body }, privateView = false) => {
  if (status === 200) return Array.isArray(body) && body.length === 0;
  if (privateView) return status === 406 && body.code === 'PGRST106';
  return (
    status === 403 &&
    body.code === '42501' &&
    body.details === null &&
    body.hint === null
  );
};

const dataMethods = ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE'];
let surfaceCalls = 0;
for (const [name, row] of Object.entries({ ...rows, ...views })) {
  const path = `/rest/v1/${name}?id=eq.${row.id}&select=id`;
  const controlToken = Object.hasOwn(views, name)
    ? tokens.clientB
    : stack.SERVICE_ROLE_KEY;
  const control = await apiJson(stack, path, controlToken);
  assert.equal(control.status, 200, name + ' control reachable');
  assertRawBody(control.body, [{ id: row.id }], name + ' populated control');
  for (const actor of subjects) {
    const role = tokens[actor];
    const visible =
      publicRead.has(name) &&
      (actor !== 'noProfile' || name === 'service_categories');
    const publicSelect = await apiJson(stack, path, role);
    if (visible)
      assertRawBody(
        publicSelect.body,
        [{ id: row.id }],
        name + ' approved public projection',
      );
    else
      assert.ok(
        cleanDenial(publicSelect),
        `${name} ${actor} SELECT returned ${publicSelect.status}`,
      );
    const head = await apiRequest(stack, path, role, {
      method: 'HEAD',
      headers: { prefer: 'count=exact' },
    });
    assert.equal(
      head.headers.get('content-range'),
      visible ? '0-0/1' : head.ok ? '*/0' : null,
      name + ' HEAD count',
    );
    assert.ok(head.ok || head.status === 403, name + ' HEAD status');
    surfaceCalls += 2;
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      const insert = { ...row };
      // A separate key exercises INSERT independently from uniqueness of the protected row.
      if (method === 'POST') insert.id = randomUUID();
      const result = await apiJson(
        stack,
        method === 'POST' ? `/rest/v1/${name}?select=id` : path,
        role,
        {
          method,
          ...(method === 'DELETE'
            ? {}
            : {
                body: JSON.stringify(
                  method === 'PATCH' ? { id: row.id } : insert,
                ),
              }),
        },
      );
      const refused =
        cleanDenial(result) ||
        (method === 'PUT' &&
          result.status === 405 &&
          result.body.code === '0A000');
      assert.ok(
        refused,
        `${name} ${actor} ${method} returned ${result.status} ${result.body?.code ?? ''}`,
      );
      surfaceCalls++;
    }
    const merge = await apiJson(
      stack,
      `/rest/v1/${name}?select=id&on_conflict=id`,
      role,
      {
        method: 'POST',
        body: JSON.stringify(row),
        headers: {
          prefer: 'resolution=merge-duplicates,return=representation',
        },
      },
    );
    assert.ok(
      cleanDenial(merge) ||
        (merge.status === 405 && merge.body.code === '0A000'),
      name + ' merge upsert denied',
    );
    surfaceCalls++;
  }
}
for (const { name } of tables.filter((table) => table.schema === 'private')) {
  for (const actor of ['clientA', 'barberA']) {
    for (const method of dataMethods) {
      const path = '/rest/v1/' + name;
      const headers =
        method === 'GET' || method === 'HEAD'
          ? { 'Accept-Profile': 'private' }
          : { 'Content-Profile': 'private' };
      const response = await apiRequest(stack, path, tokens[actor], {
        method,
        headers,
        ...(['POST', 'PATCH', 'PUT'].includes(method) ? { body: '{}' } : {}),
      });
      assert.equal(response.status, 406, name + ' private schema ' + method);
      if (method !== 'HEAD')
        assert.equal((await response.json()).code, 'PGRST106', name);
      surfaceCalls++;
    }
  }
}
console.log(
  `PASS ${surfaceCalls} direct Data API checks across ${tables.length} RLS tables and both public views.`,
);

const booking = rows.bookings.id;
const barber = users.barberB;
const category = rows.service_categories.id;
const payment = rows.payments.id;
const dispute = rows.disputes.id;
const review = rows.reviews.id;
const absent = randomUUID();
const rpc = (name, token, input) =>
  apiJson(stack, '/rest/v1/rpc/' + name, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });
const edge = (name, token, input) =>
  apiJson(stack, '/functions/v1/' + name, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });

// Exercise the owner projections as well as the underlying RLS tables.
const requestId = rows.booking_requests.id;
const protectedIds = [
  booking,
  requestId,
  payment,
  dispute,
  review,
  rows.client_addresses.id,
  rows.barber_earnings.id,
  rows.payout_batch_items.id,
];
const clientReads = [
  ['get_client_booking_request', { p_request_id: requestId }],
  ['get_client_booking', { p_booking_id: booking, p_include_completion: true }],
  ['get_own_review_publication', { p_booking_id: booking }],
  ['list_client_booking_updates', {}],
  ...['active', 'upcoming', 'past'].map((p_segment) => [
    'list_client_bookings',
    { p_segment },
  ]),
];
const barberReads = [
  ['get_barber_booking_status', { p_booking_id: booking }],
  [
    'get_barber_booking',
    {
      p_booking_id: booking,
      p_include_client: true,
      p_include_travel_actions: true,
      p_include_completion: true,
    },
  ],
  ['list_barber_booking_requests', { p_request_id: requestId }],
  ['get_barber_request_inbox_page', {}],
  ['get_barber_earnings', {}],
  ['get_payout_status', { p_barber_id: barber }],
  ['list_barber_gallery', { p_barber_id: barber, p_owner: true }],
  ...['active', 'upcoming', 'past'].map((p_segment) => [
    'list_barber_bookings',
    { p_segment },
  ]),
];
let projectionCalls = 0;
for (const [reads, actors] of [
  [clientReads, ['clientA', 'barberA']],
  [barberReads, ['barberA', 'clientA']],
]) {
  for (const [fn, input] of reads) {
    for (const actor of actors) {
      const result = await rpc(fn, tokens[actor], input);
      assert.ok([200, 403, 404].includes(result.status), fn + ' owner scope');
      const body = JSON.stringify(result.body);
      assert.ok(
        protectedIds.every((id) => !body.includes(id)),
        fn + ' disclosed an unrelated record',
      );
      projectionCalls++;
    }
  }
}
for (const actor of ['clientA', 'barberA']) {
  const response = await edge('read-client-bookings', tokens[actor], {
    bookingId: booking,
  });
  assert.ok(
    [403, 404].includes(response.status),
    'Foreign booking cannot be read through the Edge route.',
  );
  assert.ok(
    protectedIds.every((id) => !JSON.stringify(response.body).includes(id)),
  );
  projectionCalls++;
}
console.log(
  `PASS ${projectionCalls} direct checks of owner-scoped application reads.`,
);

const adminRpc = {
  admin_dashboard_session: [
    { p_operation: 'open' },
    { p_operation: 'check' },
    { p_operation: 'close' },
  ],
  admin_view_platform_analytics: [{}],
  get_latest_dispute_notice: [{}],
  get_latest_payout_attention_notice: [{}],
  admin_list_clients: [{}],
  admin_read_client_detail: [{ p_client_id: users.clientB }],
  admin_list_barbers: [{}],
  admin_read_barber_detail: [{ p_barber_id: barber }],
  admin_list_bookings: [{}],
  admin_get_booking_detail: [{ p_booking_id: booking }],
  admin_override_booking_status: [
    {
      p_booking_id: booking,
      p_to_status: 'completed',
      p_reason: 'Synthetic regression',
    },
  ],
  admin_booking_cancellation_impact: [{ p_booking_id: booking }],
  admin_list_disputes: [{}],
  admin_get_dispute_detail: [{ p_dispute_id: dispute }],
  admin_dispute_resolution_context: [{ p_dispute_id: dispute }],
  admin_list_financial_records: [
    { p_kind: 'payments' },
    { p_kind: 'earnings' },
  ],
  admin_get_financial_record: [
    { p_kind: 'payment', p_reference: payment },
    { p_kind: 'refund', p_reference: absent },
    { p_kind: 'earning', p_reference: rows.barber_earnings.id },
  ],
  admin_list_payout_batches: [{}],
  admin_list_payout_attention: [{}],
  admin_get_payout_record: [
    { p_kind: 'batch', p_reference: rows.payout_batches.id },
    { p_kind: 'item', p_reference: rows.payout_batch_items.id },
    { p_kind: 'hold', p_reference: barber },
  ],
  admin_list_service_categories: [{}],
  admin_get_service_category: [{ p_id: category }],
  admin_service_category_impact: [{ p_id: category }],
  admin_list_reviews: [{}],
  admin_preview_review_visibility: [{ p_review_id: review }],
  admin_confirm_review_visibility: [
    {
      p_review_id: review,
      p_visible: false,
      p_reason: 'Synthetic review',
      p_expected: {},
    },
  ],
  admin_barber_reliability_context: [{ p_barber_id: barber }],
  authorize_admin_financial_operation: [
    {
      p_intent: {
        bookingId: booking,
        refundCents: 4500,
        reviewedRefundedCents: 0,
        reason: 'Synthetic regression',
      },
    },
  ],
  claim_admin_financial_operations: [{ p_operation_id: absent }],
  finish_admin_financial_operation: [
    { p_operation_id: absent, p_claim_id: absent, p_fact: {} },
  ],
  apply_barber_reliability_admin: [
    {
      p_admin: users.admin,
      p_barber: barber,
      p_to_level: 'watch',
      p_reason: 'Synthetic regression',
      p_correction: null,
    },
  ],
  update_review_admin_visibility: [
    { p_review_id: review, p_visible: false, p_reason: 'Synthetic regression' },
  ],
  open_booking_dispute: [
    {
      p_booking_id: booking,
      p_reason_category: 'service_not_provided',
      p_description: 'Foreign booking fixture',
    },
  ],
};
const definedAdmin = JSON.parse(
  sql(`select json_agg(distinct p.proname order by p.proname)
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
  and (p.proname like 'admin\\_%' or p.proname in ('get_latest_dispute_notice','get_latest_payout_attention_notice'))`),
);
assert.deepEqual(
  definedAdmin,
  Object.keys(adminRpc)
    .filter(
      (name) => name.startsWith('admin_') || name.startsWith('get_latest_'),
    )
    .sort(),
);

const adminEdge = {
  'create-service-category': {
    slug: 'regression-category',
    displayName: 'QA Haircut',
    description: 'Synthetic',
    displayOrder: 1,
    minPriceCents: 2000,
    maxPriceCents: 15000,
  },
  'update-service-category': {
    categoryId: category,
    displayName: 'QA other haircut',
  },
  'archive-service-category': { categoryId: category },
  'admin-update-barber-status': {
    barberId: barber,
    toLevel: 'watch',
    reason: 'Synthetic regression',
  },
  'admin-update-reliability-state': {
    barberId: barber,
    toLevel: 'watch',
    reason: 'Synthetic regression',
  },
  'admin-issue-refund': {
    bookingId: booking,
    refundCents: 4500,
    reviewedRefundedCents: 0,
    reason: 'Synthetic regression',
  },
  'admin-resolve-dispute': {
    disputeId: dispute,
    outcome: 'resolved_client_refund',
    reviewedRefundedCents: 0,
    reason: 'Synthetic regression',
  },
  'update-review-admin-visibility': {
    reviewId: review,
    visible: false,
    reason: 'Synthetic regression',
  },
  'open-dispute': {
    bookingId: booking,
    reasonCategory: 'service_not_provided',
    description: 'Foreign booking fixture',
  },
  'queue-payout-batch': {},
  'process-payout-batch': {},
};
const before = sql(`select jsonb_build_array(
  (select status from public.bookings where id=${q(booking)}),
  (select count(*) from public.audit_logs where entity_id in (${q(booking)},${q(dispute)},${q(review)},${q(barber)},${q(category)})),
  (select count(*) from private.admin_financial_operations),
  (select count(*) from public.service_categories),
  (select count(*) from public.payout_batches)
)`);
let roleCalls = 0;
for (const actor of [...subjects, 'signedOut']) {
  const token = tokens[actor];
  for (const [fn, inputs] of Object.entries(adminRpc)) {
    for (const input of inputs) {
      const result = await rpc(fn, token, input);
      if (fn === 'admin_dashboard_session' && result.status === 200)
        assertRawBody(
          result.body,
          { status: token ? 'forbidden' : 'expired' },
          fn + ' raw gate',
        );
      else {
        assert.equal(result.status, token ? 403 : 401, `${actor} ${fn}`);
        assert.equal(
          result.body.code,
          '42501',
          fn + ' SQL authorization failure',
        );
        assert.equal(result.body.details, null, fn + ' no protected details');
        assert.equal(result.body.hint, null, fn + ' no protected hints');
      }
      roleCalls++;
    }
  }
  for (const [fn, input] of Object.entries(adminEdge)) {
    const result = await edge(fn, token, input);
    assert.equal(result.status, token ? 403 : 401, `${actor} ${fn}`);
    if (!token && result.body.msg) {
      assert.ok(
        [
          'Error: Missing authorization header',
          "Error: Auth header is not 'Bearer {token}'",
        ].includes(result.body.msg),
        fn + ' gateway denial',
      );
      assert.deepEqual(
        Object.keys(result.body),
        ['msg'],
        fn + ' contains no protected data',
      );
    } else {
      assert.ok(
        ['unauthenticated', 'unauthorized', 'forbidden'].includes(
          result.body.error,
        ),
        fn + ' error envelope',
      );
      assert.deepEqual(
        Object.keys(result.body),
        ['error'],
        fn + ' contains no protected data',
      );
    }
    roleCalls++;
  }
}
assert.equal(
  sql(`select jsonb_build_array(
  (select status from public.bookings where id=${q(booking)}),
  (select count(*) from public.audit_logs where entity_id in (${q(booking)},${q(dispute)},${q(review)},${q(barber)},${q(category)})),
  (select count(*) from private.admin_financial_operations),
  (select count(*) from public.service_categories),
  (select count(*) from public.payout_batches)
)`),
  before,
  'Denied operations leave no effects.',
);
assert.equal(
  (
    await rpc('admin_get_booking_detail', tokens.admin, {
      p_booking_id: booking,
    })
  ).status,
  403,
);
assertRawBody(
  (await rpc('admin_dashboard_session', tokens.admin, { p_operation: 'open' }))
    .body,
  { status: 'active', userId: users.admin },
  'Admin session control',
);
assert.equal(
  (
    await rpc('admin_get_booking_detail', tokens.admin, {
      p_booking_id: booking,
    })
  ).status,
  200,
);
assertRawBody(
  (await rpc('admin_dashboard_session', tokens.admin, { p_operation: 'close' }))
    .body,
  { status: 'expired' },
  'Closed admin session',
);
assert.equal(
  (
    await rpc('admin_get_booking_detail', tokens.admin, {
      p_booking_id: booking,
    })
  ).status,
  403,
);
console.log(
  `PASS ${roleCalls} direct admin and operator authorization checks plus active, unopened and closed session controls.`,
);
