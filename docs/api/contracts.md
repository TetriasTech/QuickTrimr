# QuickTrimr API contracts

P0-T08 / TRIMR-17: executable contract foundation, not implemented endpoints.
Source: KB function inventory, shared Zod schemas and contract-details metadata.
This file is a deterministic projection; edit schemas/examples/metadata together,
then use scripts/api/contracts.mjs to render and --check to detect drift.

## Boundaries and usage

- User calls: verified JWT identity, server-resolved role AND entity ownership; never trust body identity/status/amounts. An inventory entry is not a permission grant.
- Server calls: internal authenticated services/workers only, not public mobile/admin controls. The response/status codes below describe the logical transport contract, not a deployed HTTP endpoint.
- Stripe: authenticate the original raw bytes before SDK decoding or Zod parsing. The unsigned event example is a minimal decoded envelope, not a signature test or complete provider object schema.
- Success is 200. All ordinary failures use strict `{ "error": "stable_code", "fields"?: { "field": "message" } }`; no raw errors, provider payloads, secrets, decline objects or ad hoc status properties. Field errors require safe messages. Read authoritative state separately when needed.
- Schema validity is NOT authorization, idempotency, deadline, eligibility or financial correctness. Owning tickets must test those against actual APIs/database/provider sandboxes. No handlers, migrations, RLS changes, mock routes or payment flows are implemented here.
- Money is integer AUD cents. Snapshots, current eligibility, configured bounds and cumulative refunds are server-owned. The admin partial-refund intent exception does not allow an admin to choose charged/net/commission amounts. Do not use illustrative fixture numbers as operational config.
- Worker clocks, keys and deadlines are server-derived; early/stale/duplicate delivery rechecks persisted state. Payout paid means verified bank payout, not transfer success. An open dispute blocks release. Never hold a database lock across a provider call.
- SAL mapPoint is an area representative point, never the barber position. Public responses reject address/contact, exact origin/distance and routing payload additions.
- TRIMR-65 creates an owner-only draft. Stripe-verified authorisation publishes it; acceptance returns paid_confirmed only after verified capture.
- TRIMR-75 marks a verified paid booking on the way by ID and returns ETA unavailable. TRIMR-77 owns future location consent and ETA calculation.

## Development fixtures

Opt in through `docs/api/fixtures/index.mjs`, or the typed `@quicktrimr/validation/fixtures` package subpath. Neither entry is imported by production routes. Do not use fixture data as a network-failure fallback or authentication bypass.

```ts
import { API_FIXTURES } from '@quicktrimr/validation/fixtures';
const fixture = API_FIXTURES['search-available-now-barbers'];
// fixture.request / fixture.response are inferred from the shared schemas.
// fixture.errors contains { status, body } for each documented failure.
```

All names, phone values, IDs, URLs, dates and profile descriptions are synthetic examples. Connect links are nonfunctional; the phone fixture must never be called. No credentials, real address, bank details, card data or customer profile data are included. Empty search/list results use `{ "results": [], "nextCursor": null }`; a payout empty tick has no batch and zero totals.

The fixture import smoke tests bundle and execute from each app directory in an isolated browser-like context without process/env/network. They prove importability, not a running product feature or native/provider integration.

## Function contracts

### accept-booking-request

Owner ticket: P2-T12. Caller: **user**. Roles: barber.

Rules: `RULE-REQUEST-05`, `RULE-AVAIL-05`, `RULE-PAY-05`, `RULE-RELY-06`.

Target barber only. First valid acceptance with a verified hold wins. Return paid_confirmed after verified capture, or accepted_pending_payment while capture or recovery is unresolved.

Shared request schema: `acceptBookingRequestRequestSchema`.
Shared response schema: `acceptBookingRequestResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "requestId": "22222222-2222-4222-8222-222222222222"
}
```

200 response:

```json
{
  "requestId": "22222222-2222-4222-8222-222222222222",
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "requestStatus": "accepted",
  "bookingStatus": "accepted_pending_payment"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"request_not_pending"}` | Request was already accepted, declined, cancelled or expired. |
| 409 | `{"error":"active_job_exists"}` | Barber already has an active Available Now job. |
| 409 | `{"error":"barber_unavailable"}` | Current onboarding, reliability, cooldown or availability state prevents this action. |

### admin-get-booking-detail

Owner ticket: P5-T04. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-BOOKING-DETAIL`, `CFG-ADMIN-BOOKING-READS`, `ADR-010`.

The authenticated admin_get_booking_detail RPC returns an audited booking summary and one bounded page from history, payments, disputes or refunds. History is oldest first and records system or human attribution. Provider references are limited to the mapped PaymentIntent and refund identifiers. Disputes return reference, status and category. completionOverrideDue reports whether the saved status, deadline and publication evidence allow attempting completion.

Shared request schema: `adminGetBookingDetailRequestSchema`.
Shared response schema: `adminGetBookingDetailResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "section": "history"
}
```

200 response:

```json
{
  "booking": {
    "bookingId": "33333333-3333-4333-8333-333333333333",
    "status": "paid_confirmed",
    "bookingType": "available_now",
    "clientId": "11111111-1111-4111-8111-111111111111",
    "barberId": "44444444-4444-4444-8444-444444444444",
    "scheduledFor": null,
    "createdAt": "2026-11-02T00:00:00Z",
    "grossCents": 4500
  },
  "completionOverrideDue": false,
  "request": {
    "requestId": "11111111-1111-4111-8111-111111111111",
    "status": "accepted",
    "createdAt": "2026-11-02T00:00:00Z",
    "expiresAt": "2026-11-02T01:00:00Z",
    "serviceName": "Haircut",
    "servicePriceCents": 4500,
    "commissionPctSnapshot": 20,
    "commissionCents": 900,
    "barberNetCents": 3600,
    "cancellationRefundPct": 50,
    "cancellationInconveniencePct": 50,
    "lateCancelWindowHours": 12
  },
  "earning": null,
  "cancellation": null,
  "nextCursor": null,
  "section": "history",
  "rows": [
    {
      "reference": "11111111-1111-4111-8111-111111111111",
      "createdAt": "2026-11-02T00:00:00Z",
      "fromStatus": "accepted_pending_payment",
      "toStatus": "paid_confirmed",
      "actorId": "44444444-4444-4444-8444-444444444444",
      "actorRole": "barber",
      "reason": "Capture confirmed by server."
    }
  ]
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |

### admin-get-dispute-detail

Owner ticket: P5-T06. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-DISPUTE-DETAIL`, `RULE-ADMIN-BOOKING-DETAIL`, `ADR-013`.

The authenticated admin_get_dispute_detail RPC reads the selected dispute report, participant display names and references, the latest payment and a bounded booking record section. It excludes contact, location and raw provider fields and audits only the verified actor, dispute reference and section.

Shared request schema: `adminGetDisputeDetailRequestSchema`.
Shared response schema: `adminGetDisputeDetailResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "disputeId": "55555555-5555-4555-8555-555555555555",
  "section": "history"
}
```

200 response:

```json
{
  "dispute": {
    "disputeId": "55555555-5555-4555-8555-555555555555",
    "bookingId": "33333333-3333-4333-8333-333333333333",
    "status": "open",
    "createdAt": "2026-11-02T00:00:00Z",
    "heldEarningCents": 3600,
    "reasonCategory": "service_issue",
    "description": "The booked service was incomplete.",
    "customer": {
      "reference": "11111111-1111-4111-8111-111111111111",
      "displayName": "Synthetic Customer"
    },
    "barber": {
      "reference": "44444444-4444-4444-8444-444444444444",
      "displayName": "Synthetic Barber"
    }
  },
  "bookingRecord": {
    "booking": {
      "bookingId": "33333333-3333-4333-8333-333333333333",
      "status": "disputed",
      "bookingType": "available_now",
      "clientId": "11111111-1111-4111-8111-111111111111",
      "barberId": "44444444-4444-4444-8444-444444444444",
      "scheduledFor": null,
      "createdAt": "2026-11-02T00:00:00Z",
      "grossCents": 4500
    },
    "completionOverrideDue": false,
    "request": {
      "requestId": "11111111-1111-4111-8111-111111111111",
      "status": "accepted",
      "createdAt": "2026-11-02T00:00:00Z",
      "expiresAt": "2026-11-02T01:00:00Z",
      "serviceName": "Haircut",
      "servicePriceCents": 4500,
      "commissionPctSnapshot": 20,
      "commissionCents": 900,
      "barberNetCents": 3600,
      "cancellationRefundPct": 50,
      "cancellationInconveniencePct": 50,
      "lateCancelWindowHours": 12
    },
    "earning": {
      "earningId": "11111111-1111-4111-8111-111111111111",
      "status": "pending",
      "barberNetCents": 3600
    },
    "cancellation": null,
    "nextCursor": null,
    "section": "history",
    "rows": []
  },
  "latestPayment": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |

### admin-issue-refund

Owner ticket: P5-T07. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-03`, `RULE-ADMIN-REFUND-ELIGIBILITY`, `RULE-ADMIN-REFUND-RECONCILIATION`, `RULE-PAY-11`, `RULE-CANCEL-07`.

A verified dashboard admin submits an intent and the reviewed refunded total. The server checks current captures, refund totals, earning eligibility and the allocation basis. Pending or uncertain results return HTTP 202 with operationId and refundStatus pending. An approved failed cancellation replacement references the original cancellation booking ID or the last failed replacement operation.

Shared request schema: `adminIssueRefundRequestSchema`.
Shared response schema: `adminIssueRefundResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "refundCents": 2000,
  "reason": "Agreed service refund.",
  "reviewedRefundedCents": 0
}
```

200 response:

```json
{
  "operationId": "55555555-5555-4555-8555-555555555555",
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "bookingStatus": "completed",
  "refundCents": 2000,
  "refundedCents": 2000,
  "capturedCents": 4500,
  "barberNetCents": 2000,
  "platformRetainedCents": 500,
  "retainedProcessingFeeCents": 107,
  "platformAfterProcessingCents": 393,
  "earningStatus": "available",
  "auditLogId": "11111111-1111-4111-8111-111111111111",
  "refundId": "re_synthetic",
  "remainingRefundableCents": 2500
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"refund_not_eligible"}` | Persisted booking/payment state does not permit this refund. |
| 409 | `{"error":"refund_review_changed"}` | The saved refunded total changed. Review the current booking again. |
| 409 | `{"error":"refund_requires_review"}` | The provider outcome or current booking requires manual review. |
| 409 | `{"error":"invalid_status_transition"}` | Stored capture evidence is unavailable. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### admin-list-barbers

Owner ticket: P5-T03. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-BARBER-DIRECTORY`, `CFG-ADMIN-BARBER-READS`.

The authenticated admin_list_barbers RPC rechecks dashboard access, audits successful reads, and returns a bounded page. Search by literal case-insensitive name prefix or exact barber UUID and filter by verification and current effective reliability. Submit search as POST data.

Shared request schema: `adminListBarbersRequestSchema`.
Shared response schema: `adminListBarbersResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "search": "Example",
  "verification": "verified",
  "reliability": "restricted"
}
```

200 response:

```json
{
  "rows": [
    {
      "reference": "44444444-4444-4444-8444-444444444444",
      "displayName": "Example Barber",
      "joinedAt": "2026-11-02T00:00:00Z",
      "verificationStatus": "verified",
      "reliabilityLevel": "restricted"
    }
  ],
  "nextCursor": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### admin-list-bookings

Owner ticket: P5-T04. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-BOOKING-DIRECTORY`, `CFG-ADMIN-BOOKING-READS`.

The authenticated admin_list_bookings RPC verifies the dashboard session and audits every successful read. Search by exact booking or request reference. Dates filter booking creation with inclusive Sydney calendar boundaries or half-open timestamps. Use the returned cursor with the same filters.

Shared request schema: `adminListBookingsRequestSchema`.
Shared response schema: `adminListBookingsResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "statusFilter": "paid_confirmed",
  "from": "2026-11-02",
  "to": "2026-11-02",
  "limit": 20
}
```

200 response:

```json
{
  "results": [
    {
      "bookingId": "33333333-3333-4333-8333-333333333333",
      "status": "paid_confirmed",
      "bookingType": "available_now",
      "clientId": "11111111-1111-4111-8111-111111111111",
      "barberId": "44444444-4444-4444-8444-444444444444",
      "scheduledFor": null,
      "createdAt": "2026-11-02T00:00:00Z",
      "grossCents": 4500
    }
  ],
  "nextCursor": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### admin-list-clients

Owner ticket: P5-T02. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-04`, `RULE-ADMIN-CLIENT-DIRECTORY`, `CFG-ADMIN-CLIENT-READS`.

The authenticated admin_list_clients RPC rechecks dashboard access and audits every successful read. Search by literal case-insensitive name prefix or exact UUID. The list contains only customer reference, display name, join date and setup status. Submit search as POST data.

Shared request schema: `adminListClientsRequestSchema`.
Shared response schema: `adminListClientsResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "search": "Example",
  "setup": "complete"
}
```

200 response:

```json
{
  "rows": [
    {
      "reference": "11111111-1111-4111-8111-111111111111",
      "displayName": "Example Customer",
      "joinedAt": "2026-11-02T00:00:00Z",
      "onboardingComplete": true
    }
  ],
  "nextCursor": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### admin-list-disputes

Owner ticket: P5-T06. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-DISPUTE-QUEUE`, `CFG-ADMIN-DISPUTE-READS`, `RULE-EARN-03`.

The authenticated admin_list_disputes RPC defaults to active cases oldest first. All lists active cases first, then closed cases newest first. Exact status filters retain their group order. The held amount is the recorded pending, unreleased earning for an active dispute. The server provides the evaluation time for age display. A continuation is scoped to its filter and sort group. Restart from the first page if it becomes stale. Successful reads are audited.

Shared request schema: `adminListDisputesRequestSchema`.
Shared response schema: `adminListDisputesResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "statusFilter": "active",
  "limit": 20
}
```

200 response:

```json
{
  "results": [
    {
      "disputeId": "55555555-5555-4555-8555-555555555555",
      "bookingId": "33333333-3333-4333-8333-333333333333",
      "status": "open",
      "createdAt": "2026-11-02T00:00:00Z",
      "heldEarningCents": 3600
    }
  ],
  "nextCursor": null,
  "evaluatedAt": "2026-11-02T01:00:00Z"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### admin-override-booking-status

Owner ticket: P5-T05. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-BOOKING-OVERRIDE`, `RULE-EARN-02`, `RULE-EARN-03`, `ADR-013`.

The authenticated admin_override_booking_status RPC requires an active dashboard session and a nonblank reason. It accepts only overdue completion from completed_by_barber or completion_prompt_sent with its matching publication. Rechecks stored eligibility under the completion lock. Completion, earning release, history, audit receipt and notice commit together.

Shared request schema: `adminOverrideBookingStatusRequestSchema`.
Shared response schema: `adminOverrideBookingStatusResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "toStatus": "completed",
  "reason": "The completion workflow missed the saved response deadline."
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "status": "completed",
  "earningStatus": "available",
  "auditLogId": "11111111-1111-4111-8111-111111111111"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"transition_not_allowed"}` | The requested transition is outside the approved matrix or the saved deadline or publication evidence is unmet. |
| 409 | `{"error":"dispute_open"}` | An open or under-review dispute holds the earning. |
| 409 | `{"error":"invalid_status_transition"}` | Stored payment or earning evidence does not permit completion. |

### admin-read-barber-detail

Owner ticket: P5-T03. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-BARBER-DETAIL`, `RULE-ADMIN-BARBER-CONNECT-REQUIREMENTS`, `CFG-ADMIN-BARBER-READS`.

The authenticated admin_read_barber_detail RPC returns allowed profile, Connect and discovery summaries plus one audited history page. The default section is services. Reliability events page oldest first. Other sections page newest first. The Connect requirements snapshot is null until a verified sync and never contains raw provider fields.

Shared request schema: `adminReadBarberDetailRequestSchema`.
Shared response schema: `adminReadBarberDetailResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "barberId": "44444444-4444-4444-8444-444444444444",
  "section": "reliability"
}
```

200 response:

```json
{
  "profile": {
    "reference": "44444444-4444-4444-8444-444444444444",
    "displayName": "Example Barber",
    "joinedAt": "2026-11-02T00:00:00Z",
    "verificationStatus": "requires_review",
    "onboardingComplete": true,
    "bio": "Mobile barber",
    "yearsExperience": 5,
    "publicArea": "Example Suburb",
    "scheduledRadiusKm": 12
  },
  "connect": {
    "linked": true,
    "status": "requires_review",
    "chargesEnabled": true,
    "payoutsEnabled": false,
    "requirements": {
      "actionDue": [
        "payout_setup"
      ],
      "underReview": []
    },
    "requirementsCheckedAt": "2026-11-02T00:00:00Z"
  },
  "standing": {
    "level": "good_standing",
    "automaticLevel": "good_standing",
    "overrideLevel": null,
    "overrideUntil": null,
    "offenceCount": 0,
    "cooldownUntil": null,
    "reviewEligible": false,
    "recoveryEligibleAt": null,
    "nextChangeAt": null,
    "requiresHumanReinstatement": false
  },
  "discoverability": {
    "availableNow": {
      "blockers": [
        "connect_incomplete",
        "no_live_session"
      ],
      "demoted": false
    },
    "scheduled": {
      "blockers": [
        "connect_incomplete"
      ],
      "demoted": false
    }
  },
  "nextCursor": null,
  "section": "reliability",
  "rows": []
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |

### admin-read-client-detail

Owner ticket: P5-T02. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-04`, `RULE-ADMIN-CLIENT-DETAIL`, `CFG-ADMIN-CLIENT-READS`, `ADR-013`.

The authenticated admin_read_client_detail RPC rechecks dashboard access and audits every successful read before returning the customer profile and one bounded related-record page. The default section is addresses. Use a matching section and both cursor fields to continue.

Shared request schema: `adminReadClientDetailRequestSchema`.
Shared response schema: `adminReadClientDetailResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "clientId": "11111111-1111-4111-8111-111111111111",
  "section": "addresses"
}
```

200 response:

```json
{
  "profile": {
    "reference": "11111111-1111-4111-8111-111111111111",
    "displayName": "Example Customer",
    "joinedAt": "2026-11-02T00:00:00Z",
    "onboardingComplete": true,
    "email": "customer@example.invalid",
    "mobile": null
  },
  "section": "addresses",
  "rows": [],
  "nextCursor": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |

### admin-resolve-dispute

Owner ticket: P5-T07. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-DISPUTE-SETTLEMENT`, `RULE-ADMIN-REFUND-RECONCILIATION`, `RULE-PAY-11`, `RULE-REVIEW-06`.

An active admin dashboard session is required. The reviewed refunded total is compared to the saved payment. Operational closure requires financialOutcome. A pending or uncertain refund returns HTTP 202 with operationId and refundStatus pending. Replay the same confirmation to read that operation. Replace a verified failed refund only by explicitly referencing its operationId.

Shared request schema: `adminResolveDisputeRequestSchema`.
Shared response schema: `adminResolveDisputeResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "disputeId": "11111111-1111-4111-8111-111111111111",
  "reason": "Service partially delivered; agreed by both parties.",
  "reviewedRefundedCents": 0,
  "outcome": "resolved_partial_refund",
  "refundCents": 2000
}
```

200 response:

```json
{
  "operationId": "55555555-5555-4555-8555-555555555555",
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "bookingStatus": "admin_resolved",
  "refundCents": 2000,
  "refundedCents": 2000,
  "capturedCents": 4500,
  "barberNetCents": 2000,
  "platformRetainedCents": 500,
  "retainedProcessingFeeCents": 107,
  "platformAfterProcessingCents": 393,
  "earningStatus": "available",
  "auditLogId": "11111111-1111-4111-8111-111111111111",
  "disputeId": "11111111-1111-4111-8111-111111111111",
  "status": "resolved_partial_refund",
  "financialOutcome": "resolved_partial_refund",
  "resolvedAt": "2026-11-02T00:00:00Z"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"dispute_already_resolved"}` | Dispute is already resolved; read authoritative state. |
| 409 | `{"error":"refund_review_changed"}` | The saved refunded total changed. Review the current booking again. |
| 409 | `{"error":"refund_not_eligible"}` | The captured payment or held earning is ineligible. |
| 409 | `{"error":"refund_requires_review"}` | The provider outcome or current booking requires manual review. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### admin-update-barber-status

Owner ticket: P5-T13. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-BARBER-STATUS-ALIAS`, `RULE-RELY-05`, `RULE-RELY-06`, `RULE-RELY-07`, `ADR-013`.

Admin only. Same operation under both inventory names (RULE-ADMIN-BARBER-STATUS-ALIAS). P3-T12 provides the backend operation and P5-T13 owns the operator UI. A reason is required and each decision appends to the event and audit logs. When correcting an offence, toLevel confirms the resulting server-calculated level. A correction preserves a human suspension until explicit reinstatement. A direct non-suspended override expires on the next qualifying offence, correction or automatic level change. Enforce current review threshold plus explicit reasoned approval for cancellation-policy suspension, and human reinstatement; no manual Connect verification override, booking cancellation or earnings confiscation.

Shared request schema: `adminUpdateBarberStatusRequestSchema`, `adminUpdateReliabilityStateRequestSchema`.
Shared response schema: `adminUpdateBarberStatusResponseSchema`, `adminUpdateReliabilityStateResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "barberId": "44444444-4444-4444-8444-444444444444",
  "toLevel": "watch",
  "reason": "Corrected documented emergency.",
  "correctedEventId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "barberId": "44444444-4444-4444-8444-444444444444",
  "level": "watch",
  "previousLevel": "limited",
  "eventId": "11111111-1111-4111-8111-111111111111",
  "overriddenByAdmin": true,
  "auditLogId": "11111111-1111-4111-8111-111111111111"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"reliability_changed"}` | The resulting level after correction differs from the reviewed level. Reload standing before confirming. |
| 409 | `{"error":"suspension_not_eligible"}` | Cancellation-policy suspension has not met the configured current review threshold; a review flag alone is not approval. |

### admin-update-reliability-state

Owner ticket: P5-T13. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-BARBER-STATUS-ALIAS`, `RULE-RELY-05`, `RULE-RELY-06`, `RULE-RELY-07`, `ADR-013`.

Admin only. Same operation under both inventory names (RULE-ADMIN-BARBER-STATUS-ALIAS). P3-T12 provides the backend operation and P5-T13 owns the operator UI. A reason is required and each decision appends to the event and audit logs. When correcting an offence, toLevel confirms the resulting server-calculated level. A correction preserves a human suspension until explicit reinstatement. A direct non-suspended override expires on the next qualifying offence, correction or automatic level change. Enforce current review threshold plus explicit reasoned approval for cancellation-policy suspension, and human reinstatement; no manual Connect verification override, booking cancellation or earnings confiscation.

Shared request schema: `adminUpdateBarberStatusRequestSchema`, `adminUpdateReliabilityStateRequestSchema`.
Shared response schema: `adminUpdateBarberStatusResponseSchema`, `adminUpdateReliabilityStateResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "barberId": "44444444-4444-4444-8444-444444444444",
  "toLevel": "watch",
  "reason": "Corrected documented emergency.",
  "correctedEventId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "barberId": "44444444-4444-4444-8444-444444444444",
  "level": "watch",
  "previousLevel": "limited",
  "eventId": "11111111-1111-4111-8111-111111111111",
  "overriddenByAdmin": true,
  "auditLogId": "11111111-1111-4111-8111-111111111111"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"reliability_changed"}` | The resulting level after correction differs from the reviewed level. Reload standing before confirming. |
| 409 | `{"error":"suspension_not_eligible"}` | Cancellation-policy suspension has not met the configured current review threshold; a review flag alone is not approval. |

### admin-view-platform-analytics

Owner ticket: P5-T01. Caller: **user**. Roles: admin.

Rules: `RULE-ADMIN-01`, `RULE-ADMIN-04`, `RULE-ADMIN-OVERVIEW-01`, `RULE-ADMIN-OVERVIEW-02`, `CFG-ADMIN-OVERVIEW`.

Implemented by the authenticated admin_view_platform_analytics RPC. Omit dates for the server default. Supply inclusive Sydney calendar days or a half-open timestamp interval to filter payment and earning counts by creation time. Attention stays unfiltered by date. The optional attention page is oldest first and contains only reference, status and creation time.

Shared request schema: `adminViewPlatformAnalyticsRequestSchema`.
Shared response schema: `adminViewPlatformAnalyticsResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "from": "2026-11-02T00:00:00Z",
  "to": "2026-11-02T01:00:00Z"
}
```

200 response:

```json
{
  "clientCount": 12,
  "barberCount": 4,
  "activeBookingCount": 1,
  "openDisputeCount": 0,
  "paymentCounts": [
    {
      "status": "captured",
      "count": 1
    }
  ],
  "earningCounts": [
    {
      "status": "pending",
      "count": 1
    }
  ],
  "captureFailedCount": 0,
  "acceptedPendingPaymentCount": 0,
  "failedPayoutItemCount": 0,
  "range": {
    "from": "2026-11-02",
    "to": "2026-11-02",
    "timezone": "Australia/Sydney",
    "maxDays": 90
  },
  "attention": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### archive-barber-service

Owner ticket: P1-T11. Caller: **user**. Roles: barber.

Rules: `RULE-SERVICE-04`.

Own service only; foreign and unknown IDs return not_found. Idempotent archive preserves history, service identity and booking snapshots; append one audit for the actual change.

Shared request schema: `archiveBarberServiceRequestSchema`.
Shared response schema: `archiveBarberServiceResponseSchema`, `archiveServiceCategoryResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "serviceId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "archivedAt": "2026-11-02T00:00:00Z"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |

### archive-service-category

Owner ticket: P1-T10. Caller: **user**. Roles: admin.

Rules: `RULE-SERVICE-03`, `RULE-SERVICE-04`.

Archive, never hard-delete. Repeated archive returns the existing archive timestamp; historical bookings retain snapshots.

Shared request schema: `archiveServiceCategoryRequestSchema`.
Shared response schema: `archiveBarberServiceResponseSchema`, `archiveServiceCategoryResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "id": "55555555-5555-4555-8555-555555555555"
}
```

200 response:

```json
{
  "id": "55555555-5555-4555-8555-555555555555",
  "archivedAt": "2026-11-02T00:00:00Z"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |

### auto-complete-after-barber-complete-timeout

Owner ticket: P4-T11. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `ADR-011`, `RULE-COMPLETE-02`, `RULE-EARN-03`.

Internal authenticated worker/service only, never a mobile/admin mutation endpoint. Recheck authoritative state and server-derived deadlines at execution; early/stale/duplicate work must not overwrite newer state. Applied=false reports a no-op, not a failed effect. Persist history/audit and recover dropped work; fixtures prove none of that enforcement.

Shared request schema: `autoCompleteAfterBarberCompleteTimeoutRequestSchema`.
Shared response schema: `autoCompleteAfterBarberCompleteTimeoutResponseSchema`, `autoCompleteAfterFinalPromptResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333"
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "applied": true,
  "status": "completed",
  "earningStatus": "available"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |
| 409 | `{"error":"dispute_open"}` | An open dispute prevents release. |

### auto-complete-after-final-prompt

Owner ticket: P4-T11. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `ADR-011`, `RULE-COMPLETE-04`, `RULE-COMPLETE-10`, `RULE-EARN-03`.

Internal authenticated worker/service only, never a mobile/admin mutation endpoint. Recheck authoritative state and server-derived deadlines at execution; early/stale/duplicate work must not overwrite newer state. Applied=false reports a no-op, not a failed effect. Persist history/audit and recover dropped work; fixtures prove none of that enforcement. Automatic release requires a matching immutable in-app publication and saved deadline.

Shared request schema: `autoCompleteAfterFinalPromptRequestSchema`.
Shared response schema: `autoCompleteAfterBarberCompleteTimeoutResponseSchema`, `autoCompleteAfterFinalPromptResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333"
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "applied": true,
  "status": "completed",
  "earningStatus": "available"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |
| 409 | `{"error":"dispute_open"}` | An open dispute prevents release. |

### auto-disable-unresponsive-barber

Owner ticket: P2-T03. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `ADR-011`, `RULE-AVAIL-03`, `RULE-RELY-06`.

Internal authenticated worker/service only, never a mobile/admin mutation endpoint. Recheck authoritative state and server-derived deadlines at execution; early/stale/duplicate work must not overwrite newer state. Applied=false reports a no-op, not a failed effect. Persist history/audit and recover dropped work; fixtures prove none of that enforcement. Consecutive misses disable a session, not a reliability offence.

Shared request schema: `autoDisableUnresponsiveBarberRequestSchema`.
Shared response schema: `autoDisableUnresponsiveBarberResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "sessionId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "sessionId": "11111111-1111-4111-8111-111111111111",
  "applied": true,
  "status": "auto_disabled"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |

### cancel-booking

Owner ticket: P3-T07. Caller: **user**. Roles: client, barber.

Rules: `RULE-CANCEL-06`, `RULE-CANCEL-07`, `RULE-CANCEL-08`, `RULE-CANCEL-09`, `RULE-CANCEL-10`, `RULE-RELY-06`, `RULE-PAY-11`.

Participating client or barber before paid booking completion begins. Send preview:true to review the saved client terms or the barber’s full refund and predicted standing. Send the returned review token to confirm. Barber review is rechecked atomically and the owner-only receipt records actual standing. The server rejects a changed consequence before recording cancellation. The result reports refundStatus separately. Pending and failed refunds hold inconvenience earnings.

Shared request schema: `cancelBookingRequestSchema`.
Shared response schema: `cancelBookingResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "reason": "client_unavailable",
  "reviewToken": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "status": "cancelled",
  "refundCents": 2250,
  "refundStatus": "succeeded",
  "barberInconvenienceCents": 2250,
  "platformRetainedCents": 0,
  "capturedCents": 4500,
  "ruleApplied": "RULE-CANCEL-03"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"booking_not_cancellable"}` | Server-owned booking is terminal or otherwise ineligible. |
| 409 | `{"error":"review_changed"}` | The cancellation consequence changed. Reload the preview and confirm again. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### cancel-booking-request

Owner ticket: P3-T07. Caller: **user**. Roles: client.

Rules: `RULE-CANCEL-01`, `RULE-REQUEST-06`.

Request owner only before acceptance. Cancel the uncaptured hold, not a refund of captured money; persisted state decides eligibility.

Shared request schema: `cancelBookingRequestRequestSchema`.
Shared response schema: `cancelBookingRequestResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "requestId": "22222222-2222-4222-8222-222222222222",
  "reason": "plans_changed"
}
```

200 response:

```json
{
  "requestId": "22222222-2222-4222-8222-222222222222",
  "status": "cancelled"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"request_not_pending"}` | Request was already accepted, declined, cancelled or expired. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### cancel-payment-authorisation

Owner ticket: P3-T06. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-REQUEST-06`, `RULE-PAY-04`.

Internal service only after the owning workflow has authorized the action. Derive amount, operation identity and deterministic idempotency key from persisted snapshots/work; never trust body amounts. No lock across Stripe. Unknown provider outcomes require reconciliation, not a fresh operation. Cancels an uncaptured hold, never refunds a captured charge. An already-cancelled hold returns the same result idempotently.

Shared request schema: `cancelPaymentAuthorisationRequestSchema`.
Shared response schema: `cancelPaymentAuthorisationResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "paymentId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "paymentId": "11111111-1111-4111-8111-111111111111",
  "status": "authorisation_cancelled"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### capture-authorised-payment

Owner ticket: P3-T02. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-PAY-03`, `RULE-PAY-04`, `RULE-PAY-05`, `RULE-PAY-09`, `RULE-PAY-15`.

Internal service only after the owning workflow has authorized the action. Derive amount, operation identity and deterministic idempotency key from persisted snapshots/work; never trust body amounts. No lock across Stripe. Unknown provider outcomes require reconciliation, not a fresh operation. Capture only after valid acceptance. A verified outcome writes one in-app notice for both booking participants. Uncertain outcomes remain pending and are reconciled against Stripe. A successful duplicate returns the same captured record with idempotent=true.

Shared request schema: `captureAuthorisedPaymentRequestSchema`.
Shared response schema: `captureAuthorisedPaymentResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "paymentId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "paymentId": "11111111-1111-4111-8111-111111111111",
  "status": "captured",
  "capturedCents": 4500,
  "bookingStatus": "paid_confirmed"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 402 | `{"error":"capture_failed"}` | Capture failed; no paid confirmation. Read authoritative booking/payment state. |
| 409 | `{"error":"authorisation_expired"}` | The authorization is expired; client must re-authorize. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### complete-barber-profile

Owner ticket: P1-T06. Caller: **user**. Roles: barber.

Rules: `RULE-ONBOARD-03`, `RULE-ONBOARD-05`, `RULE-DISCOVERY-05`, `RULE-BARBER-SERVICE-AREA-01`, `RULE-BARBER-PHOTO-01`.

POST saves the authenticated barber’s profile. Supply a selected G-NAF directory ID, both confirmed GPS coordinates, or no new centre for an existing profile. Service radius is 1–50 km inclusive. The response returns an ABS SAL area and the owner’s radius without the private centre or storage key. GET returns { profile: null } before setup, then { profile } with a fresh signed photo link. POST /search with { query } returns { candidates } from G-NAF. POST /photo accepts JPEG bytes with Content-Type image/jpeg and returns { photoId } for the next save. The photo ID is scoped to the verified owner. Connect and service pricing determine later publication.

Shared request schema: `completeBarberProfileRequestSchema`.
Shared response schema: `completeBarberProfileResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "displayName": "Marcus Example",
  "bio": "Mobile barber serving the local area.",
  "yearsExperience": 10,
  "serviceRadiusKm": 12,
  "serviceAreaLat": -37.8136,
  "serviceAreaLng": 144.9631
}
```

200 response:

```json
{
  "id": "44444444-4444-4444-8444-444444444444",
  "displayName": "Marcus Example",
  "bio": "Mobile barber serving the local area.",
  "yearsExperience": 10,
  "photoUrl": null,
  "serviceRadiusKm": 12,
  "approximateArea": {
    "id": "sal:2021:example",
    "label": "Richmond",
    "mapPoint": {
      "lat": -37.82,
      "lng": 145
    }
  },
  "onboardingComplete": false,
  "publishable": false
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### complete-client-profile

Owner ticket: P1-T04. Caller: **user**. Roles: client.

Rules: `RULE-ONBOARD-02`, `ADR-001`, `ADR-005`.

Own profile only. Accept Australian mobile numbers in domestic or international form and store +61 format. An optional attachAvatar flag links the caller’s existing upload from private storage. Onboarding is complete only when required profile information AND an active address exist; the success fixture assumes the address already exists. Verification status is unchanged.

Shared request schema: `completeClientProfileRequestSchema`.
Shared response schema: `completeClientProfileResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "displayName": "Sam Example",
  "mobile": "+61400000000"
}
```

200 response:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "displayName": "Sam Example",
  "mobile": "+61400000000",
  "onboardingComplete": true,
  "verificationStatus": "not_started"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### confirm-job-complete-by-client

Owner ticket: P4-T09. Caller: **user**. Roles: client.

Rules: `RULE-COMPLETE-02`, `RULE-COMPLETE-03`, `RULE-COMPLETE-06`, `RULE-EARN-02`, `RULE-EARN-03`.

Booking client only. Confirm a paid booking before the barber, or confirm in either response stage strictly before the saved deadline. Completion and earning release are atomic. Repeating an applied client confirmation returns its original receipt.

Shared request schema: `confirmJobCompleteByClientRequestSchema`.
Shared response schema: `confirmJobCompleteByClientResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333"
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "status": "completed",
  "earningStatus": "available",
  "completedBy": "client"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"booking_not_found"}` | Booking is missing or belongs to another client. |
| 409 | `{"error":"already_completed"}` | A different actor already completed the booking. |
| 409 | `{"error":"dispute_open"}` | An open dispute prevents earning release. |
| 409 | `{"error":"response_window_closed"}` | The server has reached the persisted response deadline. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |

### create-barber-earning

Owner ticket: P3-T04. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-EARN-01`, `RULE-PAY-11`, `RULE-CANCEL-07`.

Create one pending earning in the verified capture transaction. A service replay by booking ID returns the full current record. Copy the booking snapshots and keep Stripe processing fees with QuickTrimr.

Shared request schema: `createBarberEarningRequestSchema`.
Shared response schema: `createBarberEarningResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333"
}
```

200 response:

```json
{
  "earningId": "11111111-1111-4111-8111-111111111111",
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "status": "pending",
  "grossCents": 4500,
  "commissionCents": 900,
  "barberNetCents": 3600,
  "commissionPctSnapshot": 20
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 401 | `{"error":"unauthorized"}` | Missing internal credential. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |

### create-booking-request

Owner ticket: P2-T08. Caller: **user**. Roles: client.

Rules: `RULE-REQUEST-01`, `RULE-REQUEST-02`, `RULE-REQUEST-03`, `RULE-SCHED-04`, `RULE-RELY-06`.

Own address and an eligible barber/service. Snapshot prices/commission/config server-side; no client id, amount, status, deadline or idempotency key. P3-T06 later wires authorization before leaving a request pending.

Shared request schema: `createBookingRequestRequestSchema`.
Shared response schema: `createBookingRequestResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingType": "available_now",
  "barberId": "44444444-4444-4444-8444-444444444444",
  "serviceCategoryId": "55555555-5555-4555-8555-555555555555",
  "clientAddressId": "66666666-6666-4666-8666-666666666666",
  "notes": "Buzzer 4B"
}
```

200 response:

```json
{
  "id": "22222222-2222-4222-8222-222222222222",
  "status": "pending",
  "bookingType": "available_now",
  "servicePriceCents": 4500,
  "commissionPct": 20,
  "grossCents": 4500,
  "commissionCents": 900,
  "barberNetCents": 3600,
  "expiresAt": "2026-08-05T04:16:22Z",
  "createdAt": "2026-08-05T04:11:22Z",
  "paymentRequired": true
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"active_request_exists"}` | Client already has an active pending Available Now request. |
| 409 | `{"error":"duplicate_request_intent"}` | Duplicate submission must reuse the original request, not create another. |
| 409 | `{"error":"review_changed"}` | The reviewed price, address or terms changed. Reload review before resubmitting. |
| 409 | `{"error":"barber_unavailable"}` | Current onboarding, reliability, cooldown or availability state prevents this action. |

### create-or-sync-profile

Owner ticket: P1-T03. Caller: **user**. Roles: client, barber.

Rules: `RULE-ONBOARD-01`, `ADR-001`.

Verified JWT supplies identity. Role is only a permitted signup-journey choice, never an admin grant or a way to change an existing role; repeated sync returns the existing profile.

Shared request schema: `createOrSyncProfileRequestSchema`.
Shared response schema: `createOrSyncProfileResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "role": "barber"
}
```

200 response:

```json
{
  "id": "44444444-4444-4444-8444-444444444444",
  "role": "barber",
  "verificationStatus": "not_started",
  "onboardingComplete": false,
  "createdAt": "2026-11-02T00:00:00Z"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### create-payment-authorisation

Owner ticket: P3-T01. Caller: **user**. Roles: client.

Rules: `ADR-006`, `RULE-PAY-01`, `RULE-PAY-02`, `RULE-PAY-04`, `RULE-PAY-14`.

Owner only. Prepare returns the request-bound intent client secret with Cache-Control: no-store. Verify reads Stripe and publishes the request after confirming the hold. With recovery=true, use the same accepted booking and price within the approved payment recovery window.

Shared request schema: `createPaymentAuthorisationRequestSchema`.
Shared response schema: `createPaymentAuthorisationResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingRequestId": "11111111-1111-4111-8111-111111111111",
  "operation": "verify"
}
```

200 response:

```json
{
  "paymentId": "11111111-1111-4111-8111-111111111111",
  "status": "authorised",
  "amountCents": 4500,
  "authorisationExpiresAt": "2026-11-09T00:00:00Z"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 402 | `{"error":"card_declined"}` | Provider declines the authorization. |
| 402 | `{"error":"insufficient_funds"}` | Insufficient funds; distinct safe error, not an arbitrary raw decline payload. |
| 402 | `{"error":"authentication_required"}` | Customer authentication is required through the owning SDK flow; never log a client secret. |
| 409 | `{"error":"request_not_pending"}` | The request can no longer be authorised. |
| 409 | `{"error":"payment_method_required"}` | The SDK must collect or verify the card. |
| 409 | `{"error":"payment_reconciliation_pending"}` | The server is verifying the existing capture before a new payment can start. |
| 409 | `{"error":"authorisation_window_unavailable"}` | The original hold could not cover the request. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### create-refund

Owner ticket: P3-T07. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-CANCEL-07`, `RULE-PAY-11`, `RULE-PAY-04`, `RULE-ADMIN-03`.

Internal service only after the owning workflow has authorized the action. Derive amount, operation identity and deterministic idempotency key from persisted snapshots/work; never trust body amounts. No lock across Stripe. Unknown provider outcomes require reconciliation, not a fresh operation. operationId references an already authorized persisted cancellation/admin refund operation, not a client-selected amount or a mandated new table. Apply the appropriate cancellation or service-refund allocation, never both.

Shared request schema: `createRefundRequestSchema`.
Shared response schema: `createRefundResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "paymentId": "11111111-1111-4111-8111-111111111111",
  "operationId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "paymentId": "11111111-1111-4111-8111-111111111111",
  "refundId": "re_synthetic_example",
  "refundCents": 2000,
  "status": "partially_refunded"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 409 | `{"error":"refund_not_eligible"}` | Persisted operation is not authorized or the remaining captured amount does not permit it. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### create-review

Owner ticket: P4-T14. Caller: **user**. Roles: client.

Rules: `RULE-REVIEW-01`, `RULE-REVIEW-03`, `RULE-REVIEW-06`, `RULE-REVIEW-07`.

Booking client only, one review, half-star steps from 0.5 to 5, optional trimmed text, server-owned eligible outcome and configured review window.

Shared request schema: `createReviewRequestSchema`.
Shared response schema: `createReviewResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "rating": 4.5,
  "text": "On time, great fade."
}
```

200 response:

```json
{
  "reviewId": "88888888-8888-4888-8888-888888888888",
  "rating": 4.5,
  "barberRating": 4.83,
  "barberRatingCount": 38
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"review_already_exists"}` | A review already exists for this booking. |
| 409 | `{"error":"booking_not_reviewable"}` | Server-owned outcome is not eligible for review. |
| 409 | `{"error":"review_window_closed"}` | Configured review window has closed. |

### create-service-category

Owner ticket: P1-T10. Caller: **user**. Roles: admin.

Rules: `RULE-SERVICE-01`, `RULE-SERVICE-03`.

Audited admin mutation. Slug is stable; max price must exceed min. Values are integer cents, not a new launch catalogue or default pricing decision.

Shared request schema: `createServiceCategoryRequestSchema`.
Shared response schema: `createServiceCategoryResponseSchema`, `updateServiceCategoryResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "slug": "skin_fade",
  "displayName": "Skin Fade",
  "displayOrder": 2,
  "minPriceCents": 3500,
  "maxPriceCents": 17500
}
```

200 response:

```json
{
  "id": "55555555-5555-4555-8555-555555555555",
  "slug": "skin_fade",
  "displayName": "Skin Fade",
  "displayOrder": 2,
  "minPriceCents": 3500,
  "maxPriceCents": 17500,
  "archivedAt": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"slug_exists"}` | The slug is already assigned to a category. |

### create-stripe-connect-onboarding-link

Owner ticket: P1-T07. Caller: **user**. Roles: barber.

Rules: `RULE-ONBOARD-04`, `RULE-PAY-10`.

Own account only. Return/refresh destinations are server-configured, never arbitrary body URLs. The URL is short-lived; do not log it or expose a Stripe account id.

Shared request schema: `createStripeConnectOnboardingLinkRequestSchema`.
Shared response schema: `createStripeConnectOnboardingLinkResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{}
```

200 response:

```json
{
  "onboardingUrl": "https://connect.stripe.com/setup/s/synthetic-example",
  "expiresAt": "2026-11-02T01:00:00Z",
  "accountStatus": "pending"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"onboarding_complete"}` | Onboarding is already verified; refresh status rather than retrying a new link. |
| 409 | `{"error":"stripe_account_reconciliation_required"}` | An earlier account creation must be reconciled before retrying. |
| 502 | `{"error":"stripe_configuration_unsupported"}` | The account or sandbox does not support the required payout controls. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### decline-booking-request

Owner ticket: P2-T13. Caller: **user**. Roles: barber.

Rules: `RULE-REQUEST-05`, `RULE-REQUEST-06`, `RULE-REQUEST-07`.

Only the addressed barber can decline a pending, unexpired request. The optional reason must be too_far, unavailable, service_unavailable or other. Only the internal audit records the code. P3-T06 adds hold cancellation.

Shared request schema: `declineBookingRequestRequestSchema`.
Shared response schema: `declineBookingRequestResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "requestId": "22222222-2222-4222-8222-222222222222",
  "reason": "too_far"
}
```

200 response:

```json
{
  "requestId": "22222222-2222-4222-8222-222222222222",
  "status": "declined"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"request_not_pending"}` | Request was already accepted, declined, cancelled or expired. |

### expire-booking-request

Owner ticket: P2-T15. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `ADR-011`, `RULE-AVAIL-06`, `RULE-SCHED-02`, `RULE-REQUEST-06`.

Internal authenticated worker/service only, never a mobile/admin mutation endpoint. Recheck authoritative state and server-derived deadlines at execution; early/stale/duplicate work must not overwrite newer state. Applied=false reports a no-op, not a failed effect. Persist history/audit and recover dropped work; fixtures prove none of that enforcement. Acceptance that already committed must not be overwritten. P3-T06 wires hold cancellation.

Shared request schema: `expireBookingRequestRequestSchema`.
Shared response schema: `expireBookingRequestResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "requestId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "requestId": "11111111-1111-4111-8111-111111111111",
  "applied": true,
  "status": "expired"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |

### get-discovery-filters

Owner ticket: P2-T05. Caller: **user**. Roles: client.

Rules: `ADR-003`, `RULE-SCHED-04`, `RULE-DISCOVERY-06`, `RULE-DISCOVERY-07`.

Verified client only; public scheduling/discovery bounds, map refresh cadence and server time. Optional own active address resolves to label/point; unknown, foreign and archived IDs get the same field-level rejection. No unrelated configuration or address/contact data.

Shared request schema: `getDiscoveryFiltersRequestSchema`.
Shared response schema: `getDiscoveryFiltersResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{}
```

200 response:

```json
{
  "map": {
    "refreshIntervalMs": 2000
  },
  "serverNow": "2026-11-02T00:00:00Z",
  "scheduling": {
    "minimumLeadMinutes": 240,
    "maximumHorizonDays": 30
  },
  "radiusKm": {
    "min": 1,
    "max": 50
  },
  "address": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### get-public-barber-profile

Owner ticket: P1-T12. Caller: **user**. Roles: client.

Rules: `RULE-ONBOARD-05`, `RULE-ONBOARD-04`, `RULE-DISCOVERY-04`, `RULE-DISCOVERY-05`, `RULE-BARBER-PHOTO-01`, `CFG-BARBER-PHOTO-LIMITS`, `RULE-REVIEW-04`.

Client-only read of the P1-T06 public projection; current Connect gate required. Missing/incomplete/ineligible targets return profile:null. Active services are keyset-paged in catalogue order. Optional serviceCategoryId returns the current selectedService independently of that page (null if archived/unlisted), preserving price consistency for unchanged data without a route amount (P2-T06). Photo links expire using the existing photo config. Null/zero ratings are honest Phase 1 placeholders, not a client-written score. No discovery or booking eligibility is granted.

Shared request schema: `getPublicBarberProfileRequestSchema`.
Shared response schema: `getPublicBarberProfileResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "barberId": "44444444-4444-4444-8444-444444444444"
}
```

200 response:

```json
{
  "profile": {
    "barberId": "44444444-4444-4444-8444-444444444444",
    "displayName": "Marcus Example",
    "photoUrl": null,
    "approximateArea": {
      "id": "sal:2021:example",
      "label": "Richmond",
      "mapPoint": {
        "lat": -37.82,
        "lng": 145
      }
    },
    "rating": null,
    "ratingCount": 0,
    "bio": "Mobile barber serving the local area.",
    "yearsExperience": 10,
    "services": [
      {
        "id": "11111111-1111-4111-8111-111111111111",
        "serviceCategoryId": "55555555-5555-4555-8555-555555555555",
        "displayName": "Skin Fade",
        "description": "A skin fade.",
        "priceCents": 4550
      }
    ],
    "nextServicesCursor": null
  }
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### manage-client-addresses

Owner ticket: P1-T05. Caller: **user**. Roles: client.

Rules: `RULE-ADDRESS-01`, `RULE-ADDRESS-02`, `RULE-ONBOARD-02`, `ADR-001`.

Own saved addresses only. List active addresses, search directory candidates, or suggest nearby candidates with explicit device consent. The server resolves each saved point against the Australian directory. Write success returns server-owned onboarding state.

Shared request schema: `manageClientAddressesRequestSchema`.
Shared response schema: `manageClientAddressesResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "operation": "list"
}
```

200 response:

```json
{
  "operation": "list",
  "addresses": [],
  "nextCursor": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"address_archived"}` | An archived address cannot be edited. |

### mark-arrived

Owner ticket: P4-T04. Caller: **user**. Roles: barber.

Rules: `ADR-010`, `ADR-013`, `RULE-ETA-08`.

Assigned barber only, from on_the_way with verified captured payment and no open dispute or payment review hold. Accepts the booking ID without location. Writes status history and audit atomically.

Shared request schema: `markArrivedRequestSchema`.
Shared response schema: `markArrivedResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333"
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "status": "arrived"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"booking_not_found"}` | Booking is missing or belongs to another barber. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |

### mark-job-complete-by-barber

Owner ticket: P4-T07. Caller: **user**. Roles: barber.

Rules: `RULE-COMPLETE-01`, `RULE-COMPLETE-02`, `RULE-EARN-02`, `RULE-EARN-03`, `RULE-ETA-04`, `RULE-NOTIF-03`.

Assigned barber on an accepted paid_confirmed, on_the_way or arrived booking with verified capture and a pending earning. Records the configured server-side response deadline and a client notification intent and revokes ETA. An eligible repeat returns the original deadline.

Shared request schema: `markJobCompleteByBarberRequestSchema`.
Shared response schema: `markJobCompleteByBarberResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333"
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "status": "completed_by_barber",
  "clientRespondBy": "2026-08-05T05:11:22Z",
  "earningStatus": "pending"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"booking_not_found"}` | Booking is missing or belongs to another barber. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |

### mark-on-the-way

Owner ticket: P4-T03. Caller: **user**. Roles: barber.

Rules: `RULE-ETA-06`, `RULE-ETA-07`, `ADR-010`.

Assigned barber only. Accepted booking and verified capture required. Scheduled bookings use the configured barber service window. Accepts the booking ID and returns ETA unavailable without collecting location.

Shared request schema: `markOnTheWayRequestSchema`.
Shared response schema: `markOnTheWayResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333"
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "status": "on_the_way",
  "etaMinutes": null,
  "etaUnavailable": true
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"booking_not_found"}` | Booking is missing or belongs to another barber. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |
| 409 | `{"error":"already_on_the_way"}` | Booking is already on the way; no duplicate history, audit or notification event. |

### mark-payout-batch-paid

Owner ticket: P3-T11. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-EARN-06`, `RULE-EARN-07`, `RULE-PAY-06`.

Internal service only after the owning workflow has authorized the action. Derive amount, operation identity and deterministic idempotency key from persisted snapshots/work; never trust body amounts. No lock across Stripe. Unknown provider outcomes require reconciliation, not a fresh operation. Reconciliation only: require verified provider confirmation that ALL mapped bank payout items are paid, not just transfers created. Later bank failures append a correction; never erase history.

Shared request schema: `markPayoutBatchPaidRequestSchema`.
Shared response schema: `markPayoutBatchPaidResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "batchId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "batchId": "11111111-1111-4111-8111-111111111111",
  "status": "paid",
  "paidItemCount": 1
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 409 | `{"error":"payout_not_settled"}` | At least one mapped bank payout has not been confirmed paid. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### open-dispute

Owner ticket: P4-T09 / P4-T12. Caller: **user**. Roles: client, admin.

Rules: `RULE-DISPUTE-01`, `RULE-DISPUTE-02`, `RULE-DISPUTE-07`, `RULE-DISPUTE-08`, `RULE-COMPLETE-06`, `RULE-EARN-03`.

The booking client can submit within either server response window. A verified admin with an active dashboard session may open an operational dispute on an eligible fully captured booking while its earning remains pending, including outside the client window. The server writes one active dispute, its audit history and a durable admin notice atomically. Reason category and description are stored as trimmed text.

Shared request schema: `openDisputeRequestSchema`.
Shared response schema: `openDisputeResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "reasonCategory": "service_not_provided",
  "description": "Barber did not arrive."
}
```

200 response:

```json
{
  "disputeId": "77777777-7777-4777-8777-777777777777",
  "status": "open",
  "bookingStatus": "disputed",
  "earningStatus": "pending"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"dispute_already_open"}` | An open dispute already exists for this booking. |
| 409 | `{"error":"dispute_window_closed"}` | Client’s configured dispute window has closed. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |

### process-payout-batch

Owner ticket: P3-T11. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-EARN-05`, `RULE-EARN-06`, `RULE-EARN-07`, `RULE-PAY-09`, `CFG-PAYOUT-WORKER-OPERATIONS`.

Internal service only after the owning workflow has authorized the action. Derive amount, operation identity and deterministic idempotency key from persisted snapshots/work; never trust body amounts. No lock across Stripe. Unknown provider outcomes require reconciliation, not a fresh operation. The protected /sweep invocation accepts an empty body and recovers the database's due periods and items. An explicit batch call processes eligible work for that batch only. Transfer success leaves earnings queued until Stripe confirms the mapped standard bank payout. Ambiguous attempts reconcile using durable references and metadata before any new provider request.

Shared request schema: `processPayoutBatchRequestSchema`.
Shared response schema: `processPayoutBatchResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "batchId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "batchId": "11111111-1111-4111-8111-111111111111",
  "status": "processing",
  "paidItemCount": 0,
  "failedItemCount": 0,
  "queuedItemCount": 1
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 401 | `{"error":"unauthorized"}` | Missing internal credential. |
| 409 | `{"error":"payout_worker_not_configured"}` | No payout schedule is installed. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### queue-payout-batch

Owner ticket: P3-T10. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-EARN-07`, `ADR-011`.

Service role only. Queue the oldest due registered run using its original Australia/Sydney cut-off and saved config. A repeat of a period reports its recorded queue receipt; the status in that receipt describes enqueueing. Empty runs are recorded and return batchId=null and zero totals. The body carries no date or amount.

Shared request schema: `queuePayoutBatchRequestSchema`.
Shared response schema: `queuePayoutBatchResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{}
```

200 response:

```json
{
  "batchId": "11111111-1111-4111-8111-111111111111",
  "status": "queued",
  "scheduledCutoff": "2026-11-01T23:00:00Z",
  "itemCount": 1,
  "totalCents": 3600
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 401 | `{"error":"unauthorized"}` | Missing internal credential. |
| 409 | `{"error":"payout_not_due"}` | No registered run has reached its scheduled cut-off. |

### read-client-bookings

Owner ticket: P4-T14. Caller: **user**. Roles: client.

Rules: `RULE-CLIENT-BOOKING-VIEWS-01`, `RULE-REVIEW-02`, `RULE-REVIEW-06`.

Read the owned booking detail by bookingId or the bounded list by segment and optional cursor. Each item returns review eligibility, deadline and any existing review ID. Opt in with includeReviewDetails to receive the server evaluation time and the saved review on detail.

Shared request schema: `readClientBookingsRequestSchema`.
Shared response schema: `readClientBookingsResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "segment": "past"
}
```

200 response:

```json
{
  "page": {
    "items": [],
    "nextCursor": null
  }
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |

### refresh-stripe-connect-status

Owner ticket: P1-T09. Caller: **user**. Roles: barber.

Rules: `RULE-ONBOARD-04`, `RULE-CONNECT-STATUS-01`, `RULE-PAY-07`.

Own account only. Map current provider state using RULE-CONNECT-STATUS-01. Read both merchant and recipient capabilities and preserve the charges/payouts gates. An unlinked barber receives not_started with false flags. Never accept a client-selected status, Stripe account ID or identity documents.

Shared request schema: `refreshStripeConnectStatusRequestSchema`.
Shared response schema: `refreshStripeConnectStatusResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{}
```

200 response:

```json
{
  "accountStatus": "pending",
  "chargesEnabled": false,
  "payoutsEnabled": false,
  "detailsSubmitted": false
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 409 | `{"error":"stripe_refresh_in_progress"}` | Another refresh holds the account lease; retry after it completes. |
| 502 | `{"error":"stripe_unavailable"}` | Provider unavailable; do not report a money effect as successful. Reconcile unknown outcomes before retrying. |

### release-barber-earning

Owner ticket: P3-T04. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-EARN-02`, `RULE-EARN-03`.

Release a pending earning using persisted completion, verified cancellation refund, or an eligible admin resolution. Record the first availability time and append an audit entry. A retry returns the existing status with applied=false.

Shared request schema: `releaseBarberEarningRequestSchema`.
Shared response schema: `releaseBarberEarningResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "earningId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "earningId": "11111111-1111-4111-8111-111111111111",
  "applied": true,
  "status": "available",
  "barberNetCents": 3600
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 401 | `{"error":"unauthorized"}` | Missing internal credential. |
| 409 | `{"error":"dispute_open"}` | An open dispute prevents earning release. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |

### search-available-now-barbers

Owner ticket: P2-T04. Caller: **user**. Roles: client.

Rules: `RULE-DISCOVERY-01`, `RULE-DISCOVERY-05`, `RULE-RELY-06`, `RULE-SCHED-04`.

Supports Available Now and Scheduled branches. Input is the client’s service-address search point, not barber location. PostGIS filtering, configured radius/pagination bounds and SAL projection are server-side. Results expose only SAL mapPoint and distanceBand, never precise barber location, contact, address or Stripe identifiers. Empty result is 200, not an error.

Shared request schema: `searchAvailableNowBarbersRequestSchema`.
Shared response schema: `searchAvailableNowBarbersResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingType": "available_now",
  "serviceCategoryId": "55555555-5555-4555-8555-555555555555",
  "lat": -37.8226,
  "lng": 144.998,
  "radiusKm": 10,
  "cursor": null,
  "limit": 20
}
```

200 response:

```json
{
  "results": [
    {
      "barberId": "44444444-4444-4444-8444-444444444444",
      "displayName": "Marcus Example",
      "photoUrl": null,
      "approximateArea": {
        "id": "sal:2021:example",
        "label": "Richmond",
        "mapPoint": {
          "lat": -37.82,
          "lng": 145
        }
      },
      "rating": 4.8,
      "ratingCount": 37,
      "priceCents": 4500,
      "distanceBand": "2-5km",
      "availableUntil": "2026-11-02T01:00:00Z"
    }
  ],
  "nextCursor": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |

### send-final-completion-prompt

Owner ticket: P4-T11. Caller: **server**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `ADR-011`, `RULE-COMPLETE-04`, `RULE-COMPLETE-09`, `RULE-COMPLETE-10`.

Internal authenticated worker/service only, never a mobile/admin mutation endpoint. Recheck authoritative state and server-derived deadlines at execution; early/stale/duplicate work must not overwrite newer state. Applied=false reports a no-op, not a failed effect. Persist history/audit and recover dropped work; fixtures prove none of that enforcement. Publish the in-app warning and a durable push intent together. Preserve the full configured response window from the publication, including a delayed warning.

Shared request schema: `sendFinalCompletionPromptRequestSchema`.
Shared response schema: `sendFinalCompletionPromptResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333"
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "applied": true,
  "status": "completion_prompt_sent",
  "clientRespondBy": "2026-11-02T01:00:00Z"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 500 | `{"error":"internal_error"}` | Unexpected internal failure; persist/reconcile recoverable work, never blind retry unknown money effects. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |
| 409 | `{"error":"completion_timing_unavailable"}` | Verified timing evidence is missing. |
| 409 | `{"error":"completion_payment_unavailable"}` | Current payment or earning state does not permit publication. |

### start-available-now-session

Owner ticket: P2-T01. Caller: **user**. Roles: barber.

Rules: `RULE-AVAIL-01`, `RULE-AVAIL-02`, `RULE-AVAIL-08`, `RULE-RELY-06`.

Own session only. Recheck onboarding and current reliability under a parent-row lock. Atomically replace any prior active session. Session bounds come from CFG-AVAIL-SESSION-RADIUS-KM and CFG-AVAIL-SESSION-MAX-HOURS. RULE-AVAIL-05 is enforced at acceptance by P2-T12. GET on the same route is the P2-T02 owner-only state/config read (no query parameters), validated by ownAvailableNowStateSchema. Manual directoryId input resolves on the server.

Shared request schema: `startAvailableNowSessionRequestSchema`.
Shared response schema: `startAvailableNowSessionResponseSchema`, `updateAvailableNowSessionResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "radiusKm": 8,
  "availableUntil": "2026-08-05T09:00:00Z",
  "lat": -37.8136,
  "lng": 144.9631,
  "locationSource": "gps"
}
```

200 response:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "status": "active",
  "radiusKm": 8,
  "availableUntil": "2026-08-05T09:00:00Z",
  "locationSource": "gps",
  "approximateArea": {
    "id": "sal:2021:example",
    "label": "Melbourne"
  }
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 403 | `{"error":"onboarding_incomplete"}` | Barber is not yet eligible to publish availability. |
| 409 | `{"error":"barber_unavailable"}` | Current onboarding, reliability, cooldown or availability state prevents this action. |

### stop-available-now-session

Owner ticket: P2-T01. Caller: **user**. Roles: barber.

Rules: `RULE-AVAIL-03`.

Own session only. Does not cancel an accepted booking; response is the manually-disabled session projection.

Shared request schema: `stopAvailableNowSessionRequestSchema`.
Shared response schema: `stopAvailableNowSessionResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "sessionId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "status": "manually_disabled"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |

### stripe-webhook

Owner ticket: P1-T09 / P3-T03. Caller: **stripe**. Roles: no user role; authenticated internal service or verified provider only.

Rules: `RULE-PAY-07`, `RULE-PAY-06`, `RULE-PAY-10`, `RULE-PAY-16`.

Provider ingress. Verify Stripe-Signature against ORIGINAL RAW BYTES before JSON decoding or any write. Financial events acknowledge only after the minimal receipt commits; an authenticated background sweep reconciles current provider objects. Snapshot account.updated and Accounts v2 account, capability, requirements and closure events retain their verified refresh path. Duplicate and unrecognised events acknowledge 200. A required receipt or Connect refresh failure returns processing_failed. Personal provider fields and raw payloads are never persisted or logged.

Shared request schema: `stripeWebhookRequestSchema`.
Shared response schema: `stripeWebhookResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "id": "evt_synthetic_example",
  "type": "account.updated",
  "data": {
    "object": {
      "id": "acct_synthetic_example",
      "object": "account"
    }
  }
}
```

200 response:

```json
{
  "received": true
}
```

| Status | Error response | When |
| --- | --- | --- |
| 400 | `{"error":"invalid_signature"}` | Missing or invalid provider signature; no event parsing or data write. |
| 400 | `{"error":"invalid_event"}` | Verified event cannot be decoded safely. |
| 403 | `{"error":"sandbox_events_only"}` | Live provider events are excluded from this build. |
| 500 | `{"error":"processing_failed"}` | Verified event processing failed; no false acknowledgement of a required durable effect. |

### update-available-now-session

Owner ticket: P2-T01. Caller: **user**. Roles: barber.

Rules: `RULE-AVAIL-02`, `RULE-AVAIL-08`, `RULE-RELY-06`.

Own active session only; validate future available-until and current eligibility server-side, never infer eligibility from body state. A manual directoryId resolves server-side; keepLocation=true preserves the own stored point. Location variants are mutually exclusive.

Shared request schema: `updateAvailableNowSessionRequestSchema`.
Shared response schema: `startAvailableNowSessionResponseSchema`, `updateAvailableNowSessionResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "radiusKm": 10,
  "availableUntil": "2026-08-05T09:00:00Z",
  "lat": -37.8136,
  "lng": 144.9631,
  "locationSource": "manual",
  "sessionId": "11111111-1111-4111-8111-111111111111"
}
```

200 response:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "status": "active",
  "radiusKm": 10,
  "availableUntil": "2026-08-05T09:00:00Z",
  "locationSource": "manual",
  "approximateArea": {
    "id": "sal:2021:example",
    "label": "Melbourne"
  }
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |
| 409 | `{"error":"barber_unavailable"}` | Current onboarding, reliability, cooldown or availability state prevents this action. |
| 403 | `{"error":"onboarding_incomplete"}` | Barber is not yet eligible to publish availability. |

### update-eta

Owner ticket: P4-T05. Caller: **user**. Roles: barber.

Rules: `RULE-ETA-02`, `RULE-ETA-03`, `RULE-ETA-04`, `RULE-ETA-05`, `RULE-ETA-09`, `RULE-ETA-10`.

Assigned barber only. Start or prepare requests obtain a single-use foreground sampling permit when due. Sample uses private destination and server-side Google Routes. Fresh ETA has calculation and expiry timestamps and is delivered without replay. Pause stops this foreground session; stop revokes sharing. Neither coordinates nor duration are persisted.

Shared request schema: `updateEtaRequestSchema`.
Shared response schema: `updateEtaResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "action": "sample",
  "samplePermit": "33333333-3333-4333-8333-333333333333",
  "lat": -37.8136,
  "lng": 144.9631
}
```

200 response:

```json
{
  "bookingId": "33333333-3333-4333-8333-333333333333",
  "etaMinutes": 12,
  "etaUpdatedAt": "2026-08-05T04:11:22Z",
  "etaExpiresAt": "2026-08-05T04:14:22Z"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"invalid_status_transition"}` | Current server-owned state does not permit the requested action. |

### update-review-admin-visibility

Owner ticket: P4-T14. Caller: **user**. Roles: admin.

Rules: `RULE-REVIEW-04`, `RULE-REVIEW-05`, `ADR-013`.

Requires an active admin dashboard session. Audited hide/unhide with a reason; recompute the public rating server-side.

Shared request schema: `updateReviewAdminVisibilityRequestSchema`.
Shared response schema: `updateReviewAdminVisibilityResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "reviewId": "11111111-1111-4111-8111-111111111111",
  "visible": false,
  "reason": "Review contains personal contact information."
}
```

200 response:

```json
{
  "reviewId": "11111111-1111-4111-8111-111111111111",
  "visible": false,
  "auditLogId": "11111111-1111-4111-8111-111111111111"
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |

### update-service-category

Owner ticket: P1-T10. Caller: **user**. Roles: admin.

Rules: `RULE-SERVICE-03`, `RULE-SERVICE-04`, `RULE-SERVICE-06`.

Update a category without changing booking snapshots. Slug is not an update input. Reject bounds excluding active barber prices; archived services do not block. Omitted description is preserved.

Shared request schema: `updateServiceCategoryRequestSchema`.
Shared response schema: `createServiceCategoryResponseSchema`, `updateServiceCategoryResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "id": "55555555-5555-4555-8555-555555555555",
  "displayName": "Skin Fade",
  "displayOrder": 2,
  "minPriceCents": 3500,
  "maxPriceCents": 17500
}
```

200 response:

```json
{
  "id": "55555555-5555-4555-8555-555555555555",
  "slug": "skin_fade",
  "displayName": "Skin Fade",
  "displayOrder": 2,
  "minPriceCents": 3500,
  "maxPriceCents": 17500,
  "archivedAt": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"not_found"}` | Requested entity is missing or not accessible; never expose another user’s record. |
| 409 | `{"error":"slug_immutable"}` | An attempt was made to change the category’s stable slug. |
| 409 | `{"error":"category_price_conflict"}` | The proposed range would exclude an active barber price; correct the affected active prices first. |

### upsert-barber-service

Owner ticket: P1-T11. Caller: **user**. Roles: barber.

Rules: `RULE-SERVICE-02`, `RULE-SERVICE-03`, `RULE-SERVICE-04`, `RULE-SERVICE-05`, `RULE-SERVICE-06`, `ADR-013`.

Own service only, keyed by the verified barber and category. Reuse the service ID on reactivation; enabled=false archives. Server checks current category bounds atomically; booking snapshots never change. Actual mutations append previous/new audit values.

Shared request schema: `upsertBarberServiceRequestSchema`.
Shared response schema: `upsertBarberServiceResponseSchema`.
Exports: [packages/validation contracts](../../packages/validation/src/contracts/index.ts). Payload types are z.infer, not parallel interfaces.

Request (decoded envelope only for Stripe):

```json
{
  "serviceCategoryId": "55555555-5555-4555-8555-555555555555",
  "priceCents": 4500,
  "enabled": true
}
```

200 response:

```json
{
  "id": "99999999-9999-4999-8999-999999999999",
  "serviceCategoryId": "55555555-5555-4555-8555-555555555555",
  "priceCents": 4500,
  "enabled": true,
  "archivedAt": null
}
```

| Status | Error response | When |
| --- | --- | --- |
| 401 | `{"error":"unauthenticated"}` | Missing or invalid verified user JWT. |
| 403 | `{"error":"forbidden"}` | Caller lacks the required role, ownership or internal-service permission. |
| 422 | `{"error":"validation_failed","fields":{"_request":"Invalid request or server-side business validation"}}` | Malformed input or server-side business validation failed; fields identifies invalid inputs. |
| 500 | `{"error":"internal_error"}` | Unexpected failure; safe error only, no internals or provider payload. |
| 404 | `{"error":"category_unavailable"}` | Category missing or archived. |
