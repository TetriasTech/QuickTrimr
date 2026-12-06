import { USER_ROLE_VALUE } from '@quicktrimr/shared';

import type { ContractName } from './contracts/index.ts';
import type { UserRole } from '@quicktrimr/shared';

export type ContractErrorCase = {
  readonly status: number;
  readonly code: string;
  readonly condition: string;
};
const error = (
  status: number,
  code: string,
  condition: string,
): ContractErrorCase => ({ status, code, condition });
const validation = error(
  422,
  'validation_failed',
  'Malformed input or server-side business validation failed; fields identifies invalid inputs.',
);
const forbidden = error(
  403,
  'forbidden',
  'Caller lacks the required role, ownership or internal-service permission.',
);
const unavailable = error(
  502,
  'stripe_unavailable',
  'Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying.',
);
const notFound = error(
  404,
  'not_found',
  'Requested entity is missing or not accessible; never expose another user’s record.',
);
const transition = error(
  409,
  'invalid_status_transition',
  'Current server-owned state does not permit the requested action.',
);
const pending = error(
  409,
  'request_not_pending',
  'Request was already accepted, declined, cancelled or expired.',
);
const barberUnavailable = error(
  409,
  'barber_unavailable',
  'Current onboarding, reliability, cooldown or availability state prevents this action.',
);
const stripeErrors = [unavailable];
const c = USER_ROLE_VALUE.CLIENT;
const b = USER_ROLE_VALUE.BARBER;
const a = USER_ROLE_VALUE.ADMIN;
function user(
  owner: string,
  roles: readonly UserRole[],
  rules: readonly string[],
  notes: string,
  errors: readonly ContractErrorCase[] = [],
) {
  return {
    caller: 'user' as const,
    owner,
    roles,
    rules,
    notes,
    errors: [
      error(401, 'unauthenticated', 'Missing or invalid verified user JWT.'),
      forbidden,
      validation,
      error(
        500,
        'internal_error',
        'Unexpected failure; safe error only, no internals or provider payload.',
      ),
      ...errors,
    ],
  };
}
function server(
  owner: string,
  rules: readonly string[],
  notes: string,
  errors: readonly ContractErrorCase[] = [],
) {
  return {
    caller: 'server' as const,
    owner,
    roles: [] as readonly UserRole[],
    rules,
    notes,
    errors: [
      forbidden,
      validation,
      notFound,
      error(
        500,
        'internal_error',
        'Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects.',
      ),
      ...errors,
    ],
  };
}
const workerNotes =
  'Internal authenticated worker/service only, never a mobile/admin mutation endpoint. Recheck authoritative state and server-derived deadlines at execution; early/stale/duplicate work must not overwrite newer state. Applied=false reports a no-op, not a failed effect. Persist history/audit and recover dropped work; fixtures prove none of that enforcement.';
const moneyNotes =
  'Internal service only after the owning workflow has authorized the action. Derive amount, operation identity and deterministic idempotency key from persisted snapshots/work; never trust body amounts. No lock across Stripe. Unknown provider outcomes require reconciliation, not a fresh operation.';
const reliabilityNotes =
  'Admin only. Same operation under both inventory names (RULE-ADMIN-BARBER-STATUS-ALIAS). P3-T12 provides the backend operation and P5-T13 owns the operator UI. A reason is required and each decision appends to the event and audit logs. When correcting an offence, toLevel confirms the resulting server-calculated level. A correction preserves a human suspension until explicit reinstatement. A direct non-suspended override expires on the next qualifying offence, correction or automatic level change. Enforce current review threshold plus explicit reasoned approval for cancellation-policy suspension, and human reinstatement; no manual Connect verification override, booking cancellation or earnings confiscation.';
const reliability = user(
  'P5-T13',
  [a],
  [
    'RULE-ADMIN-BARBER-STATUS-ALIAS',
    'RULE-RELY-05',
    'RULE-RELY-06',
    'RULE-RELY-07',
    'ADR-013',
  ],
  reliabilityNotes,
  [
    notFound,
    error(
      409,
      'reliability_changed',
      'The resulting level after correction differs from the reviewed level. Reload standing before confirming.',
    ),
    error(
      409,
      'suspension_not_eligible',
      'Cancellation-policy suspension has not met the configured current review threshold; a review flag alone is not approval.',
    ),
  ],
);

export const CONTRACT_DETAILS = {
  'get-public-barber-profile': user(
    'P1-T12',
    [c],
    [
      'RULE-ONBOARD-05',
      'RULE-ONBOARD-04',
      'RULE-DISCOVERY-04',
      'RULE-DISCOVERY-05',
      'RULE-BARBER-PHOTO-01',
      'CFG-BARBER-PHOTO-LIMITS',
      'RULE-REVIEW-04',
    ],
    'Client-only read of the P1-T06 public projection; current Connect gate required. Missing/incomplete/ineligible targets return profile:null. Active services are keyset-paged in catalogue order. Optional serviceCategoryId returns the current selectedService independently of that page (null if archived/unlisted), preserving price consistency for unchanged data without a route amount (P2-T06). Photo links expire using the existing photo config. Null/zero ratings are honest Phase 1 placeholders, not a client-written score. No discovery or booking eligibility is granted.',
  ),
  'create-or-sync-profile': user(
    'P1-T03',
    [c, b],
    ['RULE-ONBOARD-01', 'ADR-001'],
    'Verified JWT supplies identity. Role is only a permitted signup-journey choice, never an admin grant or a way to change an existing role; repeated sync returns the existing profile.',
  ),
  'complete-client-profile': user(
    'P1-T04',
    [c],
    ['RULE-ONBOARD-02', 'ADR-001', 'ADR-005'],
    'Own profile only. Accept Australian mobile numbers in domestic or international form and store +61 format. An optional attachAvatar flag links the caller’s existing upload from private storage. Onboarding is complete only when required profile information AND an active address exist; the success fixture assumes the address already exists. Verification status is unchanged.',
  ),
  'manage-client-addresses': user(
    'P1-T05',
    [c],
    ['RULE-ADDRESS-01', 'RULE-ADDRESS-02', 'RULE-ONBOARD-02', 'ADR-001'],
    'Own saved addresses only. List active addresses, search directory candidates, or suggest nearby candidates with explicit device consent. The server resolves each saved point against the Australian directory. Write success returns server-owned onboarding state.',
    [
      notFound,
      error(409, 'address_archived', 'An archived address cannot be edited.'),
    ],
  ),
  'complete-barber-profile': user(
    'P1-T06',
    [b],
    [
      'RULE-ONBOARD-03',
      'RULE-ONBOARD-05',
      'RULE-DISCOVERY-05',
      'RULE-BARBER-SERVICE-AREA-01',
      'RULE-BARBER-PHOTO-01',
    ],
    'POST saves the authenticated barber’s profile. Supply a selected G-NAF directory ID, both confirmed GPS coordinates, or no new centre for an existing profile. Service radius is 1–50 km inclusive. The response returns an ABS SAL area and the owner’s radius without the private centre or storage key. GET returns { profile: null } before setup, then { profile } with a fresh signed photo link. POST /search with { query } returns { candidates } from G-NAF. POST /photo accepts JPEG bytes with Content-Type image/jpeg and returns { photoId } for the next save. The photo ID is scoped to the verified owner. Connect and service pricing determine later publication.',
  ),
  'create-stripe-connect-onboarding-link': user(
    'P1-T07',
    [b],
    ['RULE-ONBOARD-04', 'RULE-PAY-10'],
    'Own account only. Return/refresh destinations are server-configured, never arbitrary body URLs. The URL is short-lived; do not log it or expose a Stripe account id.',
    [
      error(
        409,
        'onboarding_complete',
        'Onboarding is already verified; refresh status rather than retrying a new link.',
      ),
      error(
        409,
        'stripe_account_reconciliation_required',
        'An earlier account creation must be reconciled before retrying.',
      ),
      error(
        502,
        'stripe_configuration_unsupported',
        'The account or sandbox does not support the required payout controls.',
      ),
      ...stripeErrors,
    ],
  ),
  'refresh-stripe-connect-status': user(
    'P1-T09',
    [b],
    ['RULE-ONBOARD-04', 'RULE-CONNECT-STATUS-01', 'RULE-PAY-07'],
    'Own account only. Map current provider state using RULE-CONNECT-STATUS-01. Read both merchant and recipient capabilities and preserve the charges/payouts gates. An unlinked barber receives not_started with false flags. Never accept a client-selected status, Stripe account ID or identity documents.',
    [
      error(
        409,
        'stripe_refresh_in_progress',
        'Another refresh holds the account lease; retry after it completes.',
      ),
      ...stripeErrors,
    ],
  ),
  'create-service-category': user(
    'P1-T10',
    [a],
    ['RULE-SERVICE-01', 'RULE-SERVICE-03'],
    'Audited admin mutation. Slug is stable; max price must exceed min. Values are integer cents, not a new launch catalogue or default pricing decision.',
    [error(409, 'slug_exists', 'The slug is already assigned to a category.')],
  ),
  'update-service-category': user(
    'P1-T10',
    [a],
    ['RULE-SERVICE-03', 'RULE-SERVICE-04', 'RULE-SERVICE-06'],
    'Update a category without changing booking snapshots. Slug is not an update input. Reject bounds excluding active barber prices; archived services do not block. Omitted description is preserved.',
    [
      notFound,
      error(
        409,
        'slug_immutable',
        'An attempt was made to change the category’s stable slug.',
      ),
      error(
        409,
        'category_price_conflict',
        'The proposed range would exclude an active barber price; correct the affected active prices first.',
      ),
    ],
  ),
  'archive-service-category': user(
    'P1-T10',
    [a],
    ['RULE-SERVICE-03', 'RULE-SERVICE-04'],
    'Archive, never hard-delete. Repeated archive returns the existing archive timestamp; historical bookings retain snapshots.',
    [notFound],
  ),
  'upsert-barber-service': user(
    'P1-T11',
    [b],
    [
      'RULE-SERVICE-02',
      'RULE-SERVICE-03',
      'RULE-SERVICE-04',
      'RULE-SERVICE-05',
      'RULE-SERVICE-06',
      'ADR-013',
    ],
    'Own service only, keyed by the verified barber and category. Reuse the service ID on reactivation; enabled=false archives. Server checks current category bounds atomically; booking snapshots never change. Actual mutations append previous/new audit values.',
    [error(404, 'category_unavailable', 'Category missing or archived.')],
  ),
  'archive-barber-service': user(
    'P1-T11',
    [b],
    ['RULE-SERVICE-04'],
    'Own service only; foreign and unknown IDs return not_found. Idempotent archive preserves history, service identity and booking snapshots; append one audit for the actual change.',
    [notFound],
  ),
  'start-available-now-session': user(
    'P2-T01',
    [b],
    ['RULE-AVAIL-01', 'RULE-AVAIL-02', 'RULE-AVAIL-08', 'RULE-RELY-06'],
    'Own session only. Recheck onboarding and current reliability under a parent-row lock. Atomically replace any prior active session. Session bounds come from CFG-AVAIL-SESSION-RADIUS-KM and CFG-AVAIL-SESSION-MAX-HOURS. RULE-AVAIL-05 is enforced at acceptance by P2-T12. GET on the same route is the P2-T02 owner-only state/config read (no query parameters), validated by ownAvailableNowStateSchema. Manual directoryId input resolves on the server.',
    [
      error(
        403,
        'onboarding_incomplete',
        'Barber is not yet eligible to publish availability.',
      ),
      barberUnavailable,
    ],
  ),
  'update-available-now-session': user(
    'P2-T01',
    [b],
    ['RULE-AVAIL-02', 'RULE-AVAIL-08', 'RULE-RELY-06'],
    'Own active session only; validate future available-until and current eligibility server-side, never infer eligibility from body state. A manual directoryId resolves server-side; keepLocation=true preserves the own stored point. Location variants are mutually exclusive.',
    [
      notFound,
      transition,
      barberUnavailable,
      error(
        403,
        'onboarding_incomplete',
        'Barber is not yet eligible to publish availability.',
      ),
    ],
  ),
  'stop-available-now-session': user(
    'P2-T01',
    [b],
    ['RULE-AVAIL-03'],
    'Own session only. Does not cancel an accepted booking; response is the manually-disabled session projection.',
    [notFound, transition],
  ),
  'get-discovery-filters': user(
    'P2-T05',
    [c],
    ['ADR-003', 'RULE-SCHED-04', 'RULE-DISCOVERY-06', 'RULE-DISCOVERY-07'],
    'Verified client only; public scheduling/discovery bounds, map refresh cadence and server time. Optional own active address resolves to label/point; unknown, foreign and archived IDs get the same field-level rejection. No unrelated configuration or address/contact data.',
  ),
  'search-available-now-barbers': user(
    'P2-T04',
    [c],
    ['RULE-DISCOVERY-01', 'RULE-DISCOVERY-05', 'RULE-RELY-06', 'RULE-SCHED-04'],
    'Supports Available Now and Scheduled branches. Input is the client’s service-address search point, not barber location. PostGIS filtering, configured radius/pagination bounds and SAL projection are server-side. Results expose only SAL mapPoint and distanceBand, never precise barber location, contact, address or Stripe identifiers. Empty result is 200, not an error.',
  ),
  'auto-disable-unresponsive-barber': server(
    'P2-T03',
    ['ADR-011', 'RULE-AVAIL-03', 'RULE-RELY-06'],
    `${workerNotes} Consecutive misses disable a session, not a reliability offence.`,
  ),
  'create-booking-request': user(
    'P2-T08',
    [c],
    [
      'RULE-REQUEST-01',
      'RULE-REQUEST-02',
      'RULE-REQUEST-03',
      'RULE-SCHED-04',
      'RULE-RELY-06',
    ],
    'Own address and an eligible barber/service. Snapshot prices/commission/config server-side; no client id, amount, status, deadline or idempotency key. P3-T06 later wires authorization before leaving a request pending.',
    [
      error(
        409,
        'active_request_exists',
        'Client already has an active pending Available Now request.',
      ),
      error(
        409,
        'duplicate_request_intent',
        'Duplicate submission must reuse the original request, not create another.',
      ),
      error(
        409,
        'review_changed',
        'The reviewed price, address or terms changed. Reload review before resubmitting.',
      ),
      barberUnavailable,
    ],
  ),
  'accept-booking-request': user(
    'P2-T12',
    [b],
    ['RULE-REQUEST-05', 'RULE-AVAIL-05', 'RULE-PAY-05', 'RULE-RELY-06'],
    'Target barber only. First valid acceptance with a verified hold wins. Return paid_confirmed after verified capture, or accepted_pending_payment while capture or recovery is unresolved.',
    [
      pending,
      error(
        409,
        'active_job_exists',
        'Barber already has an active Available Now job.',
      ),
      barberUnavailable,
    ],
  ),
  'decline-booking-request': user(
    'P2-T13',
    [b],
    ['RULE-REQUEST-05', 'RULE-REQUEST-06', 'RULE-REQUEST-07'],
    'Only the addressed barber can decline a pending, unexpired request. The optional reason must be too_far, unavailable, service_unavailable or other. Only the internal audit records the code. P3-T06 adds hold cancellation.',
    [pending],
  ),
  'cancel-booking-request': user(
    'P3-T07',
    [c],
    ['RULE-CANCEL-01', 'RULE-REQUEST-06'],
    'Request owner only before acceptance. Cancel the uncaptured hold, not a refund of captured money; persisted state decides eligibility.',
    [pending, unavailable],
  ),
  'expire-booking-request': server(
    'P2-T15',
    ['ADR-011', 'RULE-AVAIL-06', 'RULE-SCHED-02', 'RULE-REQUEST-06'],
    `${workerNotes} Acceptance that already committed must not be overwritten. P3-T06 wires hold cancellation.`,
  ),
  'create-payment-authorisation': user(
    'P3-T01',
    [c],
    ['ADR-006', 'RULE-PAY-01', 'RULE-PAY-02', 'RULE-PAY-04', 'RULE-PAY-14'],
    'Owner only. Prepare returns the request-bound intent client secret with Cache-Control: no-store. Verify reads Stripe and publishes the request after confirming the hold. With recovery=true, use the same accepted booking and price within the approved payment recovery window.',
    [
      error(402, 'card_declined', 'Provider declines the authorization.'),
      error(
        402,
        'insufficient_funds',
        'Insufficient funds; distinct safe error, not an arbitrary raw decline payload.',
      ),
      error(
        402,
        'authentication_required',
        'Customer authentication is required through the owning SDK flow; never log a client secret.',
      ),
      error(
        409,
        'request_not_pending',
        'The request can no longer be authorised.',
      ),
      error(
        409,
        'payment_method_required',
        'The SDK must collect or verify the card.',
      ),
      error(
        409,
        'payment_reconciliation_pending',
        'The server is verifying the existing capture before a new payment can start.',
      ),
      error(
        409,
        'authorisation_window_unavailable',
        'The original hold could not cover the request.',
      ),
      unavailable,
    ],
  ),
  'capture-authorised-payment': server(
    'P3-T02',
    ['RULE-PAY-03', 'RULE-PAY-04', 'RULE-PAY-05', 'RULE-PAY-09', 'RULE-PAY-15'],
    `${moneyNotes} Capture only after valid acceptance. A verified outcome writes one in-app notice for both booking participants. Uncertain outcomes remain pending and are reconciled against Stripe. A successful duplicate returns the same captured record with idempotent=true.`,
    [
      error(
        402,
        'capture_failed',
        'Capture failed; no paid confirmation. Read authoritative booking/payment state.',
      ),
      error(
        409,
        'authorisation_expired',
        'The authorization is expired; client must re-authorize.',
      ),
      transition,
      unavailable,
    ],
  ),
  'cancel-payment-authorisation': server(
    'P3-T06',
    ['RULE-REQUEST-06', 'RULE-PAY-04'],
    `${moneyNotes} Cancels an uncaptured hold, never refunds a captured charge. An already-cancelled hold returns the same result idempotently.`,
    [transition, unavailable],
  ),
  'create-refund': server(
    'P3-T07',
    ['RULE-CANCEL-07', 'RULE-PAY-11', 'RULE-PAY-04', 'RULE-ADMIN-03'],
    `${moneyNotes} operationId references an already authorized persisted cancellation/admin refund operation, not a client-selected amount or a mandated new table. Apply the appropriate cancellation or service-refund allocation, never both.`,
    [
      error(
        409,
        'refund_not_eligible',
        'Persisted operation is not authorized or the remaining captured amount does not permit it.',
      ),
      unavailable,
    ],
  ),
  'stripe-webhook': {
    caller: 'stripe' as const,
    owner: 'P1-T09 / P3-T03',
    roles: [] as readonly UserRole[],
    rules: ['RULE-PAY-07', 'RULE-PAY-06', 'RULE-PAY-10', 'RULE-PAY-16'],
    notes:
      'Provider ingress. Verify Stripe-Signature against ORIGINAL RAW BYTES before JSON decoding or any write. Financial events acknowledge only after the minimal receipt commits; an authenticated background sweep reconciles current provider objects. Snapshot account.updated and Accounts v2 account, capability, requirements and closure events retain their verified refresh path. Duplicate and unrecognised events acknowledge 200. A required receipt or Connect refresh failure returns processing_failed. Personal provider fields and raw payloads are never persisted or logged.',
    errors: [
      error(
        400,
        'invalid_signature',
        'Missing or invalid provider signature; no event parsing or data write.',
      ),
      error(400, 'invalid_event', 'Verified event cannot be decoded safely.'),
      error(
        403,
        'sandbox_events_only',
        'Live provider events are excluded from this build.',
      ),
      error(
        500,
        'processing_failed',
        'Verified event processing failed; no false acknowledgement of a required durable effect.',
      ),
    ],
  },
  'mark-on-the-way': user(
    'P4-T03',
    [b],
    ['RULE-ETA-06', 'RULE-ETA-07', 'ADR-010'],
    'Assigned barber only. Accepted booking and verified capture required. Scheduled bookings use the configured barber service window. Accepts the booking ID and returns ETA unavailable without collecting location.',
    [
      error(
        404,
        'booking_not_found',
        'Booking is missing or belongs to another barber.',
      ),
      transition,
      error(
        409,
        'already_on_the_way',
        'Booking is already on the way; no duplicate history, audit or notification event.',
      ),
    ],
  ),
  'update-eta': user(
    'P4-T05',
    [b],
    [
      'RULE-ETA-02',
      'RULE-ETA-03',
      'RULE-ETA-04',
      'RULE-ETA-05',
      'RULE-ETA-09',
      'RULE-ETA-10',
    ],
    'Assigned barber only. Start or prepare requests obtain a single-use foreground sampling permit when due. Sample uses private destination and server-side Google Routes. Fresh ETA has calculation and expiry timestamps and is delivered without replay. Pause stops this foreground session; stop revokes sharing. Neither coordinates nor duration are persisted.',
    [notFound, transition],
  ),
  'mark-arrived': user(
    'P4-T04',
    [b],
    ['ADR-010', 'ADR-013', 'RULE-ETA-08'],
    'Assigned barber only, from on_the_way with verified captured payment and no open dispute or payment review hold. Accepts the booking ID without location. Writes status history and audit atomically.',
    [
      error(
        404,
        'booking_not_found',
        'Booking is missing or belongs to another barber.',
      ),
      transition,
    ],
  ),
  'mark-job-complete-by-barber': user(
    'P4-T07',
    [b],
    [
      'RULE-COMPLETE-01',
      'RULE-COMPLETE-02',
      'RULE-EARN-02',
      'RULE-EARN-03',
      'RULE-ETA-04',
      'RULE-NOTIF-03',
    ],
    'Assigned barber on an accepted paid_confirmed, on_the_way or arrived booking with verified capture and a pending earning. Records the configured server-side response deadline and a client notification intent and revokes ETA. An eligible repeat returns the original deadline.',
    [
      error(
        404,
        'booking_not_found',
        'Booking is missing or belongs to another barber.',
      ),
      transition,
    ],
  ),
  'confirm-job-complete-by-client': user(
    'P4-T09',
    [c],
    [
      'RULE-COMPLETE-02',
      'RULE-COMPLETE-03',
      'RULE-COMPLETE-06',
      'RULE-EARN-02',
      'RULE-EARN-03',
    ],
    'Booking client only. Confirm a paid booking before the barber, or confirm in either response stage strictly before the saved deadline. Completion and earning release are atomic. Repeating an applied client confirmation returns its original receipt.',
    [
      error(
        404,
        'booking_not_found',
        'Booking is missing or belongs to another client.',
      ),
      error(
        409,
        'already_completed',
        'A different actor already completed the booking.',
      ),
      error(409, 'dispute_open', 'An open dispute prevents earning release.'),
      error(
        409,
        'response_window_closed',
        'The server has reached the persisted response deadline.',
      ),
      transition,
    ],
  ),
  'open-dispute': user(
    'P4-T09 / P4-T12',
    [c, a],
    [
      'RULE-DISPUTE-01',
      'RULE-DISPUTE-02',
      'RULE-DISPUTE-07',
      'RULE-DISPUTE-08',
      'RULE-COMPLETE-06',
      'RULE-EARN-03',
    ],
    'The booking client can submit within either server response window. A verified admin with an active dashboard session may open an operational dispute on an eligible fully captured booking while its earning remains pending, including outside the client window. The server writes one active dispute, its audit history and a durable admin notice atomically. Reason category and description are stored as trimmed text.',
    [
      error(
        409,
        'dispute_already_open',
        'An open dispute already exists for this booking.',
      ),
      error(
        409,
        'dispute_window_closed',
        'Client’s configured dispute window has closed.',
      ),
      transition,
    ],
  ),
  'auto-complete-after-barber-complete-timeout': server(
    'P4-T11',
    ['ADR-011', 'RULE-COMPLETE-02', 'RULE-EARN-03'],
    workerNotes,
    [
      transition,
      error(409, 'dispute_open', 'An open dispute prevents release.'),
    ],
  ),
  'send-final-completion-prompt': server(
    'P4-T11',
    ['ADR-011', 'RULE-COMPLETE-04', 'RULE-COMPLETE-09', 'RULE-COMPLETE-10'],
    `${workerNotes} Publish the in-app warning and a durable push intent together. Preserve the full configured response window from the publication, including a delayed warning.`,
    [
      transition,
      error(
        409,
        'completion_timing_unavailable',
        'Verified timing evidence is missing.',
      ),
      error(
        409,
        'completion_payment_unavailable',
        'Current payment or earning state does not permit publication.',
      ),
    ],
  ),
  'auto-complete-after-final-prompt': server(
    'P4-T11',
    ['ADR-011', 'RULE-COMPLETE-04', 'RULE-COMPLETE-10', 'RULE-EARN-03'],
    `${workerNotes} Automatic release requires a matching immutable in-app publication and saved deadline.`,
    [
      transition,
      error(409, 'dispute_open', 'An open dispute prevents release.'),
    ],
  ),
  'cancel-booking': user(
    'P3-T07',
    [c, b],
    [
      'RULE-CANCEL-06',
      'RULE-CANCEL-07',
      'RULE-CANCEL-08',
      'RULE-CANCEL-09',
      'RULE-CANCEL-10',
      'RULE-RELY-06',
      'RULE-PAY-11',
    ],
    'Participating client or barber before paid booking completion begins. Send preview:true to review the saved client terms or the barber’s full refund and predicted standing. Send the returned review token to confirm. Barber review is rechecked atomically and the owner-only receipt records actual standing. The server rejects a changed consequence before recording cancellation. The result reports refundStatus separately. Pending and failed refunds hold inconvenience earnings.',
    [
      error(
        409,
        'booking_not_cancellable',
        'Server-owned booking is terminal or otherwise ineligible.',
      ),
      error(
        409,
        'review_changed',
        'The cancellation consequence changed. Reload the preview and confirm again.',
      ),
      unavailable,
    ],
  ),
  'create-barber-earning': server(
    'P3-T04',
    ['RULE-EARN-01', 'RULE-PAY-11', 'RULE-CANCEL-07'],
    'Create one pending earning in the verified capture transaction. A service replay by booking ID returns the full current record. Copy the booking snapshots and keep Stripe processing fees with QuickTrimr.',
    [error(401, 'unauthorized', 'Missing internal credential.'), transition],
  ),
  'release-barber-earning': server(
    'P3-T04',
    ['RULE-EARN-02', 'RULE-EARN-03'],
    'Release a pending earning using persisted completion, verified cancellation refund, or an eligible admin resolution. Record the first availability time and append an audit entry. A retry returns the existing status with applied=false.',
    [
      error(401, 'unauthorized', 'Missing internal credential.'),
      error(409, 'dispute_open', 'An open dispute prevents earning release.'),
      transition,
    ],
  ),
  'queue-payout-batch': server(
    'P3-T10',
    ['RULE-EARN-07', 'ADR-011'],
    'Service role only. Queue the oldest due registered run using its original Australia/Sydney cut-off and saved config. A repeat of a period reports its recorded queue receipt; the status in that receipt describes enqueueing. Empty runs are recorded and return batchId=null and zero totals. The body carries no date or amount.',
    [
      error(401, 'unauthorized', 'Missing internal credential.'),
      error(
        409,
        'payout_not_due',
        'No registered run has reached its scheduled cut-off.',
      ),
    ],
  ),
  'process-payout-batch': server(
    'P3-T11',
    [
      'RULE-EARN-05',
      'RULE-EARN-06',
      'RULE-EARN-07',
      'RULE-PAY-09',
      'CFG-PAYOUT-WORKER-OPERATIONS',
    ],
    `${moneyNotes} The protected /sweep invocation accepts an empty body and recovers the database's due periods and items. An explicit batch call processes eligible work for that batch only. Transfer success leaves earnings queued until Stripe confirms the mapped standard bank payout. Ambiguous attempts reconcile using durable references and metadata before any new provider request.`,
    [
      error(401, 'unauthorized', 'Missing internal credential.'),
      error(
        409,
        'payout_worker_not_configured',
        'No payout schedule is installed.',
      ),
      transition,
      unavailable,
    ],
  ),
  'mark-payout-batch-paid': server(
    'P3-T11',
    ['RULE-EARN-06', 'RULE-EARN-07', 'RULE-PAY-06'],
    `${moneyNotes} Reconciliation only: require verified provider confirmation that ALL mapped bank payout items are paid, not just transfers created. Later bank failures append a correction; never erase history.`,
    [
      error(
        409,
        'payout_not_settled',
        'At least one mapped bank payout has not been confirmed paid.',
      ),
      unavailable,
    ],
  ),
  'create-review': user(
    'P4-T14',
    [c],
    ['RULE-REVIEW-01', 'RULE-REVIEW-03', 'RULE-REVIEW-06', 'RULE-REVIEW-07'],
    'Booking client only, one review, half-star steps from 0.5 to 5, optional trimmed text, server-owned eligible outcome and configured review window.',
    [
      error(
        409,
        'review_already_exists',
        'A review already exists for this booking.',
      ),
      error(
        409,
        'booking_not_reviewable',
        'Server-owned outcome is not eligible for review.',
      ),
      error(
        409,
        'review_window_closed',
        'Configured review window has closed.',
      ),
    ],
  ),
  'update-review-admin-visibility': user(
    'P4-T14',
    [a],
    ['RULE-REVIEW-04', 'RULE-REVIEW-05', 'ADR-013'],
    'Requires an active admin dashboard session. Audited hide/unhide with a reason; recompute the public rating server-side.',
    [notFound],
  ),
  'read-client-bookings': user(
    'P4-T14',
    [c],
    ['RULE-CLIENT-BOOKING-VIEWS-01', 'RULE-REVIEW-02', 'RULE-REVIEW-06'],
    'Read the owned booking detail by bookingId or the bounded list by segment and optional cursor. Each item returns review eligibility, deadline and any existing review ID. Opt in with includeReviewDetails to receive the server evaluation time and the saved review on detail.',
    [notFound],
  ),
  'admin-list-bookings': user(
    'P5-T04',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-BOOKING-DIRECTORY',
      'CFG-ADMIN-BOOKING-READS',
    ],
    'The authenticated admin_list_bookings RPC verifies the dashboard session and audits every successful read. Search by exact booking or request reference. Dates filter booking creation with inclusive Sydney calendar boundaries or half-open timestamps. Use the returned cursor with the same filters.',
  ),
  'admin-get-booking-detail': user(
    'P5-T04',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-BOOKING-DETAIL',
      'CFG-ADMIN-BOOKING-READS',
      'ADR-010',
    ],
    'The authenticated admin_get_booking_detail RPC returns an audited booking summary and one bounded page from history, payments, disputes or refunds. History is oldest first and records system or human attribution. Provider references are limited to the mapped PaymentIntent and refund identifiers. Disputes return reference, status and category. completionOverrideDue reports whether the saved status, deadline and publication evidence allow attempting completion.',
    [notFound],
  ),
  'admin-override-booking-status': user(
    'P5-T05',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-BOOKING-OVERRIDE',
      'RULE-EARN-02',
      'RULE-EARN-03',
      'ADR-013',
    ],
    'The authenticated admin_override_booking_status RPC requires an active dashboard session and a nonblank reason. It accepts only overdue completion from completed_by_barber or completion_prompt_sent with its matching publication. Rechecks stored eligibility under the completion lock. Completion, earning release, history, audit receipt and notice commit together.',
    [
      notFound,
      error(
        409,
        'transition_not_allowed',
        'The requested transition is outside the approved matrix or the saved deadline or publication evidence is unmet.',
      ),
      error(
        409,
        'dispute_open',
        'An open or under-review dispute holds the earning.',
      ),
      error(
        409,
        'invalid_status_transition',
        'Stored payment or earning evidence does not permit completion.',
      ),
    ],
  ),
  'admin-list-disputes': user(
    'P5-T06',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-DISPUTE-QUEUE',
      'CFG-ADMIN-DISPUTE-READS',
      'RULE-EARN-03',
    ],
    'The authenticated admin_list_disputes RPC defaults to active cases oldest first. All lists active cases first, then closed cases newest first. Exact status filters retain their group order. The held amount is the recorded pending, unreleased earning for an active dispute. The server provides the evaluation time for age display. A continuation is scoped to its filter and sort group. Restart from the first page if it becomes stale. Successful reads are audited.',
  ),
  'admin-get-dispute-detail': user(
    'P5-T06',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-DISPUTE-DETAIL',
      'RULE-ADMIN-BOOKING-DETAIL',
      'ADR-013',
    ],
    'The authenticated admin_get_dispute_detail RPC reads the selected dispute report, participant display names and references, the latest payment and a bounded booking record section. It excludes contact, location and raw provider fields and audits only the verified actor, dispute reference and section.',
    [notFound],
  ),
  'admin-resolve-dispute': user(
    'P5-T07',
    [a],
    [
      'RULE-ADMIN-DISPUTE-SETTLEMENT',
      'RULE-ADMIN-REFUND-RECONCILIATION',
      'RULE-PAY-11',
      'RULE-REVIEW-06',
    ],
    'An active admin dashboard session is required. The reviewed refunded total is compared to the saved payment. Operational closure requires financialOutcome. A pending or uncertain refund returns HTTP 202 with operationId and refundStatus pending. Replay the same confirmation to read that operation. Replace a verified failed refund only by explicitly referencing its operationId.',
    [
      error(
        409,
        'dispute_already_resolved',
        'Dispute is already resolved; read authoritative state.',
      ),
      error(
        409,
        'refund_review_changed',
        'The saved refunded total changed. Review the current booking again.',
      ),
      error(
        409,
        'refund_not_eligible',
        'The captured payment or held earning is ineligible.',
      ),
      error(
        409,
        'refund_requires_review',
        'The provider outcome or current booking requires manual review.',
      ),
      notFound,
      unavailable,
    ],
  ),
  'admin-issue-refund': user(
    'P5-T07',
    [a],
    [
      'RULE-ADMIN-03',
      'RULE-ADMIN-REFUND-ELIGIBILITY',
      'RULE-ADMIN-REFUND-RECONCILIATION',
      'RULE-PAY-11',
      'RULE-CANCEL-07',
    ],
    'A verified dashboard admin submits an intent and the reviewed refunded total. The server checks current captures, refund totals, earning eligibility and the allocation basis. Pending or uncertain results return HTTP 202 with operationId and refundStatus pending. An approved failed cancellation replacement references the original cancellation booking ID or the last failed replacement operation.',
    [
      notFound,
      error(
        409,
        'refund_not_eligible',
        'Persisted booking/payment state does not permit this refund.',
      ),
      error(
        409,
        'refund_review_changed',
        'The saved refunded total changed. Review the current booking again.',
      ),
      error(
        409,
        'refund_requires_review',
        'The provider outcome or current booking requires manual review.',
      ),
      error(
        409,
        'invalid_status_transition',
        'Stored capture evidence is unavailable.',
      ),
      unavailable,
    ],
  ),
  'admin-update-barber-status': reliability,
  'admin-update-reliability-state': reliability,
  'admin-list-barbers': user(
    'P5-T03',
    [a],
    ['RULE-ADMIN-01', 'RULE-ADMIN-BARBER-DIRECTORY', 'CFG-ADMIN-BARBER-READS'],
    'The authenticated admin_list_barbers RPC rechecks dashboard access, audits successful reads, and returns a bounded page. Search by literal case-insensitive name prefix or exact barber UUID and filter by verification and current effective reliability. Submit search as POST data.',
  ),
  'admin-read-barber-detail': user(
    'P5-T03',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-BARBER-DETAIL',
      'RULE-ADMIN-BARBER-CONNECT-REQUIREMENTS',
      'CFG-ADMIN-BARBER-READS',
    ],
    'The authenticated admin_read_barber_detail RPC returns allowed profile, Connect and discovery summaries plus one audited history page. The default section is services. Reliability events page oldest first. Other sections page newest first. The Connect requirements snapshot is null until a verified sync and never contains raw provider fields.',
    [notFound],
  ),
  'admin-list-clients': user(
    'P5-T02',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-04',
      'RULE-ADMIN-CLIENT-DIRECTORY',
      'CFG-ADMIN-CLIENT-READS',
    ],
    'The authenticated admin_list_clients RPC rechecks dashboard access and audits every successful read. Search by literal case-insensitive name prefix or exact UUID. The list contains only customer reference, display name, join date and setup status. Submit search as POST data.',
  ),
  'admin-read-client-detail': user(
    'P5-T02',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-04',
      'RULE-ADMIN-CLIENT-DETAIL',
      'CFG-ADMIN-CLIENT-READS',
      'ADR-013',
    ],
    'The authenticated admin_read_client_detail RPC rechecks dashboard access and audits every successful read before returning the customer profile and one bounded related-record page. The default section is addresses. Use a matching section and both cursor fields to continue.',
    [notFound],
  ),
  'admin-view-platform-analytics': user(
    'P5-T01',
    [a],
    [
      'RULE-ADMIN-01',
      'RULE-ADMIN-04',
      'RULE-ADMIN-OVERVIEW-01',
      'RULE-ADMIN-OVERVIEW-02',
      'CFG-ADMIN-OVERVIEW',
    ],
    'Implemented by the authenticated admin_view_platform_analytics RPC. Omit dates for the server default. Supply inclusive Sydney calendar days or a half-open timestamp interval to filter payment and earning counts by creation time. Attention stays unfiltered by date. The optional attention page is oldest first and contains only reference, status and creation time.',
  ),
} as const satisfies Record<
  ContractName,
  {
    readonly caller: 'user' | 'server' | 'stripe';
    readonly owner: string;
    readonly roles: readonly UserRole[];
    readonly rules: readonly string[];
    readonly notes: string;
    readonly errors: readonly ContractErrorCase[];
  }
>;
