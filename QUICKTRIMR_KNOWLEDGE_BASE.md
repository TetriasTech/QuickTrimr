# QuickTrimr Knowledge Base

> **The three files work together:**
>
> | File | Role |
> |---|---|
> | `QUICKTRIMR_KNOWLEDGE_BASE.md` | **This file. Upstream source of truth** — product rules, architecture decisions, open decisions, workflow. |
> | `QUICKTRIMR_BACKLOG_README.md` | The tickets that implement what is written here. Source of truth for tickets; Jira is a projection of it. |
> | `QUICKTRIMR_TICKET_PROMPT.md` | The prompt used to hand a ticket to an AI agent. Enforces the §1.3 sync contract at the point of work. |
>
> To implement a ticket, do not paste it at an agent. Paste `QUICKTRIMR_TICKET_PROMPT.md` and name the ticket id.

---

## 1. How to Use This File

### 1.1 For implementation agents

This document is the product and engineering source of truth for QuickTrimr.

1. Read this knowledge base first, then read `QUICKTRIMR_BACKLOG_README.md`.
2. Do not invent product behaviour. If a rule is not written here, it is not decided.
3. Do not implement anything marked future scope (§16) or unresolved (§14).
4. Prefer shared types, shared validation, shared business rules, and shared UI primitives.
5. Sensitive marketplace logic is server-side, never frontend-controlled (`ADR-001`).
6. If a decision is genuinely unclear, stop and raise it as a new `TBC-*` entry in §14. Do not guess and do not leave a silent TODO.

Conflict priority, highest first:

1. User-confirmed decisions in this file.
2. `QUICKTRIMR_BACKLOG_README.md`.
3. The accepted QuickTrimr proposal.
4. Implementation assumptions.

### 1.2 Stable IDs — how this file is referenced

Every rule a ticket can depend on has a **stable ID**. Backlog tickets cite these IDs, never section numbers, so this file can be reordered or renumbered without breaking a single ticket.

| Prefix | Meaning | Example |
|---|---|---|
| `ADR-*` | Architecture decision | `ADR-006` |
| `RULE-*` | Product rule | `RULE-AVAIL-04` |
| `CFG-*` | Configurable value | `CFG-COMMISSION-PCT` |
| `ENUM-*` | Status set | `ENUM-BOOKING-STATUS` |
| `ROLE-*` | Role and permissions | `ROLE-BARBER` |
| `TBC-*` | Unresolved decision | `TBC-COMMISSION-PCT` |

Rules:

- **IDs are permanent.** Never renumber, never reuse. To retire a rule, mark it `SUPERSEDED BY <id>` and leave it in place.
- **Never delete a `TBC-*`.** When it is decided, convert it in place to a `RULE-*` or `CFG-*` and leave a `RESOLVED → <id>` pointer behind, so tickets citing the old ID still lead somewhere.
- Tickets cite IDs in their `knowledgeBase:` field. The traceability table at the bottom of the backlog is **generated** from those citations — do not maintain a ticket list inside this file.

### 1.3 The sync contract

This file and the backlog must never disagree. Three rules keep them honest:

1. **This file is upstream.** A ticket implements a rule; a ticket never invents one. If a ticket needs a rule that does not exist here, the rule is added here first, in the same pull request.
2. **Changing a rule here means revisiting its tickets.** Find them in the backlog's traceability table, under the ID you changed. Every one of them is either still correct or needs a follow-up ticket. Record which, in the pull request.
3. **The backlog file is the source of truth for tickets. Jira is a projection.** Jira issues are created from the backlog and linked back by `jiraKey`. If a Jira issue and the backlog disagree, the backlog wins and Jira is corrected — never the reverse.

---

## 2. Product Identity

**Product name:** QuickTrimr
**Delivery team:** Tetrias Tech
**Engineers:** Tony and Andrew
**Product type:** Two-sided barber marketplace, mobile-first.

- `RULE-BRAND-01` — On 2026-11-21 Andrew explicitly delegated a provisional premium demo identity and UI polish to the designer/engineer, and confirmed there is no existing client colour preference to preserve. The chosen direction is deep forest, warm ivory and citrus with a custom Q symbol and editorial typography. This is a replaceable presentation system, not final client sign-off. Keep palette, type roles, mark geometry and asset references centralized; future client changes must not require rewriting feature logic. Preserve implemented tasks, access controls, truthful availability/rating/price copy and accessibility. Brand artwork is illustrative, never a real provider profile, review or availability claim. See `docs/brand/README.md`.

- `RULE-OPS-PROVIDER-OWNERSHIP` — Supabase, Stripe and Google Cloud resources are customer-owned under **joel@quicktrimr.com**, as confirmed by Andrew during Phase 0 setup. On 2026-11-20 Andrew also confirmed customer ownership of the Sentry account under that email during P2-T03 preparation. This does not select a worker-alert recipient or approve paid monitoring. The account and selected resource must be checked before configuration. Account creation alone does not establish that the ticket's integrations, restrictions or billing controls have been provisioned or verified.
- `RULE-OPS-EXPO-DEVELOPMENT-PUSH` — Andrew authorized the Joel-owned `@quicktrimr/quicktrimr` Expo project and the separate Firebase Spark project `quicktrimr-push-dev` for the Android development app `com.quicktrimr.dev`. Use a dedicated service identity with Firebase Cloud Messaging API Admin on that Firebase project only. Keep the FCM key in Expo's credential store. The ignored local `google-services.json` contains Android client configuration. Use a disposable account on the local backend and generic content for test alerts. Staging and production configuration belong to `P6-T09` and `P6-T10`.
- `RULE-OPS-AVAIL-WORKER-TEST` — Andrew approved a dedicated customer-owned hosted Supabase test project and external monitoring for `P2-T03` on 2026-11-20. Use only `CFG-AVAIL-WORKER-TEST-PROJECT`, verified empty before deployment, and the dedicated backend project in `CFG-AVAIL-WORKER-MONITOR`; the customer completed Sentry signup with US storage. Feature-branch deployment is permitted only to that isolated non-production test target, as a narrow exception to the normal main-only hosted workflow. Recheck ownership, target identity and absence of real customer data before deployment. Andrew explicitly authorized worker alerts to `CFG-AVAIL-WORKER-ALERT-EMAIL`. Keep the Developer plan and its one included Cron monitor; do not depend on trial-only features or create paid resources. Keep `SENTRY_WORKER_DSN` server-only and separate from future public mobile/admin ingestion settings. Send only operational counts, status and timing; no user/request/booking identifiers, addresses, contacts, auth credentials or raw payloads. Local laboratory results do not discharge the hosted test requirement. Verified account access and configuration are prerequisites, not evidence that the feature's deployment or alerts passed.
- `RULE-OPS-REQUEST-EXPIRY-VERIFICATION` — Andrew approved Option A for `P2-T15` on 2026-11-26. Verify with real local Supabase and pg_cron, disposable data, a separately running monitor and a local test alert receiver. Include detection while both expiry schedules are paused. Hosted deployment and provider alert delivery are outside this approval.
- `RULE-OPS-DEV-PLACEHOLDERS` — On 2026-10-14 Andrew authorized development placeholders because final app IDs and callback domains do not yet exist. Use `CFG-DEV-MOBILE-IDENTIFIERS` and `CFG-DEV-PROVIDER-URLS` for this setup. They authorize local development only, not production domains, release signing or store publication. Derive Android's real signing SHA-1 from the selected development keystore; never invent a fingerprint. Placeholder callbacks must become working local probe routes before they count as verified integration evidence.
- `RULE-OPS-STRIPE-SANDBOX-ACK` — On 2026-10-15 Andrew explicitly authorized submitting the reviewed refunds/chargebacks acknowledgement in the dedicated Quick Trimr sandbox. The disclosed responsibilities cover refunds, chargebacks, fines, seller compliance/support and unrecovered connected-account negative balances; the dialog also discloses Radar Pro plan rates of A$0.13 per screened transaction and A$7 per connected account. This approves that sandbox acknowledgement only, not live activation, live billing/plan acceptance or production legal terms. These displayed provider rates are an observation, not a tunable QuickTrimr config value or proof of actual sandbox billing. Record the saved acknowledgement and verify the actual Connect controls; approval alone does not complete `P0-T18`. Customer live confirmation remains `P6-T11`.
- `RULE-OPS-STRIPE-TEST-ONBOARDING` — On 2026-10-15 Andrew explicitly approved the separate connected-account terms and completion of Stripe-hosted onboarding for the synthetic P0-T18 Express fixture `acct_1UQZXTJHIzBQ6oGf` in the dedicated customer sandbox. Use Stripe test data only, never Joel's or a real barber's personal or bank details. This permits the reviewed test flow, not live activation, real-business declarations or production legal acceptance. Recheck provider capabilities, payout controls and actual callback delivery afterward; completing the form alone does not prove account eligibility or complete `P0-T18`.
- `RULE-OPS-GOOGLE-DEV-DEFERRAL` — On 2026-10-20 Andrew approved deferring Google development billing and its remaining provider verification from `P0-T18` to the Tony-owned foundation follow-up `P0-T20`. Keep the existing customer-owned `quicktrimr-dev` project unbilled until that follow-up is undertaken. Preserve the approved development budget, alert and quota policy; approval is not evidence that settings were applied. The customer must enter payment details and accept billing terms personally. `P0-T18` retains its Stripe acceptance criteria and the unbilled-project handoff; it is not complete merely because Google work moved. This is a narrow Phase 0 sequencing exception: unrelated work may proceed only after its own readiness gate passes, while Google map rendering and ETA remain blocked until `P0-T20` has actual API, restricted-key and budget/quota evidence. Client service-address lookup uses its independently licensed source under `RULE-ADDRESS-01`. No staging/production approval or waiver of end-to-end testing is granted.
- `RULE-OPS-STAGING` — Andrew approved dedicated customer-owned staging resources. Use a Supabase Free project in Sydney if the customer organization has capacity, a dedicated Render Free web service for the admin dashboard, Stripe test-mode payments with a staging signing secret, and environment-specific Google, Sentry and PostHog destinations. Andrew approved Render Free without a payment method for the initial staging deployment. A later move to Joel's Vercel Pro team can proceed when Joel's payment details are available and the team is activated. Use reviewed code and migrations from main, and keep staged accounts and marketplace data synthetic. The existing worker test project retains its purpose. The owner handles any subscription activation or billing terms. Stage credential values belong in the corresponding provider's secret store, with only restricted public-tier configuration exposed to clients.
- `RULE-OPS-STAGING-ISOLATION` — For existing production destinations, verify the separation boundary with a read-only check. Where a production destination does not exist, verify the deployed staging credential scope and demonstrate denial against an independent non-production destination. Record the absent production destination explicitly. `P6-T11` must repeat the boundary check against the actual production destination before release. Never use production data or credentials in staging, exercise a production write, or interpret non-production denial as a direct production result.

QuickTrimr connects clients who need a haircut with barbers who travel to them. A client either requests a barber **immediately** (Available Now) or **for a future time** (Scheduled). The barber accepts or declines.

**Previous proposal name: QuikTrim.** Do not use `QuikTrim` in code, comments, documentation, tickets, UI text, branch names, folders, or Jira issues, except when explicitly referring to legacy proposal context.

The team deliberately undercharged commercially. That is a commercial decision and it does not lower the engineering standard: this is real money, real home addresses, and a stranger arriving at a client's door.

---

## 3. Product Components

QuickTrimr has three deliverables.

### 3.1 Mobile app

One Expo React Native app carrying both journeys, role-switched: client signup, addresses, discovery, Available Now and Scheduled requests, payment, booking views, ETA, completion, disputes, reviews — and barber onboarding, Stripe Connect, service and pricing setup, Available Now sessions, request inbox, accept/decline, on-my-way, completion, earnings.

### 3.2 Admin dashboard

Web-only Next.js operations dashboard covering clients, barbers, verification and Stripe Connect status, service categories, booking requests, bookings, payments, earnings, payout batches, refunds, disputes, reliability state and events, reviews, audit logs, and platform analytics.

Admin is web-only. There is no admin surface in the mobile app.

### 3.3 Wix marketing website

Final-stage marketing and credibility site only.

Wix must not power authentication, bookings, payments, admin, booking lifecycle, or any marketplace logic.

---

## 4. Technology Stack

| Area | Technology |
|---|---|
| Mobile app | Expo React Native + TypeScript |
| Mobile routing | Expo Router |
| Server state | TanStack Query |
| Local UI state | Zustand |
| Forms | React Hook Form |
| Validation | Zod |
| Admin dashboard | Next.js + TypeScript |
| Admin UI | Tailwind CSS + shadcn/ui |
| Admin tables | TanStack Table |
| Repo | TypeScript monorepo |
| Database | Supabase Postgres |
| Geo / location search | PostGIS |
| Auth | Supabase Auth |
| Access control | Supabase RLS |
| Backend/API runtime | Supabase Edge Functions |
| Storage | Supabase Storage |
| Payments | Stripe Payments |
| Marketplace payouts | Stripe Connect |
| Barber identity | Stripe Connect hosted onboarding |
| Client identity | Not at launch; architecture Stripe Identity-ready (`ADR-005`) |
| Push | Expo Notifications |
| Maps | Google Maps SDK |
| Address search | Google Places API |
| ETA | Google Routes API |
| Workflows / timers | Supabase `pg_cron` with database-backed due-state sweeps (`ADR-011`) |
| Mobile builds | Expo EAS |
| Admin hosting | Vercel for production. Render Free for staging under `RULE-OPS-STAGING`. |
| Marketing | Wix |
| Analytics / flags | PostHog |
| Monitoring | Sentry |
| CI/CD | GitHub Actions |

---

## 5. Architecture Decisions

### ADR-001 — Supabase is infrastructure, not casual frontend CRUD

Supabase Postgres, Auth, Storage, RLS, PostGIS and Edge Functions are the backend. A separate custom backend is not required at launch.

**The constraint that matters:** Supabase must not be used as a frontend-controlled CRUD backend. Every sensitive marketplace action goes through an Edge Function that validates auth, role and input server-side.

Sensitive actions: booking request creation, acceptance, decline, expiry, cancellation, payment authorisation, capture, refund, payout release, completion, disputes, admin overrides, reliability consequences, ETA calculation, and Stripe webhooks.

RLS is the access model. A table without RLS is a bug, not an oversight.

### ADR-002 — Edge Functions are thin controllers

Edge Functions are the API layer for launch. They authenticate, authorise, validate with Zod, delegate to a service, and shape the response. They are not the place business rules live.

They must be structured like a real backend, not one-file scripts:

```txt
supabase/functions/
  create-booking-request/index.ts
  accept-booking-request/index.ts
  stripe-webhook/index.ts
  update-eta/index.ts
  _shared/
    auth/  errors/  logging/  responses/  validation/  services/
```

Structuring them this way is what makes a later extraction into a dedicated backend possible without a rewrite.

### ADR-003 — No Redux

State is split by kind, and the split is not negotiable per-feature:

| State | Tool |
|---|---|
| Server data | TanStack Query |
| Temporary local UI/app state | Zustand |
| Form state | React Hook Form |
| Validation | Zod |

Server data is never mirrored into Zustand. Payment state, booking status and verification status are server truth and are read through TanStack Query only.

Redux is not banned forever, but introducing it requires a decision recorded here first.

### ADR-004 — No Uber-style live tracking

QuickTrimr does not implement continuous live tracking. It costs more, drains battery, complicates permissions, and creates a privacy surface the product does not need.

**Replacement:** controlled ETA updates that begin only when the barber taps "I'm on my way" and stop when the booking is no longer active (`RULE-ETA-*`).

The UI must not imply live tracking it does not do.

### ADR-005 — Client Stripe Identity is not required at launch

Clients can sign up, browse, request, and pay without identity document verification. The friction is not worth it at launch.

**Implementation requirement:** the profile model carries verification-ready fields and a `verification_status` from day one (`ENUM-VERIFICATION-STATUS`), so enabling Stripe Identity later is a flow change, not a schema migration.

Barbers are different: Stripe Connect onboarding is required before they can be paid (`RULE-ONBOARD-04`).

### ADR-006 — Authorise at request, capture on acceptance

When a client submits a request, the payment is **authorised** with a manual-capture PaymentIntent. When the barber accepts, it is **captured**.

The client must not have to come back and pay after acceptance, and the barber must not accept a job only to find the payment fails.

```txt
Client submits request   → payment authorised / held
Barber accepts           → payment captured, booking confirmed
Booking completes        → barber earning moves pending → available
Payout run               → money moves to the barber's bank
```

Authorisation lifetime constrains only the pending request window. A Scheduled request may remain pending for up to `CFG-SCHED-EXPIRY-HOURS`; acceptance captures the payment immediately, even when the appointment is days away. A confirmed Scheduled booking therefore does not retain an uncaptured authorisation until the appointment. Its booking horizon is an operational limit on advance capture and stale plans, not an authorisation-lifetime limit (`RULE-SCHED-04`).

### ADR-007 — Monorepo with shared contracts

One TypeScript monorepo. Shared types in `packages/shared`, shared Zod schemas in `packages/validation`, shared UI primitives in `packages/ui` (§7).

A constant, status string, or validation shape that exists in two of mobile / admin / functions is a defect. The shared package is what lets two engineers work in parallel without agreeing verbally on a payload shape.

### ADR-008 — Location filtering is PostGIS, server-side

Barber discovery filters by geography **in the database**, using PostGIS. Never fetch a set of barbers and filter by distance on the device.

Google Routes and Places are called **from Edge Functions only**. Server API keys never reach the mobile bundle.

### ADR-009 — Money is integer cents, snapshotted per booking

All monetary values are integer cents. A float in a money path is a defect, not a rounding preference.

Every booking stores its own snapshot of:

- the service price at request time,
- the commission percentage at request time (`CFG-COMMISSION-PCT`),
- the resulting gross, commission, and barber net.

A barber changing their prices, or an admin changing the commission, must never alter an existing booking's financial record. The snapshot is what makes that true.

### ADR-010 — Statuses are backend-controlled and written to history

Booking status is set by backend logic only. A mobile app or admin frontend never writes a status directly.

Every transition writes a row to `booking_status_history` with the actor, the previous status, the new status, and the reason. That table, plus `audit_logs` (`ADR-013`), is how a payment dispute gets reconstructed six weeks later.

Illegal transitions are rejected server-side, not merely hidden in the UI.

### ADR-011 — Supabase pg_cron with database-backed due-state sweeps

QuickTrimr's core rules are timers, and there are a lot of them: a 5-minute Available Now expiry, a 2-hour Scheduled expiry, a 1-hour client completion window, a 6-hour no-action warning, a further 1-hour dispute window, throttled ETA refreshes, and a batched payout run.

**No client-side timers, ever.** A device that is backgrounded, offline, or uninstalled must not be able to prevent a request expiring or an earning releasing.

Scheduled work must:

- re-check state at execution time — the schedule is a hint, the database is the truth;
- be idempotent, because it will fire twice;
- have a reconciliation path that catches a dropped schedule.

**Confirmed by Andrew on 2026-10-03 (P0-D07, Option A):** use Supabase `pg_cron` for
server-side wake-ups, with bounded, indexed scans of authoritative due state and server-side
handlers. Each entity has a persisted server-derived deadline; **do not create a recurring cron
job per entity**. A fixed set of schedules drives the work. Inngest and Trigger.dev are not launch
runtime dependencies. This selects the architecture, not a deployed production engine.

- **The database decides eligibility.** Recheck current state and the authoritative deadline
  inside the conditional transition. Early wake-ups must not apply an effect or discard the
  pending obligation; stale/cancelled work no-ops. Cancelling a wake-up is an optimization, not
  access control or the protection against a stale expiry overwriting committed acceptance.
- **Durable effects, not exactly-once scheduling.** Database-local state changes and their
  append-only history/audit records commit together. Persist operation identity and recoverable
  work/attempt state for external effects. Claim and commit before a provider call, release the
  lock, then reconcile/persist the result. Never hold a database lock across a network call
  (`RULE-PAY-09`). Money calls retain deterministic server-derived keys and durable provider
  references; an unknown result must not become a blind retry or a false success.
- **Recovery scans authoritative entities as well as work records.** A missing work row,
  dropped wake-up, expired worker claim or interrupted run must not strand an obligation.
  Recovery reuses the original operation identity and current state guards. Notifications are
  durably recorded with the triggering change and dispatched after commit; send failure never
  rolls back that change (`RULE-NOTIF-03`).
- **Operations are part of each vertical slice.** Version schedule/permission setup in migrations
  or deployment configuration; authenticate server-only handlers and deny mobile access to
  worker controls. Record safe run/outcome evidence, monitor oldest overdue work and failed runs,
  and independently alert on a stale worker heartbeat so a stopped scheduler can be detected.
  Bound/index claims and avoid outbound calls on empty ticks. Keep business-rule calculations
  pure in `packages/domain`; reuse shared worker/auth/logging patterns rather than a second
  copy of policy in SQL or each controller.
- **Timing and configuration remain explicit.** Product deadlines come from their existing
  `CFG-*` values; preserve deadline/config evidence across retries. Weekly payouts retain
  `CFG-PAYOUT-SCHEDULE`'s Australia/Sydney calendar, DST and original scheduled cut-off
  (`RULE-EARN-07`), never fixed-UTC or worker-start-time substitution. The lab's one-second
  cadence and the cost model's ten-second/minute intervals are not production defaults.
  Owning build tickets must record and validate operational cadence, batch/concurrency and
  alert/retention settings before deployment, including sub-minute expiry behavior under a
  stated peak workload; they must not silently change a business deadline to meet that test.
- **Test the real mechanism and the boundaries.** Use private controlled-clock tests plus a
  real-time scheduler smoke test, repeated parallel delivery, cancellation/stale-state denial,
  dropped-work and interrupted-run recovery. Production accepts no client-supplied clock.

The `P0-D07` decision record contains measured local Supabase/Inngest proofs and the cost and
switching analysis. Andrew also explicitly approved **documentation-only evaluation of the
unselected Trigger.dev candidate**; it was not run. This scope amendment does not waive live
integration, security, recovery, monitoring or capacity tests in the owning build tickets.
The choice resolves `TBC-WORKFLOW-ENGINE`; it does not assert a production latency SLA.

### ADR-012 — Vertical feature ownership

Each ticket has exactly one named owner who delivers it end to end: migration → RLS → Edge Function → mobile/admin UI → tests.

There is no "backend person" to hand off to, no "Shared" owner, and no separate integration ticket to defer the hard part into. A ticket is done when the feature works in the running app.

This replaces the previous backlog's stream model (`Owner stream: Shared`), which produced tickets nobody owned and integration nobody scheduled.

### ADR-013 — Audit logs for sensitive actions, append-only

Every sensitive action writes an audit log: booking status changes, payment state changes, refunds, dispute creation and resolution, admin actions, barber verification and Stripe Connect status changes, reliability consequences, payout status changes, manual overrides, and service category changes.

An audit row records actor id, actor role, action, entity type, entity id, previous value, new value, reason where required, timestamp, and safe metadata.

**Audit logs are append-only.** A correction is a new row. Never a card number, never a secret, never a raw Stripe payload.

### ADR-014 — QuickTrimr is the product and repository identity

The customer-facing product name is **QuickTrimr**. The GitHub repository is
`TetriasTech/QuickTrimr`, the monorepo package scope is `@quicktrimr/*`, and new project labels use
`quicktrimr`.

The existing Jira project key remains `TRIMR`, and existing issue keys such as `TRIMR-21` remain
unchanged. Those are stable external identifiers, not customer-facing branding. The Jira project
display name, epic summaries, issue content, and labels use QuickTrimr. Existing issues are updated
in place; they are never deleted or duplicated to obtain new keys.

---

## 6. Team and Workflow

QuickTrimr is built by **Tony and Andrew** in one monorepo.

### 6.1 Feature ownership

Ownership is vertical (`ADR-012`). One named owner per ticket.

**Tony — money and trust.** Stripe payments, webhooks, capture, refunds, earnings, payout batches, cancellations, disputes, reliability, the workflow engine, schema and RLS foundations, admin dashboard, roles and access control, audit logging.

**Andrew — the marketplace.** Auth, profiles, addresses, client and barber onboarding, service catalogue and pricing, Available Now sessions, discovery and search, booking requests, request inbox, accept/decline surfaces, booking and job views, ETA display, completion flows, reviews, notifications, analytics, mobile shell and shared UI, Wix.

- `RULE-DEV-PHASE1-OWNERSHIP` — Andrew confirmed that he and Tony agreed Andrew would take over project delivery. Andrew is the sole named owner and Jira assignee for all Phase 1 work, including its admin-auth and Stripe Connect slices. This supersedes the default division of work for Phase 1; it does not change delivery or security requirements, prerequisites, or the named owners on tickets in other phases.

- `RULE-DEV-PHASE2-OWNERSHIP` — On 2026-11-20 Andrew instructed that all Phase 2 tickets be created in Jira and assigned to him. Andrew is the sole named owner and Jira assignee for all 15 Phase 2 tickets (`P2-T01`–`P2-T15`), including request acceptance and expiry, and the Phase 2 Jira epic. This supersedes the default division of work for Phase 2 only. Delivery, security and readiness requirements and dependency ordering are unchanged; creating tickets does not start them or close their dependencies. Other phases retain their recorded ownership, including the existing Phase 1 handover.

- `RULE-DEV-PHASE3-OWNERSHIP` — On 2026-11-26 Andrew requested creation and assignment of all Phase 3 work. Andrew is the sole named owner and Jira assignee for all 12 Phase 3 tickets (`P3-T01`–`P3-T12`) and the Phase 3 Jira epic. The handover covers payments, earnings, cancellations, payouts and reliability. The existing delivery, security, readiness and dependency requirements apply to each ticket.

- `RULE-DEV-PHASE4-OWNERSHIP` — On 2026-11-30 Andrew requested creation and assignment of all Phase 4 work. Andrew is the sole named owner and Jira assignee for all 15 Phase 4 tickets (`P4-T01`–`P4-T15`) and the Phase 4 Jira epic. This includes auto-completion, disputes and reviews. The existing delivery, security, readiness and dependency requirements apply to each ticket.

- `RULE-DEV-PHASE5-OWNERSHIP` — On 2026-12-03 Andrew requested creation and assignment of all Phase 5 work. Andrew is the sole named owner and Jira assignee for all 13 Admin Dashboard tickets (`P5-T01`–`P5-T13`) and the Phase 5 Jira epic. The existing delivery, security, readiness and dependency requirements apply to each ticket.

- `RULE-DEV-PHASE6-OWNERSHIP` — On 2026-12-11 Andrew requested creation and assignment of all Phase 6 work. Andrew is the sole named owner and Jira assignee for all 11 Phase 6 tickets (`P6-T01`–`P6-T11`) and the Phase 6 Jira epic. The handover covers notifications, analytics, monitoring, QA, staging and release preparation. The existing delivery, security, readiness and dependency requirements apply to each ticket.

### 6.2 Shared foundations

Shared constants, enums, Zod schemas and UI primitives are built **first**, in Phase 0, because both engineers build against them. They still have one owner each; they are just sequenced early.

### 6.3 Anti-blocking rules

- Define the shared contract before the code that consumes it.
- Every API contract has a worked request and response example. That example is what unblocks the other engineer.
- Mobile screens run against mock data while a function is being built.
- Admin pages run against seed data.
- Migrations ship with the feature that needs them, not in a big-bang schema ticket.
- Avoid both engineers editing the same large file.

### 6.4 Definition of ready

A ticket may not start until:

- It has exactly one named owner — `Tony` or `Andrew`.
- Every ticket in `dependsOn:` is closed.
- Every ID in `blockedByTbc:` is resolved in §14.
- Every ID in `knowledgeBase:` exists in this file, **including reserved rules** (§9's *Pending rules* table).
- Contract examples exist for anything with an API.
- Every acceptance criterion is individually checkable.

---

### RULE-DEV-CI — Protected main and generated documentation

`main` requires passing CI and at least one approving human review. Generated documentation
does not bypass those requirements. Backlog sections 8 and 9 are generated from `main` after
merge, never on feature branches, and proposed in a dedicated automation pull request.
The bot may create or update that PR, but must not approve it, merge it, or push directly to
`main`. Reviewers approve workflow execution when GitHub requires it, then review and merge
only after the required checks pass. No application secrets or personal access token are
needed for these quality checks or generated-index PRs.

### RULE-DEV-PAYOUT-FAILURE-EVIDENCE — P3-T11 late payout failure verification

On 2026-11-30 Andrew accepted combined evidence for the late paid-to-failed case in
`P3-T11` (`TRIMR-70`). Use Stripe sandbox evidence for the same payout's
`payout.paid` and later `payout.failed` events, confirmed returned funds, bank correction
and a single successful replacement using the original transfer. Use a controlled
provider simulation with the QuickTrimr database to prove that a confirmed paid payout
followed by a verified failure restores the queued earning and preserves the audit trail.
The Stripe fixture's paid-event snapshot already showed failed when retrieved. This
approval applies to the verification of `P3-T11`. The payout rules in `RULE-EARN-05` through
`RULE-EARN-07` and provider release requirements still apply.

---

## 7. Monorepo Structure

```txt
quicktrimr/
  apps/
    mobile/            Expo app — client and barber journeys
      app/             Expo Router routes
      src/features/ src/components/ src/hooks/ src/lib/ src/stores/ src/theme/
    admin/             Next.js admin dashboard
      app/
      src/features/ src/components/ src/lib/ src/hooks/
  packages/
    shared/            types, constants, enums  — no I/O
    domain/            pure business rules       — no I/O, unit-testable
    validation/        Zod schemas
    ui/                shared primitives
  supabase/
    functions/
      _shared/ auth/ errors/ logging/ responses/ validation/ services/
    migrations/
    seed/
  scripts/
    jira/  db/  stripe/
  docs/
    architecture/ decisions/ api/ qa/
```

Rules:

- Shared TypeScript types live in `packages/shared`.
- **Business rules live in `packages/domain`, pure, with no I/O.** Refund calculation, commission split, reliability level transitions, expiry arithmetic, and cancellation windows belong there. If a rule cannot be unit-tested without a network, it is in the wrong place.
- Shared Zod schemas live in `packages/validation` and are imported by mobile, admin, and functions — one schema, three consumers.
- Shared UI primitives live in `packages/ui`. Feature-specific UI composes them.
- Edge Functions reuse the shared auth, validation, error, logging and response helpers.
- All schema changes are migrations. No dashboard edits to a deployed database.
- No secrets in source control — not in code, markdown, seed files, fixtures, or tests.

---

## 8. Roles and Permissions

Roles: `client`, `barber`, `admin` (`ENUM-USER-ROLE`).

The role comes from the verified JWT and the server's own lookup. **Never from the request body.**

### ROLE-CLIENT

Can: sign up and log in; complete a profile; manage service addresses; browse and filter barbers; send Available Now and Scheduled requests; pay; cancel under `RULE-CANCEL-*`; confirm completion; open a dispute; review a completed booking.

Cannot: reach the admin dashboard; see another client's data; see a barber's private data; set or change an amount, a commission, a status, or a payout; release funds.

### ROLE-BARBER

Can: sign up and log in; complete a profile and upload a photo; set service area and radius; select offered services and set own prices; complete Stripe Connect onboarding; run an Available Now session; receive multiple requests; accept or decline; view own bookings; mark on-the-way, arrived, and complete; view own earnings and reviews.

Cannot: reach the admin dashboard; see unrelated clients or bookings; change commission, refunds, or payouts; accept an expired request; hold more than one active Available Now job (`RULE-AVAIL-05`).

A barber sees a client's exact address and contact details **only for an accepted, active booking**, and only for as long as it is active.

### ROLE-ADMIN

Can: view and manage clients and barbers; view bookings, payments, earnings, payouts, refunds, disputes, reliability state and reviews; manage service categories; resolve disputes; issue refunds; override a booking status where operationally required; manage barber reliability state; view analytics.

Every admin action is server-side authorised and audit logged (`ADR-013`). Hiding an admin route in the frontend is not access control — denial is verified at the API.

---

## 9. Product Rules

### Onboarding

- `RULE-ONBOARD-01` — Each marketplace account has exactly one `profiles` row after passing the signup Terms gate (`RULE-ONBOARD-TERMS`). Create or sync it server-side from the verified JWT. Client- and barber-specific data lives in `client_profiles` / `barber_profiles`.
- `RULE-DEV-PROFILE-FIRST` — Andrew approved delivering and testing the server-owned profile bootstrap (`P1-T03`) before mobile authentication (`P1-T01`). The server slice is verified with disposable local Auth users; the mobile app consumes its verified role and completion state. The sync operation starts new profiles incomplete and only reads existing completion state; the owning onboarding slices apply `RULE-ONBOARD-02` and `RULE-ONBOARD-03` to record completion. No client-settable role or completion state is authoritative.
- `RULE-ONBOARD-02` — Client onboarding at launch collects profile basics and at least one service address. No identity document verification (`ADR-005`). On ordinary sign-in, a customer with completed onboarding lands on Discover. Use **Customer** in mobile copy for the existing client role.
- `RULE-ONBOARD-03` — Barber onboarding guides the barber through Profile & travel area (profile, photo, Scheduled service area and travel radius), Services & prices, then Identity & payouts. Saved profile and service steps can be resumed. Stripe collects identity and payout details in its hosted Connect flow. On completion, the server checks that the barber has a saved profile and Scheduled service area, at least one active priced service, and verified Connect eligibility under `RULE-ONBOARD-04`. A later Stripe restriction keeps the completed app setup accessible and the server blocks paid bookings until eligibility returns.
- `RULE-ONBOARD-04` — **A barber cannot receive a paid booking until their Stripe Connect account satisfies charges-enabled and payouts-enabled requirements.** Discovery excludes them. This is enforced server-side in search and at request creation, not by hiding a toggle.
- `RULE-CONNECT-STATUS-01` — **Stripe Connect verification mapping.** Andrew approved Option A on 2026-11-18. Evaluate in order: no linked account → `not_started`; Stripe closed the account or rejected a required capability → `failed`; all four required merchant/recipient capabilities active and both charges/payouts eligibility gates satisfied → `verified`; initial onboarding incomplete or Stripe verification in progress, without a new action-required restriction → `pending`; other restrictions, requested corrections after submission, or unsupported/unknown required capability states → `requires_review`. The required v2 capabilities are merchant card payments, merchant bank payouts, recipient transfers and recipient bank payouts, preserving the existing sandbox mapping. Loss of either eligibility gate immediately excludes paid bookings regardless of display status. A provider outage returns a typed error and preserves stored state. Read current provider state for signed events so an older notification cannot restore outdated eligibility. This mapping governs Stripe Connect, not client identity verification or admin overrides.
- `RULE-ONBOARD-05` — Barber public profile fields and private fields are separated. Discovery and the client-facing profile return public fields only.
- `RULE-ONBOARD-PRIVACY` — Show the privacy collection notice before collecting signup details, with the full notice also available from Profile. The notice is informational. Optional uses of data require their own choices where applicable. The draft is for development with synthetic data. Enable external beta signup only after the owner and their Australian lawyer approve the Terms & Conditions, privacy policy and collection disclosures.
- `RULE-ONBOARD-TERMS` — After Auth account creation and any required email confirmation, show the current Terms & Conditions as the first signed-in screen for both roles before creating the application profile or starting onboarding. Require an unchecked-by-default acceptance box and a Continue action. The server derives the account ID from the authenticated session and records the terms version and first acceptance time. A rejected or interrupted submission leaves the gate in place. Established profiles continue normally. Preserve existing privacy acknowledgements as their own records.
- `RULE-BARBER-SERVICE-AREA-01` — Andrew approved G-NAF address lookup and barber-confirmed foreground GPS for the private Scheduled service-area centre. Resolve a selected G-NAF address to its directory point on the server. Store the centre and configured travel radius privately. Resolve either source to the Australian Bureau of Statistics Suburb or Locality (SAL) for the public area under `RULE-DISCOVERY-05`. The saved service area is separate from an Available Now location. No Google Places result supplies the saved centre.
- `RULE-BARBER-PHOTO-01` — Andrew approved normalized JPEG profile photos, enforced server-side with `CFG-BARBER-PHOTO-LIMITS`. Store photos in a private bucket and serve them by expiring signed URLs. Keep storage paths private.
- `RULE-BARBER-SERVICE-PHOTO-01` — A barber may add or replace one photo per active service they own. Reuse the server-side JPEG normalization and signed URL limits from `RULE-BARBER-PHOTO-01`. Only service photos for the services returned by the public barber profile are shown to clients. Keep client profile photos private to the client, except for the explicit review opt-in in `RULE-REVIEW-09`.
- `RULE-BARBER-GALLERY-01` — Barbers can add and remove work photos in their own Gallery, up to `CFG-BARBER-GALLERY-MAX-PHOTOS`. Signed-in clients can view the gallery only while the barber's public profile is eligible to be shown. Open a tapped thumbnail full-screen and let clients swipe through the gallery. Use private storage and enforce `CFG-BARBER-PHOTO-LIMITS` on the server.

### Client service addresses

- `RULE-ADDRESS-01` — Andrew approved an independently licensed Australian address dataset for service-address autocomplete and persisted coordinates on 2026-11-17. Resolve the address on the server from that source and store its point in PostGIS. Manual entry goes through the same resolver. Device location may suggest candidate addresses with foreground consent; the client confirms the address before saving. Google remains the provider for maps and routes. Do not derive saved service-address coordinates from Google Places.
- `RULE-ADDRESS-02` — Andrew approved allowing clients to save any resolvable Australian service address on 2026-11-17. Barber coverage and availability determine booking eligibility. Address entry does not imply that a barber serves the address.

### Service catalogue and pricing

- `RULE-SERVICE-01` — Service categories are global and admin-managed. They are data, not code: created, updated, archived, and display-ordered from the admin dashboard.
- `RULE-SERVICE-02` — A barber selects which global categories they offer and sets their own price per category. Prices are per-barber; there is no platform price.
- `RULE-SERVICE-03` — A category is **archived, never deleted.** Bookings reference it historically.
- `RULE-SERVICE-04` — A barber updating a price never changes an existing booking. The booking's price snapshot governs (`ADR-009`).
- `RULE-SERVICE-05` — QuickTrimr launches with the five service categories below. Price bounds are
  inclusive, expressed in integer AUD cents, and enforced server-side. No category is mandatory or
  preselected; a barber chooses the categories they offer, but must have at least one active,
  priced category to be discoverable. Each price is the barber's single category price within
  their configured service area. Distance, day-of-week and after-hours surcharges, and dynamic
  pricing are not supported at launch.

| Display order | Stable slug | Display name | Minimum price | Maximum price |
|---:|---|---|---:|---:|
| 1 | `haircut` | Haircut | 2,000 | 15,000 |
| 2 | `skin_fade` | Skin Fade | 2,500 | 17,500 |
| 3 | `beard_trim` | Beard Trim | 1,000 | 10,000 |
| 4 | `haircut_beard` | Haircut + Beard | 3,000 | 20,000 |
| 5 | `skin_fade_beard` | Skin Fade + Beard | 3,500 | 22,500 |

- `RULE-SERVICE-06` — Andrew approved Option A on 2026-11-19: reject a category price-bound update if any active (not archived) barber service would have a price below the new minimum or above the new maximum. Exact boundary prices remain valid. Archived barber services do not block the update. The category change never reprices or archives a barber service and never changes existing booking snapshots. Enforce the check atomically with concurrent service-price, category and archive changes, so a conflicting active price cannot slip through. An admin must resolve the affected active prices before narrowing the category range.
- `RULE-ADMIN-SERVICE-CATEGORY-READS` — Andrew approved Option A for `P5-T11`. Verified dashboard admins can page Active (default) or Archived categories in display order with slug as the tie-break, and page the selected category's catalogue audit events newest first with a reference tie-break. Reuse the page size in `CFG-ADMIN-OVERVIEW`. Show the actor reference, time, action and approved catalogue fields from the recorded before/after values. Show aggregate counts only in archive and narrowed-bound previews. Archive counts the distinct barbers offering non-archived services in the selected active category. A bounds preview counts non-archived services outside the proposed inclusive range. Counts reflect the database at preview time. The existing category mutation and audit paths enforce rules at write time and preserve booking snapshots.

### Discovery

- `RULE-DISCOVERY-01` — Discovery filters server-side by service category, booking type, geography and barber eligibility, using PostGIS (`ADR-008`). Results are paginated or bounded.
- `RULE-DISCOVERY-02` — **Available Now** discovery is distance from the barber's *current session location*, within the session radius, for sessions that are `active` and not expired.
- `RULE-DISCOVERY-03` — **Scheduled** discovery is against the barber's configured *service area and radius*, not a live GPS position.
- `RULE-DISCOVERY-04` — Discovery returns public barber data only. A client learns a barber's approximate area, never their home address.
- `RULE-DISCOVERY-05` — A client never receives a barber's exact coordinate or exact distance.
  Before acceptance, discovery returns only the server-derived approximate area and one of four
  distance bands: `under-2km` for distances below 2 km, `2-5km` for distances from 2 km up to but
  not including 5 km, `5-10km` for distances from 5 km up to but not including 10 km, and `10km+`
  for distances of 10 km or more. Exact distance may be used server-side for filtering and ordering
  but is never returned. The approximate area is the matching Australian Bureau of Statistics
  Suburb or Locality (SAL), resolved server-side from the relevant point under `RULE-DISCOVERY-02`
  or `RULE-DISCOVERY-03`; its public label and representative map point come from the licensed SAL
  boundary data, never from averaging barber positions. The source and dataset vintage are recorded.
  The client map renders one shared cluster per approximate area at that representative point, not
  an individual barber marker. Selecting a cluster opens the matching barber results. Jitter is not
  used. Acceptance does not increase coordinate precision for the client: after the booking's barber
  taps "I'm on my way", the server may use that barber's exact current location solely to calculate
  the route, while the booked client receives only the ETA and its last-updated time. The origin,
  route polyline and barber coordinates are not returned, and every other user remains limited to
  the pre-acceptance projection. The first ETA comes from the first authorized foreground sample.
  Subsequent updates are limited by `CFG-ETA-REFRESH-MIN`. Under `RULE-ETA-10`, the display uses a
  fresh result or shows ETA unavailable.

- `RULE-DISCOVERY-06` — Andrew approved Option A for P2-T04 on 2026-11-20. Client discovery uses its own `CFG-DISCOVERY-RADIUS-KM` and `CFG-DISCOVERY-PAGE-SIZE`, independently of barber coverage/session limits. Apply the existing restricted-last grouping from `CFG-RELIABILITY-SEARCH-PENALTY`, then exact server-side distance ascending, category price ascending, rating descending (unrated last), rating count descending, and barber ID ascending. These keys never override eligibility or expose exact distance/coordinates. Pages are live and recheck current eligibility; traversal is stable for unchanged data. Availability, price, rating or standing changes may move results across page boundaries; refreshing starts a new traversal. Do not promise a frozen snapshot. Cursor contents remain opaque under RULE-DISCOVERY-05; plain base64 does not hide private sorting data. Existing distance bands are read from `CFG-DISCOVERY-DISTANCE-BANDS`, mirroring RULE-DISCOVERY-05 without changing its precision policy.

- `RULE-DISCOVERY-07` — **Retired for client barber discovery on 2026-12-04 at Andrew’s request.** Andrew approved the original map policy on 2026-11-22. The client map groups the currently loaded, deduplicated discovery pages by the server-returned SAL ID, at that SAL's shared public representative point. Counts explicitly mean **loaded matches**, not all matching supply; additional pages load only on user request through the existing opaque cursor. Selecting a SAL shows only its loaded barber cards, preserving server order. Pan/zoom refreshes occur only after a user gesture completes, with at least `CFG-DISCOVERY-MAP-REFRESH-MS` between refresh starts and one coalesced trailing refresh for the latest completed gesture. Refresh restarts the live cursor traversal under RULE-DISCOVERY-06. Camera changes do not change the selected service-address origin or chosen radius. The saved service address remains the centre/fallback with location denied or unavailable; no location permission is required just to view the map. No individual barber coordinate, jitter, automatic traversal of all pages or camera-derived booking destination is introduced. Andrew's native-demo feedback on 2026-11-22 requires quiet background refresh: retain the map and cached matches without refresh spinners; initial loading, explicit pagination progress and actionable errors remain visible.

- `RULE-DISCOVERY-08` — Andrew approved the client Discover homepage using the selected active, resolved saved service address, or the most recently created eligible address when none is selected. With no eligible address, prompt for one. Search both eligible Available Now sessions and Scheduled coverage by default inside the maximum of `CFG-DISCOVERY-RADIUS-KM`, using the session location when both modes qualify. The When selector narrows both homepage sections to eligible active sessions for Now or eligible Scheduled coverage for Later. Later starts date and time selection after opening a barber profile. Scheduled coverage does not imply availability at a specific time. Apply an optional service category and a case-insensitive literal search of public barber or offered service names. Show one match per barber with the lowest-priced matching service. Apply restricted-last to each section. Top rated includes rated barbers only, ordered by rating and review count descending, then search distance and barber ID ascending. Near you follows the distance-first order of `RULE-DISCOVERY-06`. Apply the default of `CFG-DISCOVERY-PAGE-SIZE` separately to each section. Keep `RULE-DISCOVERY-05` precision and signed profile photos. Client barber discovery uses lists. A result opens the barber profile with no preselected service. The client chooses an active service in the profile menu before selecting a time or reviewing a request. Timed searches and booking review keep their existing eligibility checks.

### Available Now

- `RULE-AVAIL-01` — A barber has at most **one** active Available Now session. Starting one closes any other.
- `RULE-AVAIL-02` — A session stores location, the source of that location (GPS or manual), radius, available-until time, and status (`ENUM-AVAIL-STATUS`).
- `RULE-AVAIL-03` — A session auto-disables when: the available-until time passes; the barber misses `CFG-MISSED-REQUEST-THRESHOLD` consecutive requests; the barber accepts an Available Now booking; or the barber toggles off.
- `RULE-AVAIL-04` — A client has at most **one** active pending Available Now request at a time, and it goes to one barber. QuickTrimr does not fan a request out to several barbers at once.
- `RULE-AVAIL-05` — A barber may hold **one** accepted, active Available Now job at a time. Accepting a second is rejected server-side, under concurrency.
- `RULE-AVAIL-06` — An Available Now request expires after `CFG-AVAIL-EXPIRY-MIN`. On expiry the payment authorisation is cancelled.
- `RULE-AVAIL-07` — Andrew approved Option A on 2026-11-26. On acceptance of an Available Now request, the same server transaction resolves that barber's other pending Available Now requests. A request whose deadline has arrived at the transaction's acceptance time becomes `expired`. The remaining pending Available Now requests become `declined`. These closures count as neither misses nor barber responses. A Scheduled acceptance does not close other requests, and pending Scheduled requests stay open on either acceptance path. Clients can read the resulting state on their own requests. Authorisation release and notification delivery are integrated by `P3-T06` and `P6-T02`.
- `RULE-AVAIL-08` — Andrew approved Available Now session bounds on 2026-11-20 (Option A). Radius uses the inclusive fractional-kilometre bounds in `CFG-AVAIL-SESSION-RADIUS-KM`. On every start/update, the end time must be strictly after current server time and no later than `CFG-AVAIL-SESSION-MAX-HOURS` from that server time. Use the same date and time controls as Scheduled booking on mobile, with calendar dates bounded by the Available Now session window. These are session bounds, separate from the Scheduled service radius and the five-minute booking-request expiry. A new start still replaces a previous active session under `RULE-AVAIL-01`.
- `RULE-AVAIL-09` — Andrew approved Option A on 2026-11-23. For `RULE-AVAIL-05`, an Available Now booking occupies its barber's job slot in `accepted_pending_payment`, `paid_confirmed`, `on_the_way`, `arrived`, `completed_by_barber`, or `completion_prompt_sent`. All other statuses and all Scheduled bookings leave the slot free. The slot stays occupied during payment recovery and the completion response window. Client completion, automatic completion, cancellation, or dispute frees it when the server records the change. A dispute still holds the earning under `RULE-DISPUTE-02`. Session changes do not affect the slot. The barber inbox reads only the server-derived boolean; acceptance uses the same predicate inside its transaction. This rule does not grant address or contact access under `ROLE-BARBER`.

### Scheduled bookings

- `RULE-SCHED-01` — A client requests a specific future time from a specific barber.
- `RULE-SCHED-02` — A Scheduled request expires after `CFG-SCHED-EXPIRY-HOURS` if the barber does not respond. On expiry the authorisation is cancelled.
- `RULE-SCHED-03` — A client has at most one active pending request for the same booking intent (same barber, same service, same time).
- `RULE-SCHED-04` — At creation, the requested appointment must be no earlier than `CFG-SCHED-MIN-LEAD-MIN` from the server's current time and no later than `CFG-SCHED-MAX-HORIZON-DAYS` from it; both endpoints are included. Days are elapsed 24-hour periods, independent of the device timezone. A time inside the minimum is rejected with copy derived from the current config; at launch: "Scheduled bookings need at least 4 hours' notice. Try Available Now for sooner." The request may remain pending only for `CFG-SCHED-EXPIRY-HOURS`; acceptance captures payment immediately, so the appointment date requires no further authorisation after a successful capture. At launch QuickTrimr has no barber calendar, working-hours or service-duration model: these global bounds are the only slot constraints, acceptance is the barber's availability decision, and every pre-acceptance surface calls the time **requested**, never available or booked. The platform does not prevent overlapping accepted Scheduled bookings at launch.

Decision confirmed by Andrew for `P0-D08`: four hours' lead time leaves preparation time after the existing two-hour response window; the 30-day horizon limits advance capture and stale plans. Availability remains a manual accept/decline responsibility for the MVP.

### Booking requests

- `RULE-REQUEST-01` — A booking request is created server-side. It validates the client, barber, service, address and booking type, and rejects a barber who is ineligible (`RULE-ONBOARD-04`).
- `RULE-REQUEST-02` — Request creation writes the price snapshot and the commission snapshot (`ADR-009`) before any payment call.
- `RULE-REQUEST-03` — Request creation is protected against double-submit by a deterministic, server-derived key. A double-tap creates one request.
- `RULE-REQUEST-04` — A request cannot be edited after submission. To change anything, cancel and send a new one.
- `RULE-REQUEST-05` — Accepting is **first valid acceptance wins**, decided server-side under real concurrency. A request already accepted, declined, cancelled, or expired cannot be accepted.
- `RULE-REQUEST-06` — Declining or expiring a pending request cancels its payment authorisation.
- `RULE-REQUEST-07` — Andrew approved Option A on 2026-11-26. Only the addressed barber can decline a pending request before its server deadline. Acceptance and decline compete for the same conditional transition. Once either succeeds, a later attempt receives `request_not_pending`. A voluntary Available Now decline records a response on its source session under `RULE-AVAIL-03`. Scheduled declines and bulk closures under `RULE-AVAIL-07` do not invoke that response. A barber may omit the reason or send `too_far`, `unavailable`, `service_unavailable` or `other`. Record a supplied code in the internal decline audit only. Clients see the declined status. Free text is outside this contract.

- `RULE-BARBER-INBOX-01` — Andrew approved Option A on 2026-11-22. Before acceptance, only the addressed barber may read an unexpired pending request through the inbox. The inbox returns the request ID, type, snapshotted service name and price, saved client display name and suburb, expiry, and requested Scheduled time. A client rating is unavailable and returned as null until a client rating source exists. Access notes, street, unit, postcode, contacts, exact coordinates and precise distance remain private. When creating a request, use PostGIS to assign a band from `CFG-DISCOVERY-DISTANCE-BANDS` using the stored destination and the same origin checked for coverage: the selected Available Now session or the Scheduled service-area centre. Store the band on the private immutable request snapshot. Later edits to either location do not change it. An older complete request with no stored band returns null for distance. Page pending results by expiry ascending, then request ID ascending, using `CFG-BARBER-INBOX-PAGE-SIZE`. A refresh reads current pending state, and a request whose deadline has arrived is excluded even if its transition worker has not run. `ROLE-BARBER` governs precise data after acceptance.

### Booking views

- `RULE-CLIENT-BOOKING-VIEWS-01` — Andrew approved Option A on 2026-12-01. Show the client's own requests and bookings together, using the booking once a request becomes a booking. Active contains pending requests, accepted bookings awaiting payment or recovery, confirmed appointments due now or under way, bookings awaiting completion, and open disputes. Upcoming contains paid-confirmed Scheduled bookings whose appointment is strictly after server time. Past contains expired, declined and cancelled requests, and concluded bookings (`expired`, `declined`, `completed_by_client`, `completed`, `cancelled`, `refunded`, `admin_resolved`). Order Active and Past by most recent status change, Upcoming by earliest appointment, and break ties by stable ID. Page each group independently using `CFG-CLIENT-BOOKING-PAGE-SIZE`. Keep full service addresses out of summaries and show them only on the client's owned booking detail. Request-only entries open their existing request flow. On mobile, group each segment by device calendar date using the same timestamp as its server order: appointment time for Upcoming and last status change for Active and Past.

- `RULE-BARBER-BOOKING-VIEWS-01` — Andrew approved Option A on 2026-12-01. Show only bookings assigned to the barber. Requests stay in the inbox. A paid-confirmed Scheduled booking is Upcoming until its service window under `CFG-BARBER-BOOKING-DETAILS-LEAD-MIN`, then Active. Payment recovery, travel, arrival, completion pending, and open disputes appear in Active. Past contains expired, declined, completed by client, completed, cancelled, refunded and admin-resolved bookings. Order Upcoming by earliest appointment and Active and Past by most recent status change, using stable ID tie-breaks and `CFG-BARBER-BOOKING-PAGE-SIZE`. On mobile, group each segment by device calendar date using the same timestamp as its server order: appointment time for Upcoming and last status change for Active and Past.
- `RULE-BARBER-BOOKING-DETAILS-01` — Andrew approved Option A on 2026-12-01. Only the assigned barber can see the saved client name, phone, exact address, unit and access notes in booking detail. The request must be accepted and the payment verified as captured. The booking must be `paid_confirmed`, `on_the_way` or `arrived` with no open dispute or provider dispute hold. Available Now access starts at verified capture. Scheduled access starts at the server time boundary in `CFG-BARBER-BOOKING-DETAILS-LEAD-MIN`. Recheck these conditions on every detail read and withdraw access as soon as an eligibility condition ends, including when completion starts. Return suburb in summaries and redacted detail. This disclosure rule is independent of the Available Now slot in `RULE-AVAIL-09`.

### Payments

- `RULE-PAY-01` — The amount is calculated server-side from the booking's own price snapshot. A client-supplied amount is ignored, never trusted.
- `RULE-PAY-02` — Payment is authorised at request time with a **manual-capture** PaymentIntent (`ADR-006`).

- `RULE-PAY-14` — Andrew approved Option A on 2026-11-27 for payment authorisation in the QuickTrimr Stripe sandbox. Collect the card through Stripe's mobile SDK for each booking request, including any 3D Secure challenge. Use one request-bound manual-capture PaymentIntent with the saved integer-cent gross and a server-derived creation key. Give its client secret only to the authenticated owning client to use with the SDK. Keep it out of storage, logs, URLs and analytics. Confirm the authorisation by reading the provider's state and actual hold deadline. An SDK success alone does not establish a hold. After a confirmed decline, the client may retry with a different card on the same intent before the original request deadline. After a disconnect or unknown result, reconcile the existing operation with Stripe before attempting again. Keep the deadline unchanged. When reconciliation finds a late or unusable hold, cancel it without capture and confirm the provider outcome. Persist incomplete release work so the same operation can be retried. Booking submission and terminal request lifecycle wiring remain in `P3-T06` and verified webhook routing in `P3-T03`.
- `RULE-PAY-03` — Payment is captured when — and only when — a valid acceptance succeeds. A booking becomes confirmed only after the capture succeeds.
- `RULE-PAY-04` — **Capture is idempotent.** A duplicate call charges once. The idempotency key is deterministic and server-derived; a client-supplied key can be varied and defeats the guard.
- `RULE-PAY-05` — A failed capture leaves the booking and request in a defined, recoverable state, and both parties are told. It never leaves a booking confirmed with no money.
- `RULE-PAY-15` — Andrew approved Option A for capture notices on 2026-11-28. Persist one durable event for a confirmed outcome in the same transaction as the payment update. Show the success or confirmed failure to the owning client and accepting barber on their existing booking status screens. A provider result that is still uncertain is pending, with no success or failure notice. Event payloads contain no contact details, address, provider information or card data. Phase 6 consumes the same event identity for device push delivery under `RULE-NOTIF-02` and `RULE-NOTIF-03`.
- `RULE-PAY-16` — Andrew approved Option A for financial webhook reconciliation. Reconcile verified provider outcomes against persisted payment, refund and payout identities and the current Stripe object. A Stripe bank dispute or unmatched refund records provider facts for operator review and holds linked unpaid earnings from payout. Preserve append-only financial history. Booking changes, new refunds and recovery of paid-out earnings require a separate authorised operation. A verified failure of a mapped bank payout still follows `RULE-EARN-05`. Neither an unmatched payout nor a transfer alone proves a bank payment.
- `RULE-PAY-17` — Andrew approved Option A for accepted-booking payment recovery on 2026-11-28. After the first confirmed capture failure or authorisation expiry, keep the same accepted booking, barber and snapshotted price in `accepted_pending_payment`. The owning client can re-authorise before the server deadline in `CFG-ACCEPTED-PAYMENT-RECOVERY-WINDOW`. Reuse the eligible Stripe intent when possible; allow at most one replacement only after Stripe confirms the original was uncaptured and the hold released. Retain both identities and prior outcomes. The server captures the recovered authorisation for the same booking; only verified capture confirms it. Reconcile uncertain or in-flight capture before replacement or closure. After the deadline or when recovery is exhausted, close the unpaid booking and free its job slot only after Stripe confirms no captured funds or outstanding hold. Decline, expiry, cancellation and bulk closure durably release their uncaptured authorisations. Only a verified authorisation exposes a submitted request to the barber. Capture notices follow `RULE-PAY-15`.
- `RULE-PAY-13` — **Capture-failure testing uses a simulated provider error, not a test card.** Tony confirmed on 2026-11-13 that Stripe publishes no test payment method which authorises successfully and then fails at capture: every documented failure fixture declines at authorisation, fails at refund, or raises a dispute. `RULE-PAY-05`'s recoverable-state requirement is therefore proven by simulating the capture error response at the provider boundary — asserting the payment reaches `capture_failed`, the booking stays `accepted_pending_payment`, both parties are told and an audit log is written — never by inducing a real capture failure in test mode, and never by substituting an authorisation decline, a refund failure or a dispute, which exercise different code paths. The underlying production risk is real (a card closed or reported stolen after authorisation, a processor error, or an expired authorisation), so the path must be covered, not waived. This is a testing method, not a relaxation of `RULE-PAY-05`; it does not authorise a mocked Stripe client in production code, and the live capture path still proves itself through `RULE-PAY-06`'s API response and verified webhook.
- `RULE-PAY-06` — Stripe is the source of truth for payment state: the API response and the verified webhook. **A mobile client reporting success is not evidence.**
- `RULE-PAY-07` — Webhook signatures are verified. Duplicate deliveries produce exactly one effect.
- `RULE-PAY-08` — Money is integer cents (`ADR-009`). Every payment row stores gross, commission, barber net, and refunded amount where applicable.
- `RULE-PAY-09` — Never hold a database lock across a Stripe call.
- `RULE-PAY-10` — Stripe secret keys and webhook secrets are server-only. Stripe identifiers are stored but not exposed to clients or barbers beyond what a surface genuinely needs.
- `RULE-PAY-11` — **Commission and processing fees.** Andrew confirmed Option A for `P0-D02` on 2026-09-30:
  - QuickTrimr commission is **20% of the booked service price only**, read from `CFG-COMMISSION-PCT` and snapshotted at request time (`ADR-009`). Additional fees are not commission-bearing under this rule. There is **no client card-processing surcharge**.
  - **QuickTrimr absorbs Stripe payment-processing fees**, out of its own share, never by deducting them from barber net. This includes processing fees retained by Stripe after a full or partial refund. Reconciliation uses the actual Stripe-reported retained processing fee, not an estimated rate or the example fee below.
  - Round **QuickTrimr's commission down** to whole cents; the barber receives the remaining service cents. For service price `S` and the snapshotted percentage `p`, original commission `C = floor(S × p / 100)` and original barber net `B = S − C`. A 4503-cent service at 20% therefore yields 900 cents commission and 3603 cents barber net.
  - On a service-price refund, **reverse commission proportionally**. Using the original snapshots and cumulative refunded service cents `R`, retained commission is `floor(C × (S − R) / S)` for a positive captured service price. Commission reversed is `C` minus that retained commission; remaining barber entitlement is `S − R − retained commission`. Calculate from cumulative totals, not by rounding each refund independently. Original booking snapshots remain unchanged. A full service refund leaves zero commission and zero barber entitlement; QuickTrimr still bears any retained processing fee, so its position can be negative.
  - An internal dispute resolved **barber paid** keeps the normal snapshotted split; it does not waive commission. A partial/full service refund follows the proportional rule above. This is not a policy for bank chargebacks.
  - The late-cancellation refund percentage, inconvenience payment and its funding/commission treatment are specified separately by `P0-D03` / `RULE-CANCEL-07`: cancellation commission is fully reversed, not proportionally retained. The partial-refund example below does **not** choose that policy; it remains the normal service/dispute-refund example. This decision does not set GST accounting, Stripe Connect/payout fee allocation, or chargeback fee liability.

#### Commission and refund worked examples — RULE-PAY-11

All amounts below are **integer AUD cents**. Each example assumes an illustrative **107-cent retained processing fee**; it is not a fee configuration or a promise about Stripe pricing. The partial refund is an example of an admin service refund, not a cancellation entitlement. Barber entitlement is not necessarily available or paid out (`RULE-EARN-02`, `RULE-EARN-04`).

| Example | Captured cents | Client refund cents | Retained commission cents | Barber entitlement cents | Stripe processing fee cents | QuickTrimr after processing cents |
|---|---|---|---|---|---|---|
| 1. Full capture, $45 service | 4500 | 0 | 900 | 3600 | 107 | 793 |
| 2. Full service refund | 4500 | 4500 | 0 | 0 | 107 | -107 |
| 3. Illustrative 50% service refund | 4500 | 2250 | 450 | 1800 | 107 | 343 |
| 4. Internal dispute resolved barber-paid | 4500 | 0 | 900 | 3600 | 107 | 793 |
| 5. Rounding, $45.03 service | 4503 | 0 | 900 | 3603 | 107 | 793 |
| 6. Uneven service refund, $45.03 service | 4503 | 2251 | 450 | 1802 | 107 | 343 |

For each row: **client refund + barber entitlement + QuickTrimr after processing + retained Stripe processing fee = captured amount**. QuickTrimr after processing is retained commission minus the retained processing fee; it is a cash allocation, **not profit**, and excludes tax accounting, Connect/payout costs and operating costs. A pre-capture authorisation cancellation is not a captured-payment refund and is outside this table.

- `RULE-PAY-12` — **Approved Stripe sandbox design.** On 2026-10-14 Andrew approved Option A: implement the design in the customer sandbox only. Use separate charges and transfers, Express Dashboard access, Stripe-hosted onboarding, platform-paid processing fees and standard Connect/payout fees, and QuickTrimr responsibility for unrecovered connected-account negative balances. Payment authorisation/capture remains `ADR-006`; earning eligibility, transfer funding and bank payouts remain `RULE-EARN-02`–`RULE-EARN-07`. Do not enable independent automatic, on-demand or instant payouts that bypass the approved run. Retain the approved commission/barber snapshots and processing-fee absorption; no estimated processing-fee deduction is added to barber entitlement. This authorizes the Stripe sandbox slice independently of Google setup (now deferred under `RULE-OPS-GOOGLE-DEV-DEFERRAL`); it does not complete `P0-T18`, authorize live money or accept production legal terms. `P6-T11` must obtain customer confirmation of real financial responsibilities before live activation. This decision does not create a new automatic barber-debit or chargeback-recovery policy.

### Barber earnings and payouts

- `RULE-EARN-01` — An earning row is created on successful capture, with status `pending`, using the booking's snapshots. It cannot be duplicated for a booking.
- `RULE-EARN-02` — Service earnings move `pending → available` on completion or auto-completion (`RULE-COMPLETE-*`). **Cancellation exception, confirmed by Andrew for `P0-D03`:** the adjusted inconvenience earning becomes available only after the cancellation and its refund have succeeded, with no open dispute, as defined by `RULE-CANCEL-07`. A cancelled booking is never marked completed to release it. Existing admin dispute-resolution outcomes continue to govern their own earning adjustments (`RULE-DISPUTE-04`, `RULE-DISPUTE-05`). No path releases an earning while a dispute is open (`RULE-EARN-03`). Availability is not bank payment (`RULE-EARN-04`).
- `RULE-EARN-03` — An open dispute holds the earning at `pending`. It does not become available while a dispute is open.
- `RULE-EARN-04` — **"Available" is a QuickTrimr balance, not money in a bank account.** The payout run starts processing; it does not guarantee bank arrival that day. A Stripe transfer funds a connected Stripe account; a separate bank payout sends funds to its external account. Every barber-facing surface distinguishes the next processing date, current payout status and Stripe's estimated arrival date when known. An estimate is not a promise; settlement, account restrictions and bank holidays can delay arrival.
- `RULE-EARN-05` — Payouts are batched, with independently processed per-barber items. Eligible earnings move `available → queued_for_payout` atomically with queueing. An earning moves to `paid_out` only when its own mapped bank payout is confirmed `paid` by Stripe, not on transfer success or payout creation. One item's failure does not undo another's payment. A batch is `paid` only when all its items are successfully paid; failed or cancelled items being terminal is not success. A later bank failure corrects the affected earning back to `queued_for_payout` and the item/batch projection accordingly, with append-only audit evidence; it never erases earlier payment history or triggers an unverified replacement payment.
- `RULE-EARN-06` — Batch creation and processing are idempotent. An earning is never in two open batches and is never paid twice. Persist transfer and payout identities and deterministic server-derived operation/attempt keys; a key alone is not a durable ledger. Retries resume the original item, never re-queue its earnings or repeat a successful funding transfer. Reconcile an uncertain external outcome before another money call, including after Stripe's idempotency retention period. A replacement payout requires a confirmed failed/cancelled prior payout, reconciled returned funds, and no outstanding or successful replacement for that obligation.
- `RULE-EARN-07` — **Weekly payout policy.** Andrew confirmed Option A for `P0-D05` on 2026-10-02, including the bank-arrival correction and standard Connect/payout fee absorption:
  - **Schedule:** every Monday at **10:00 am Australia/Sydney**, from `CFG-PAYOUT-SCHEDULE`, following local daylight saving rather than a fixed UTC offset. This is the scheduled processing start, including bank holidays, not a bank-credit deadline. A delayed/recovered run retains its scheduled cut-off and period identity; it does not widen the cut-off to the worker's actual start time.
  - **Cut-off:** only eligible earnings whose current server-recorded availability began **strictly before** that scheduled instant enter its new batch. Availability at or after 10:00 waits for the next weekly run. Recheck earning eligibility, disputes, refund state and Connect eligibility when queueing and before money movement. Existing release rules (`RULE-EARN-02`, `RULE-EARN-03`, `RULE-CANCEL-07`) are unchanged; no unsettled or unavailable Stripe balance is advanced to meet the schedule.
  - **Minimum and batching:** pay every positive eligible AUD total: `CFG-PAYOUT-MIN-CENTS` is **1**, meaning no additional QuickTrimr minimum. Zero produces no payment; there is no positive balance carried solely for being too small under this policy. One global batch per scheduled period contains per-barber items and integer-cent totals; each barber's processing/failure is independent. Already-queued obligations stay attached to their original items, including when retried during a later run.
  - **Confirmed temporary failure:** preserve the queued entitlement and retry the original obligation on the next weekly run, after reconciliation and current eligibility/funds checks. Insufficient settled Stripe funds defer payment; never invent a successful payout or deduct the shortfall from the barber. No immediate new money attempt outside the scheduled retry policy.
  - **Invalid bank details or restricted account:** place an action-required hold, notify the barber and admin, and show the reason. Do not blindly retry a disabled destination. Resume on the next weekly run only after Stripe-verified correction and eligibility, with funds reconciled. Admin visibility is read-only; correction uses the secure Stripe account/onboarding process, not a manual transfer button. Uncertain outcomes remain under reconciliation, not classified as safely retryable failures.
  - **Funds must not be silently stranded:** held/failed/uncertain obligations remain visible with age, next action and retry eligibility; alert admin when the hold or uncertainty is detected. Respect Stripe's applicable holding limit (currently 90 days for Australian manual payouts); operations must resolve or escalate with Stripe before that limit, not roll the hold forward indefinitely. This is not permission to forfeit earnings, force a refund or send money to an unverified account.
    This includes an otherwise available balance blocked by bank/account eligibility **before a batch item exists**: retain the entitlement and expose its block reason/action without falsely queueing or paying it. Visibility and notification must not depend on having attempted a transfer.
  - **Visible timing:** show the next scheduled processing date and timezone, current status, any action required, and Stripe's estimated bank-arrival date when supplied. A blocked item must not display the next run as an unconditional payment promise. Standard bank payouts only; no instant payouts or barber-triggered withdrawals at launch.
  - **Fees:** QuickTrimr absorbs standard Stripe Connect and payout fees, without an extra deduction from barber earnings or a client surcharge. This extends, rather than reinterprets, `RULE-PAY-11`'s payment-processing fee decision. Reconcile actual provider fees at their billed scope; do not estimate a tariff or apportion a monthly account fee into booking snapshots. Commission/refund snapshots and barber entitlement are unchanged; GST and chargeback-loss allocation are not decided here.
  - **Provider setup:** `P0-T18` must demonstrate a Connect configuration permitting platform-controlled scheduled bank payouts, separate transfer/payout reconciliation, and platform-borne fees; `P1-T07` applies that configuration to each account. Do not leave an independent automatic payout schedule or on-demand payout control able to bypass this policy. If the actual account configuration cannot support it, stop under the drift protocol rather than silently promise a different schedule. Production queueing, processing and scheduling remain later tickets.

#### Payout cut-off worked examples — RULE-EARN-07

Each example assumes an otherwise eligible, unqueued earning, no dispute/refund hold, a ready Connect account and sufficient settled funds. Times are explicit instants; the scheduled cut-off is not the eventual bank-arrival time. The one-cent row is a specification boundary, not a recommended service price.

| Example | Available at (UTC) | Barber net cents | Next eligible processing cut-off (UTC) | Sydney cut-off |
|---|---|---|---|---|
| 1. Before spring daylight saving | 2026-09-27T23:59:59.999Z | 3600 | 2026-09-28T00:00:00.000Z | 2026-09-28 10:00 +10:00 |
| 2. After spring daylight saving, just before | 2026-10-04T22:59:59.999Z | 3600 | 2026-10-04T23:00:00.000Z | 2026-10-05 10:00 +11:00 |
| 3. Exactly at the cut-off | 2026-10-04T23:00:00.000Z | 3600 | 2026-10-11T23:00:00.000Z | 2026-10-12 10:00 +11:00 |
| 4. Just after the cut-off | 2026-10-04T23:00:00.001Z | 3600 | 2026-10-11T23:00:00.000Z | 2026-10-12 10:00 +11:00 |
| 5. Smallest positive balance | 2026-10-04T22:59:59.999Z | 1 | 2026-10-04T23:00:00.000Z | 2026-10-05 10:00 +11:00 |
| 6. After autumn daylight saving ends | 2027-04-04T23:59:59.999Z | 3600 | 2027-04-05T00:00:00.000Z | 2027-04-05 10:00 +10:00 |

These rows and the failure policy are specification examples, not evidence of a working scheduler or Stripe integration. Provider constraints and approval rationale are recorded in `docs/decisions/P0-D05.md`.

### Cancellations

- `RULE-CANCEL-01` — A client may cancel freely **before acceptance**, with no penalty. The authorisation is cancelled and nothing is captured.
- `RULE-CANCEL-02` — For a Scheduled booking more than `CFG-LATE-CANCEL-WINDOW-HOURS` before the appointment, either party may cancel without penalty and the client is refunded in full.
- `RULE-CANCEL-03` — Inside that window, or at any time after acceptance for Available Now, a **client** cancellation produces a partial refund to the client and an inconvenience payment to the barber.
- `RULE-CANCEL-04` — Inside that window, or at any time after acceptance for Available Now, a **barber** cancellation produces a full refund to the client and a reliability event against the barber (`RULE-RELY-*`).
- `RULE-CANCEL-05` — Refund amounts are calculated server-side from the booking snapshot and are never supplied by a client. Every refund is audit logged.
- `RULE-CANCEL-06` — The cancellation surface states the financial consequence **before** the client or barber confirms.
- `RULE-CANCEL-07` — **Cancellation allocation.** Andrew confirmed Option A for `P0-D03` on 2026-09-30:
  - Before acceptance, cancel the authorisation: nothing is captured, no refund of captured funds is issued and the barber receives nothing (`RULE-CANCEL-01`). For an accepted, captured Scheduled booking **more than** `CFG-LATE-CANCEL-WINDOW-HOURS` before the appointment, either party's cancellation refunds the client in full and pays the barber nothing (`RULE-CANCEL-02`).
  - For a **client** cancellation of a captured Scheduled booking **at or within** that window (currently 12 hours), refund **75%** of the booked service price. For a client cancellation of a captured Available Now booking after acceptance, refund **50%**. Read the booking-type-specific values from `CFG-CANCEL-REFUND-PCT`, not literals.
  - The barber receives **all withheld service money** as the inconvenience payment: nominally **25% Scheduled / 50% Available Now**, per `CFG-INCONVENIENCE-FEE`. This is a percentage-based allocation of the original captured service price, not an extra fixed charge, a separate service earning or a platform-funded top-up. It has no additional fixed-dollar cap. Do not pay both the original service earning and the inconvenience amount.
  - For captured service cents `S` and the applicable refund percentage `p`, client refund `R = ceil(S × p / 100)` and barber inconvenience amount `I = S − R`. Round the **client refund up** to whole cents; give the barber the exact remainder. Do not round the two amounts independently. Snapshot the cancellation terms, including the Scheduled window, at request time alongside the price (`ADR-009`, configuration rules); later config changes must not change an existing booking's cancellation terms. Original snapshots remain unchanged by cancellation.
  - **QuickTrimr keeps zero cancellation commission**: fully reverse the original commission, even for a partial cancellation refund. `RULE-PAY-11`'s proportional commission reversal remains for normal service/dispute refunds, not this cancellation allocation. QuickTrimr absorbs the actual retained Stripe payment-processing fee, never deducting it from the barber amount or adding it as a client surcharge. Its post-processing position on cancellation is the negative of that fee.
  - A barber cancelling an accepted, captured booking refunds the client **100%**, receives **zero**, and leaves QuickTrimr bearing the retained processing fee. Reliability consequences remain governed by `RULE-CANCEL-04` and `RULE-RELY-*`; this decision does not choose their thresholds or add a penalty to the outside-window case.
  - **Earning release exception:** adjust the existing earning to the inconvenience amount. It becomes `available` only after the cancellation and refund have succeeded and there is **no open dispute** (`RULE-EARN-02`, `RULE-EARN-03`). A pending or failed refund does not release it. A full refund reverses the earning; no barber entitlement remains. Cancellation must remain a cancellation, not a fake completion. Eligible available inconvenience earnings enter the normal payout process (`RULE-EARN-05`, `RULE-EARN-07`); this does not decide payout cadence or claim cash has reached a bank account.
  - Disclose the applicable cancellation terms before booking and the actual financial consequence before cancellation confirmation (`RULE-CANCEL-06`). These commercial terms do not override consumer-guarantee remedies. Obtain Australian legal review of rates and disclosure before launch; approval of this product decision is not a legal-compliance sign-off.

- `RULE-CANCEL-08` — Andrew approved Option A on 2026-11-29. A client can cancel their pending request under `RULE-CANCEL-01`. Either participant can cancel their paid booking before completion begins, including `paid_confirmed`, `on_the_way` and `arrived`. Payment must be provider-verified and captured. An `accepted_pending_payment` booking stays in the existing `RULE-PAY-17` recovery flow until verified capture or automatic unpaid closure. Automatic unpaid closure neither issues a refund nor records a barber cancellation offence. Once completion begins, or a dispute or terminal outcome is recorded, use the existing lifecycle rather than a participant cancellation.
- `RULE-CANCEL-09` — Andrew approved Option A on 2026-11-29. An eligible cancellation ends the booking when the server records it. The server persists the approved refund obligation and tracks its provider outcome separately. A pending or uncertain outcome reconciles the same operation and never promises a settled refund. A verified failure leaves the booking cancelled and routes the original obligation to operator review. Stripe can report a failure after reporting success. Reconcile the current provider outcome, correct the refunded amount and restore the hold on unpaid earnings. Preserve payout history under `RULE-PAY-16`; replacements and recovery of paid-out funds require separate authorised operations. Hold the earning while the refund is pending, uncertain or failed and while a dispute is open. On verified success apply `RULE-CANCEL-07` and `RULE-EARN-02`. Record a qualifying barber offence once at cancellation under `RULE-RELY-06`, independent of the refund outcome.

- `RULE-CANCEL-10` — Andrew approved the barber preview and receipt extension for `P3-T09` on 2026-11-30. The participating barber must review the booking's server-calculated refund, their payment and the predicted standing before confirming. Recheck the reviewed consequences atomically with cancellation. If they change, refresh the preview and require a new confirmation. Time relative to the cancellation is an estimate during review. Show the actual standing recorded at cancellation afterward, with refund settlement reported separately. Keep the projection owner-only.

#### Cancellation worked examples — RULE-CANCEL-07

All amounts are **integer AUD cents**. Captured-payment examples use an illustrative **107-cent retained processing fee**, not a fee configuration; actual Stripe-reported fees govern. The first row releases an uncaptured hold and has no captured payment or processing fee. For each row: **client refund + barber inconvenience entitlement + QuickTrimr after processing + retained Stripe processing fee = captured amount**. This limited cash allocation is not profit and excludes tax accounting, Connect/payout costs and operating costs.

| Example | Captured cents | Client refund cents | Barber inconvenience cents | Retained commission cents | Stripe processing fee cents | QuickTrimr after processing cents |
|---|---|---|---|---|---|---|
| 1. Client before acceptance, hold released | 0 | 0 | 0 | 0 | 0 | 0 |
| 2. Either party, Scheduled more than 12 hours before | 4500 | 4500 | 0 | 0 | 107 | -107 |
| 3. Client, Scheduled at or within 12 hours | 4500 | 3375 | 1125 | 0 | 107 | -107 |
| 4. Client, Available Now after acceptance | 4500 | 2250 | 2250 | 0 | 107 | -107 |
| 5. Barber cancels accepted captured booking | 4500 | 4500 | 0 | 0 | 107 | -107 |
| 6. Client, late Scheduled, $45.03 service | 4503 | 3378 | 1125 | 0 | 107 | -107 |
| 7. Client, accepted Available Now, $45.03 service | 4503 | 2252 | 2251 | 0 | 107 | -107 |

### Barber reliability

- `RULE-RELY-01` — Reliability is a rolling-window level per barber (`ENUM-RELIABILITY-LEVEL`), backed by an append-only event log.
- `RULE-RELY-02` — Reliability consequences are **recoverable**. After a configured period of good behaviour the level improves or resets. Only a repeated, serious pattern leads to suspension.
- `RULE-RELY-03` — Reliability consequences escalate: a logged warning, then a temporary Available Now cooldown, then reduced search priority plus an admin review flag, then suspension or platform review.
- `RULE-RELY-04` — Reliability thresholds and windows are configuration, read from config. A literal threshold inside feature logic is a defect.
- `RULE-RELY-05` — An admin can adjust a barber's reliability state, with a recorded reason and an audit log. It is never silently adjusted by a feature.
- `RULE-RELY-06` — **Recoverable reliability policy.** Andrew confirmed Option A for `P0-D04` on 2026-10-02; Tony remains the ticket owner.
  - **Offences:** count one event per booking for a barber cancellation under `RULE-CANCEL-04`: an accepted Available Now booking, or an accepted Scheduled booking at or within its snapshotted late-cancellation window (currently 12 hours). Count neither declined nor missed requests, client cancellations, nor Scheduled cancellations outside that window. Two consecutive missed requests still auto-disable the session under `RULE-AVAIL-03`; they do not also count as reliability offences. No-shows and disputed fault require investigation through the existing dispute/admin process, not an automatically assumed offence.
  - **Window and automatic level:** count non-excused qualifying events in the preceding `CFG-RELIABILITY-WINDOW-DAYS` elapsed 24-hour days, currently 30. At server time `now`, include `now - window < occurredAt <= now`; an event stops counting exactly at its window boundary. Read thresholds from `CFG-RELIABILITY-THRESHOLDS`, never feature literals. The table below defines all five levels; the automatic calculation never returns `suspended`.
  - **Cooldown:** each new qualifying offence whose resulting rolling count reaches or exceeds the configured `limited` threshold starts/restarts an Available Now cooldown of `CFG-RELIABILITY-COOLDOWN-MIN` (60 minutes) from that event's server timestamp. Duplicate delivery, login and recovery passes never restart it. A cooldown is active while server time is strictly before its deadline and ends exactly at the deadline. A previously triggered cooldown keeps its deadline when the count ages down; recovery does not restart or extend it. Scheduled bookings are unaffected by a cooldown.
  - **Search penalty:** `CFG-RELIABILITY-SEARCH-PENALTY` ranks otherwise eligible `restricted` barbers **after non-restricted barbers** in both booking types, before the normal deterministic ordering within each group. It is demotion, not exclusion or an invented distance/percentage penalty. A restricted barber remains bookable outside an applicable cooldown. An active cooldown excludes the barber from Available Now discovery and new Available Now session activation, requests and acceptance; `suspended` excludes both booking types from discovery, new requests and acceptance, and prevents Available Now activation. Enforce current server-owned restrictions at each entry point, not just in UI or search. These restrictions do not themselves change session-status enums or create a new session auto-disable reason.
  - **Recovery:** as events age out, recompute the automatic level from the remaining count. After `CFG-RELIABILITY-RESET-DAYS` (30) offence-free elapsed days it is `good_standing`; there is no completed-job minimum. The launch reset period equals the rolling window. Recovery and deadline enforcement are server-side (`ADR-011`), not dependent on an open app. Preserve the append-only history and the config/deadline evidence used for decisions; aging out is not deletion.
  - **Human suspension and exceptions:** the configured `suspension_review` threshold (4 current offences) makes the barber eligible for an admin suspension review, not automatically suspended. Until an admin approves, the automatic level remains `restricted`. Consider booking volume, documented emergencies, corrected facts and the repeated pattern before deciding. Record the admin, reason and before/after state (`RULE-RELY-05`, `ADR-013`). An approved suspension persists until human reinstatement; an automatic recovery pass cannot override it even when all offences age out. Admins may excuse documented emergencies or correct errors through new, reasoned append-only records; do not edit/delete original events or automatically excuse a client-supplied claim. This is the threshold for this cancellation-reliability policy, not a new automated safety/no-show policy.
  - **Transparency and financial boundaries:** show the barber their level, applicable restrictions, cooldown end, review status and recovery timing, including before cancellation confirmation; explain that suspension needs human reinstatement, not a promised automatic return date. Existing bookings are not automatically cancelled by a reliability change. Reliability penalties do not confiscate earnings or change refund/payout rules; existing booking, dispute and payment safeguards continue to apply.

| Level | Entry threshold under the launch config | Effect |
|---|---|---|
| `good_standing` | 0 current offences | No reliability restriction |
| `watch` | 1 current offence | Logged warning; no new restriction (a previously triggered cooldown keeps its deadline) |
| `limited` | 2 current offences | 60-minute Available Now cooldown triggered by each qualifying offence; Scheduled unaffected |
| `restricted` | 3 or more current offences without an approved suspension | Same cooldown, demotion after non-restricted barbers in both search types, admin review flag |
| `suspended` | 4 or more current offences **and admin approval** to enter | Hidden in both discovery types; no new bookings; human reinstatement required |

- `RULE-RELY-07` — Andrew approved Option A for P3-T12 on 2026-11-30. A reasoned manual override to a non-suspended level ends at the next qualifying offence, offence correction or natural change in automatic standing, whichever comes first. An override alone never starts, clears or extends an Available Now cooldown. After excusing or correcting an offence, recalculate cooldown eligibility using the surviving events and the policy recorded at each original offence. Keep any surviving cooldown anchored to its triggering offence. Aging alone does not recalculate a previously triggered cooldown. Suspension remains a separate explicit approval and requires human reinstatement under `RULE-RELY-06`.
- `RULE-ADMIN-RELIABILITY-BOOKING-VOLUME` — Andrew approved Option A for `P5-T13`. Provide verified dashboard admins the count of accepted bookings created within the same configured elapsed-time window used for current offences, broken down by booking type. Include later cancellations and disputes. Exclude requests that never became a booking. The count is decision context and does not alter the suspension threshold. Use one server evaluation instant and the existing engine for current standing and a proposed correction's level and cooldown.
- `RULE-ADMIN-RELIABILITY-NOTICE` — Andrew approved Option A for `P5-T13`. An admin adjustment that changes the barber's effective level or active cooldown commits a private in-app notice in the same transaction. Use the reliability event as the unique notice identity. Show the affected barber the latest recorded adjustment on their home screen with its date, effective level change and cooldown outcome at the time of the adjustment. Exclude the internal reason, admin identity and other parties' information. The existing live status remains authoritative. `P6-T02` owns push delivery from the durable notices.

#### Reliability worked example — RULE-RELY-06

Three qualifying late cancellations, no exceptions, no further offences and no admin override. All times are UTC; days are elapsed 24-hour periods, not local calendar midnights. Window, reset and cooldown come from config. The temporary cooldown ends independently of the longer-lived level.

| Server time | Event | Current offences | Automatic level | Available Now cooldown active |
|---|---|---|---|---|
| 2026-10-01T10:00:00Z | First late cancellation | 1 | `watch` | no |
| 2026-10-05T10:00:00Z | Second late cancellation | 2 | `limited` | yes |
| 2026-10-05T11:00:00Z | Cooldown deadline | 2 | `limited` | no |
| 2026-10-10T10:00:00Z | Third late cancellation | 3 | `restricted` | yes |
| 2026-10-10T11:00:00Z | Cooldown deadline; search demotion remains | 3 | `restricted` | no |
| 2026-10-31T10:00:00Z | First offence ages out | 2 | `limited` | no |
| 2026-11-04T10:00:00Z | Second offence ages out | 1 | `watch` | no |
| 2026-11-09T10:00:00Z | Third offence ages out; 30 offence-free days | 0 | `good_standing` | no |

A fourth qualifying offence inside the window would keep the automatic level `restricted` and make it eligible for human suspension review. Without admin approval it never becomes `suspended`. If approved, suspension does not disappear on the example's recovery dates; a human must reinstate the barber.

### ETA and location

- `RULE-ETA-01` — ETA starts only when the barber taps "I'm on my way" and the booking is in a valid status. There is no tracking before that (`ADR-004`).
- `RULE-ETA-02` — ETA is calculated in an Edge Function via the Google Routes API. The server API key never reaches the device (`ADR-008`).
- `RULE-ETA-03` — Display a freshly returned ETA with its calculation time and Google Maps attribution. `RULE-ETA-10` replaces the original stored estimate and stale fallback for this release.
- `RULE-ETA-04` — Calculate the first ETA immediately from the first authorized sample after the barber goes on the way. Enforce `CFG-ETA-REFRESH-MIN` between server routing attempts per booking. Early requests return ETA unavailable and make no Routes call or new location read. Stop at arrival, cancellation, completion, dispute, consent revocation or loss of eligibility.
- `RULE-ETA-05` — The UI must not imply live tracking. No moving barber marker.
- `RULE-ETA-06` — Andrew approved Option A on 2026-12-01. The assigned barber may move a verified `paid_confirmed` booking to `on_the_way`. A Scheduled booking is eligible starting exactly `CFG-BARBER-BOOKING-DETAILS-LEAD-MIN` before its appointment, on server time. Available Now has no additional time gate. The transition writes immutable history, an audit entry and one durable client notification event atomically. Clients can read the status through their booking view. `P6-T02` delivers the push.
- `RULE-ETA-07` — The mark-on-the-way transition accepts only the booking ID and works without an ETA. `P4-T05` separately starts ETA at the point of use after the booking is confirmed on the way and the barber consents. If consent or a fresh estimate is unavailable, the status transition still stands.
- `RULE-ETA-08` — Andrew approved Option A for arrival on 2026-12-01. Only the assigned barber may mark an accepted `on_the_way` booking `arrived`, with verified captured payment and no open dispute or payment review hold. The request sends only the booking ID. There is no location check or collection. Write status history and audit in the same transaction. Repeat and other invalid transitions return a conflict without writing another record. The client reads the resulting status through the existing booking view. Directions open only on explicit tap while the server authorizes access to the service address under `RULE-BARBER-BOOKING-DETAILS-01`. Send only the destination needed for routing and keep contact information and access notes in QuickTrimr.
- `RULE-ETA-09` — Andrew approved foreground ETA on 2026-12-01. After point-of-use consent, take the first fresh sample after confirming `on_the_way`. Later samples require a server-authorized refresh on the active foreground booking screen. A barber in another app or offline supplies no samples. Round up to whole minutes, so 61 seconds is 2 minutes. Clear the current display on loss of foreground eligibility or fresh delivery. Arrival, completion, cancellation, dispute and consent revocation end ETA.
- `RULE-ETA-10` — Andrew approved fresh-only Google Routes ETA on 2026-12-01. The server routes from the current consented sample to the booking snapshot. Return the fresh estimate and calculation time to the barber and deliver it to the connected booking client using private, non-replayable delivery. Keep duration data out of databases, caches, queues, logs and persistent device storage. Do not retain an old estimate for fallback. Supabase scheduled work may signal that a new sample is due and store consent and attempt metadata. It cannot take a location reading or route from an earlier sample. The current view can present a received estimate up to the next eligible refresh. Missing updates, permission denial and provider failure show ETA unavailable. [Google Routes policies](https://developers.google.com/maps/documentation/routes/policies)

### Completion

- `RULE-COMPLETE-01` — Completion is driven by user action and timeouts, not by service duration.
- `RULE-COMPLETE-02` — **Barber marks complete:** status becomes `completed_by_barber` and the client has `CFG-COMPLETION-RESPONSE-MIN` to respond. Client confirms → completed, earning available. Client disputes → disputed, earning stays pending. Client does nothing → auto-completes, earning available.
- `RULE-COMPLETE-03` — **Client marks complete first:** the booking completes immediately and the earning becomes available. No waiting window.
- `RULE-COMPLETE-04` — **Neither party acts:** after `CFG-NO-ACTION-WARNING-HOURS` a final completion prompt is sent, giving the client `CFG-FINAL-DISPUTE-WINDOW-MIN` to confirm or dispute. No response → auto-completes. This stops bookings hanging open forever while still warning the client before money moves.
- `RULE-COMPLETE-05` — Auto-completion runs on the workflow engine (`ADR-011`), re-checks state at execution, and is idempotent.
- `RULE-COMPLETE-06` — Andrew approved Option A on 2026-12-02. In `completed_by_barber` and `completion_prompt_sent`, the client may confirm or dispute strictly before the persisted server response deadline. At equality and thereafter new responses are closed and automatic completion is due. The server checks the clock after locking and rereading the booking. The independent client-first path from an eligible paid booking remains available under `RULE-COMPLETE-03`.
- `RULE-COMPLETE-07` — Andrew approved Option A on 2026-12-02. `P4-T09` owns the atomic client dispute write and shared database completion operation, including the due-state entry point exercised in the race test. Use the same booking lock for confirmation, dispute, and the due completion check. The response deadline remains as history after the status leaves the due sweep. Completion and earning release commit together, as do a dispute and the booking hold. Persist a minimal barber notification intent with the outcome (`RULE-NOTIF-02`, `RULE-NOTIF-03`). `P4-T11` owns prompt dispatch, scheduling, worker access and monitoring. `P4-T12` owns the authorized admin dispute creation path and reuses the dispute write. `P6-T02` delivers the notifications.
- `RULE-COMPLETE-08` — Andrew approved Option A for the client completion screen. Its Report an issue action opens an owned booking-specific route, which verifies current dispute eligibility on entry, including on a direct link. `P4-T13` adds the form and verifies actual submission. The completion screen uses the saved deadline and server clock for display and refreshes when the countdown ends. The write endpoints enforce the window under `RULE-COMPLETE-06`.
- `RULE-COMPLETE-09` — Andrew approved Option A on 2026-12-03. The no-action warning becomes due `CFG-NO-ACTION-WARNING-HOURS` after the Scheduled appointment or, for Available Now, after the verified capture that confirms the booking. Confirm paid state before publishing either warning. Flag missing timing evidence for review and leave the earning pending.
- `RULE-COMPLETE-10` — Andrew approved Option A on 2026-12-03. Start the full `CFG-FINAL-DISPUTE-WINDOW-MIN` at actual publication, when the warning becomes visible on the owner's booking and a minimal push intent commits with it. Late warnings receive the same full window. Require the immutable publication event and its matching saved deadline for automatic release. `P6-T02` delivers push asynchronously under `RULE-NOTIF-03`.

### Disputes

- `RULE-DISPUTE-01` — A dispute is opened by the booking's client within a completion response window, or by an admin where operationally required.
- `RULE-DISPUTE-02` — Opening a dispute sets the booking to `disputed` and holds the barber's earning at `pending` (`RULE-EARN-03`).
- `RULE-DISPUTE-03` — One open dispute per booking. A repeat submission does not create a second.
- `RULE-DISPUTE-04` — Only an admin resolves a dispute: full refund, partial refund, barber paid, or a recorded operational outcome. A reason is mandatory.
- `RULE-DISPUTE-05` — Resolution updates the dispute, the booking, the payment and the earning consistently, or it does none of them. A partial application is a financial inconsistency.
- `RULE-DISPUTE-06` — Every dispute action is audit logged (`ADR-013`).
- `RULE-ADMIN-DISPUTE-SETTLEMENT` — Andrew approved Option A on 2026-12-06. A verified admin may settle an active dispute with a reason and a full remaining refund, partial refund, or payment of the barber's original split when no refund has reduced it. An operational outcome requires one of the same explicit financial decisions and records `resolved_operational`. Apply the chosen allocation to the original captured snapshot under `RULE-PAY-11`. Full refunds reverse the earning and mark the booking refunded. Partial refunds and barber-paid outcomes make the eligible remainder available and mark the booking admin-resolved. Write the verified outcome and server time for `RULE-REVIEW-06`. Operational closure remains ineligible for reviews.
- `RULE-DISPUTE-07` — Andrew approved Option A on 2026-12-03. A verified admin may open an operational dispute on an accepted, fully captured booking in `paid_confirmed`, `on_the_way`, `arrived`, `completed_by_barber`, or `completion_prompt_sent` while the assigned barber's earning is pending and unreleased. This covers operational intervention outside either client response window, including after cutoff if completion has yet to commit. The same locked transaction prevents reopening a completed booking or reversing a released earning. The client's existing eligibility and response cutoff are unchanged.
- `RULE-DISPUTE-08` — Andrew approved Option A on 2026-12-03. Each client- or admin-opened dispute commits one minimal, durable admin notification intent with the dispute and hold. The verified admin home displays the newest active notice with the dispute reference and current status. The notice excludes dispute text, contact details, addresses and amounts. `P5-T06` owns the full list and detail. `P6-T02` delivers mobile push to the booking parties under `RULE-NOTIF-01`–`RULE-NOTIF-03`. Admin delivery follows `RULE-BOOKING-NOTIF-ADMIN-CHANNEL`.
- `RULE-DISPUTE-09` — Andrew approved Option A on 2026-12-03. The mobile dispute form requires one reason: service not provided (`service_not_provided`), incomplete or different service (`service_issue`), conduct or safety concern (`conduct_or_safety`), or something else (`other`). Require a description within `CFG-CLIENT-DISPUTE-DESCRIPTION-LENGTH` after trimming. These form rules use the existing submission API. A successful submit shows the reference and status from the receipt. An already-open response leads to the existing owned dispute's reference and current status using the existing scoped read. The form explains the booking status, earning hold and admin review without promising an outcome or review time.

### Reviews

- `RULE-REVIEW-01` — A client may review a barber only for their own booking when its service outcome is reviewable under `RULE-REVIEW-06` and its review deadline has not passed.
- `RULE-REVIEW-02` — One review per booking.
- `RULE-REVIEW-03` — Use a five-star scale. A rating from 0.5 to 5 stars in 0.5-star increments is required. The review form shows five selectable stars and supports both half- and full-star selections. A rating-only review may omit text. If supplied, trim surrounding whitespace and require non-blank text within `CFG-REVIEW-TEXT-MAX-CHARS`.
- `RULE-REVIEW-04` — A review contributes to the barber's rating aggregate. The aggregate is computed server-side and cannot be written by a client.
- `RULE-REVIEW-05` — An admin can hide or unhide a review, with an audit log. Hidden reviews are excluded from the public aggregate.
- `RULE-REVIEW-06` — New reviews are allowed only for the outcomes below. The window is `CFG-REVIEW-DEADLINE-DAYS` elapsed 24-hour periods from the stated server-recorded timestamp; it closes at that timestamp plus the configured window (submission at or after the deadline is rejected). A cancelled or fully refunded booking is not reviewable. Eligibility and the deadline are enforced server-side from booking, dispute and payment state, never from a client-supplied outcome or timestamp. One review per booking still applies (`RULE-REVIEW-02`), including after admin resolution.

| Service outcome | New review allowed? | Window starts at |
|---|---|---|
| Client confirms barber completion (`RULE-COMPLETE-02`) | Yes | Completion time |
| Client completes first (`RULE-COMPLETE-03`) | Yes | Completion time |
| Auto-completed after barber completion and client inactivity (`RULE-COMPLETE-02`) | Yes | Actual auto-completion time |
| Auto-completed after neither party acts (`RULE-COMPLETE-04`) | Yes | Actual auto-completion time |
| Active dispute (`open` or `under_review`) | No | — |
| Admin resolution: barber paid (`resolved_barber_paid`) | Yes | Resolution time |
| Admin resolution: partial refund (`resolved_partial_refund`) | Yes | Resolution time |
| Admin resolution: full client refund (`resolved_client_refund`) | No | — |
| Admin resolution: operational outcome (`resolved_operational`) | No | — |
| Cancelled or fully refunded booking | No | — |
| Any other outcome, including a pending completion response | No | — |

Decision confirmed by Andrew for `P0-D08`: a 14-day window, with a fresh window after an eligible admin resolution so time spent resolving a dispute does not consume the client's opportunity to review.

- `RULE-REVIEW-07` — The public barber rating is the arithmetic mean of visible reviews, rounded to two decimal places with halfway values rounded up. Public profiles and discovery use that same value, including for sorting and pagination. An unrated barber has a null average and a zero count.
- `RULE-REVIEW-08` — Signed-in clients may read visible review cards on a barber's client-facing profile. Each card shows the star rating, any text and any published photos. Show reviewer identity only with consent per `RULE-REVIEW-09`. Omit booking details and internal client identifiers. Page newest first using `CFG-PROFILE-REVIEW-PAGE-SIZE`. Hidden reviews are excluded from the profile feed as well as the aggregate. Authors can still reopen their own submitted rating and text from their booking.
- `RULE-REVIEW-09` — Reviews are anonymous by default, including previously submitted reviews. The author may opt in per review at submission or from their own saved review. Publish only their first name and last initial from their profile, plus a copy of their profile photo if they have one when opting in. Allow the author to return the review to anonymous from the same screen. Hidden reviews never appear or get new signed media URLs in the public feed. Previously issued URLs expire under `CFG-BARBER-PHOTO-LIMITS`.
- `RULE-REVIEW-10` — A client can attach up to `CFG-REVIEW-MAX-PHOTOS` optional photos with their eligible review. The submission binds photos to that same review. Review photos follow the review's moderation visibility. Use private storage, server-enforced `CFG-BARBER-PHOTO-LIMITS` and opaque object paths that reveal no client or booking ID.
- `RULE-ADMIN-REVIEW-DIRECTORY` — Andrew approved Option A for `P5-T12`. Verified dashboard admins can page submitted reviews, newest first with descending review reference as the tie-break. Default to all visibility states, with exact barber reference, customer reference, half-star rating and visibility filters. Reuse `CFG-ADMIN-OVERVIEW` for page size. Return review, barber, customer and booking references, the submitted rating and text, submission time and visibility. Exclude legacy rows without a submitted rating. Exclude contact fields, addresses and media credentials. Record minimal dashboard read audits.
- `RULE-ADMIN-REVIEW-CONFIRMATION` — Andrew approved Option A for `P5-T12`. Before hiding or restoring a review, show both public averages and counts using `RULE-REVIEW-07`, including the unrated state. Require an admin reason. Recompute and compare the preview and selected review visibility under the same barber rating lock used by review submission and moderation. On change, return a conflict and require an updated preview and confirmation. A repeated update with no visibility change must not create a moderation audit entry through this confirmation flow. Commit an actual change, its resulting aggregate and the reasoned audit together using the existing moderation operation.

### Admin operations

- `RULE-ADMIN-01` — Every admin surface and function verifies the admin role server-side. No admin data is fetched before the role is verified.
- `RULE-ADMIN-02` — An admin booking status override validates the transition, requires a reason, and writes history and an audit log. It never silently bypasses a financial rule.
- `RULE-ADMIN-BOOKING-OVERRIDE` — Andrew approved both completion override decisions on 2026-12-06. A verified dashboard admin may move `completed_by_barber` or `completion_prompt_sent` to `completed` at or after the saved customer response deadline, using server time (`RULE-COMPLETE-06`). The final-prompt path requires matching durable evidence that the prompt was published (`RULE-COMPLETE-04`). Require a nonblank reason, verified full capture, an eligible pending earning, and clearance of open or under-review disputes and Stripe payment-review holds (`RULE-EARN-03`, `RULE-PAY-16`). Reuse the locked completion and earning release operation. Record the verified admin and reason with prior and resulting status in append-only history and audit. Completion, its notification record and earning availability commit together. All other transitions are outside the override matrix. General admin refunds and their resulting booking state belong to `P5-T07`.
- `RULE-ADMIN-03` — Refunds are issued only by an admin, calculated server-side, and idempotent against Stripe.
- `RULE-ADMIN-REFUND-ELIGIBILITY` — Andrew approved Option A on 2026-12-06. Standalone refunds apply to verified captured service payments on completed or admin-resolved bookings and to recorded cancellations while the earning is still controlled by QuickTrimr. An active dispute uses its own resolution. Reject queued or paid earnings, in-flight refunds, unrelated payment-review holds and amounts above the verified remaining captured balance. Compute cumulative amounts from original snapshots. Full service refunds reverse the earning and mark the booking refunded. Partial service refunds reduce the existing entitlement without resetting completion or review timing. Cancellation refunds preserve the cancelled booking and zero commission and can only reduce the existing inconvenience entitlement. A confirmed failed cancellation can be replaced with explicit admin authorisation for the original obligation after Stripe verifies that attempt cannot settle. Preserve its history.
- `RULE-ADMIN-REFUND-RECONCILIATION` — Andrew approved Option A on 2026-12-06. Persist the approved refund operation and reserve the earning against payout before contacting Stripe. Use the same operation identity to reconcile pending or uncertain results. Commit successful provider-confirmed changes and append actor, reason, history and integer-cent audit amounts in one locked transaction. A failed or uncertain result cannot close an active dispute. Replacements require distinct explicit admin authorisation for the original failed operation after verified terminal failure. If a previously successful refund later fails, correct the provider-confirmed totals. Restore the earning hold and reopen the dispute while the earning remains free of payout commitments. For standalone refunds restore the previous booking state where the current state still permits it. Preserve existing payout and audit history, protect remaining unpaid funds and send queued, paid or conflicting cases to manual reconciliation. Review eligibility follows the current durable case and payment state.
- `RULE-ADMIN-DISPUTE-PREVIEW-FEE` — Andrew approved Option A on 2026-12-06. A verified dashboard admin sees the customer refund, barber entitlement, verified Stripe processing fee and QuickTrimr's net position before confirming a dispute settlement. Show a refreshable unavailable state and pause confirmation when fee evidence is missing or incomplete. Use the original booking snapshots and shared allocation calculation. Show pending outcomes as in progress and display the verified result once it is available. Do not estimate provider fees.
- `RULE-ADMIN-DISPUTE-CANCELLATION-DISPLAY` — Andrew approved Option A on 2026-12-06. Show the recorded cancellation allocation read-only on the existing admin booking detail. Use the shared calculation to show the refund, the barber's inconvenience entitlement, zero platform commission and QuickTrimr's position after the verified fee. Label unresolved refund states and missing fee evidence. The dispute detail authorises only the existing service-dispute dispositions.
- `RULE-ADMIN-04` — Admin list views are filtered, paginated and indexed. An unbounded admin query is a defect.
- `RULE-ADMIN-FINANCIAL-LIST-BOUNDS` — Andrew approved Option A for `P5-T09`. A verified dashboard admin can list payments and earnings by inclusive Australia/Sydney record creation dates. Apply the default and limits in `CFG-ADMIN-OVERVIEW` to each financial list: 30 days including today, at most 90 calendar days, at most 20 rows per page. Order by creation time and reference descending. Filter by current exact status and relevant participant references. The inclusive payment amount filter uses stored gross cents. Enforce bounds at the API and append a safe read audit.
- `RULE-ADMIN-FINANCIAL-INCOMPLETE-TOTALS` — Andrew approved Option A for `P5-T09`. Reconcile the entire filtered set through recorded capture and refund evidence. Keep original gross, commission and barber snapshots separate from current adjusted allocations and earning state. Count confirmed capture and settled refund amounts independently. Pending or failed refunds, authorisation holds and provider review observations do not add to confirmed movements. Flag rows with incomplete fee or allocation evidence or unresolved provider discrepancies. If any applicable row lacks evidence for a fee or net total, mark that total unavailable and show the affected count. Preserve the zero-commission cancellation allocation and the actual retained processing cost under `RULE-CANCEL-07`. The post-processing position is a limited payment reconciliation figure; it excludes unrelated business costs. Guard the read-only links between bookings, payments, earnings and recorded refunds, and expose the safe Stripe references and review record fields needed for reconciliation. Exclude payment method, card, contact, address, secret and raw provider data.
- `RULE-ADMIN-PAYOUT-READS` — Andrew authorised the recommended dashboard approach for `P5-T10`. Batch history filters on inclusive Sydney dates for its stored scheduled cut-off, with creation-date fallback for legacy records without a cut-off, and exact current batch status. Reuse `CFG-ADMIN-OVERVIEW` for the 30-day default, 90-day maximum and 20-row page bound. Order newest first with a descending reference tie-break. Show the queue receipt total separately from the full sum of item entitlements. Report missing queue evidence and differences explicitly. Show recorded provider costs separately without deducting them from barber net. Only a verified dashboard admin can read these views, and successful reads append minimal audit records.
- `RULE-ADMIN-PAYOUT-ATTENTION` — Andrew authorised the recommended approach for `P5-T10`. Across all dates, page failed or cancelled obligations, open holds and unresolved provider attempts oldest first within the batch-item and unqueued-account sections. Show the actual recorded age, holding deadline, next action, worker recheck time and reason a payout cannot be retried yet when available. A worker recheck is conditional and is not a bank-arrival estimate. Use current bank mapping and returned-funds evidence to distinguish bank failure, reconciliation and conditional scheduled retry. Keep earlier paid and corrected states visible in the selected item's bounded history. Use the worker's recorded admin notice events without claiming delivery. An unqueued hold links to currently qualifying unallocated earnings for its stored cut-off and has no batch-item, transfer or payout identity. All views are read-only and exclude bank details, account credentials, idempotency keys and raw provider payloads.
- `RULE-ADMIN-DISPUTE-QUEUE` — Andrew approved Option A on 2026-12-06. A verified admin dashboard session can list disputes. Default to Active (`open` and `under_review`) ordered by creation time and dispute reference ascending. Offer an exact filter for each dispute status and an All filter. Within All, show active cases first and closed cases newest first with descending reference as the tie-break. Exact filters preserve the applicable order. Use bounded keyset pages from `CFG-ADMIN-DISPUTE-READS`. Show age from the creation timestamp and server evaluation time. Show the persisted earning amount only when the dispute is active and the linked earning is pending and unreleased. Keep submitted descriptions and participant details out of the list. Append a safe audit record for every successful read.
- `RULE-ADMIN-DISPUTE-DETAIL` — Andrew approved Option A on 2026-12-06. A verified admin dashboard session can read the selected dispute's category and submitted description. Show customer and barber display names and references, the approved booking, payment and earning records and paginated status history from `RULE-ADMIN-BOOKING-DETAIL`. Keep contact fields, home addresses, coordinates, access notes, raw provider payloads and other disputes' descriptions out of the response. Successful reads audit the verified actor, selected dispute reference and section without storing report text. The queue and detail are read-only. Resolution belongs to `P5-T07` and `P5-T08`.
- `RULE-ADMIN-BOOKING-DIRECTORY` — Andrew approved Option A on 2026-12-05. Search bookings by exact booking reference or linked request reference. Filter by stored booking status, booking type, customer/barber references and optional inclusive Australia/Sydney creation dates. An omitted date leaves that side open. Translate calendar dates to midnight bounds with an exclusive upper bound. Sort by creation time and reference, both descending. Keep a direct filter for `accepted_pending_payment` regardless of age. Return only the safe booking summary of reference, status, type, participant references, scheduled time, creation time and stored gross cents. Use `CFG-ADMIN-BOOKING-READS`. Audit each successful list read with safe actor and action metadata.
- `RULE-ADMIN-BOOKING-DETAIL` — Andrew approved Option A on 2026-12-05. Verified dashboard admins can read the booking, linked request state and stored service, price and cancellation policy snapshots. Display the recorded cancellation rule and refund progress separately from confirmed provider refunds. Show current payment and recovery state, stored gross and refunded cents, confirmed captured cents when provable, the current and retired Stripe PaymentIntent references, matched refund references, statuses and stored amounts, the earning and any dispute's reference, status and reason category. Page the full append-only status history oldest first with a reference tie-break, and show recorded actor role and reference, previous and next status, time and reason. Label an event with no recorded human actor as System. Page other related collections independently under `CFG-ADMIN-BOOKING-READS`. Keep dispute descriptions, addresses, coordinates, contact fields, booking notes, card details and raw provider payloads out of the response. Audit every successful detail or section read with the verified admin, booking reference and section. These reads never change booking or financial state.
- `RULE-ADMIN-BARBER-DIRECTORY` — Andrew approved Option A on 2026-12-05. Verified dashboard admins can search by case-insensitive display-name prefix or exact barber UUID. Return only reference, display name, join date, verification status and effective reliability level. Filter by verification and effective reliability using the same server instant. Use the bounds in `CFG-ADMIN-BARBER-READS`, newest first with descending reference as the tie-break. Audit each successful read with actor and action. Keep search terms and contacts out of URLs and audit.
- `RULE-ADMIN-BARBER-DETAIL` — Andrew approved Option A on 2026-12-05. Show only the barber's name, bio, years of experience, join date, setup status, verification, public service area label and Scheduled radius, plus the Connect and reliability summaries. For Available Now and Scheduled, show applicable discovery blockers or eligibility and demotion using the same server facts as search. Include incomplete Connect, no active eligible service, incomplete public profile, suspension, Available Now cooldown or no active eligible session, and missing Scheduled coverage setup when applicable. Eligibility still depends on the customer's service and address and any requested time. Show effective and automatic levels, override, current offences, cooldown, suspension review eligibility, recovery and human reinstatement. Independently page all services (including archived), sessions, bookings, earnings and payouts newest first. Show reference and creation time plus service name, price cents and active/archive state, session status and end time, booking type and status, or earning/payout status and net cents as applicable. Page all reliability events oldest first, including reference, occurrence time, offence marker, booking/correction reference, actor reference, reason, recorded level changes and policy evidence. Use the bounds in `CFG-ADMIN-BARBER-READS` and reference tie-break in the same direction as time. Keep exact locations, contact fields, customer data, identity documents, bank details and provider payloads out of the response. Read-only. Audit every successful read with actor, barber reference and section only.
- `RULE-ADMIN-BARBER-CONNECT-REQUIREMENTS` — Andrew approved Option A on 2026-12-05. Use the verified Connect refresh and webhook paths to store a snapshot of safe requirement categories and whether action is due or Stripe review is pending. Display the latest successful summary and its sync time. Show unavailable for a linked account until the first successful summary. A failed sync preserves the last successful snapshot. No Stripe call when reading the dashboard. Categorise as identity verification, business details, payout setup, terms acceptance or other Stripe requirement. Unknown items use the other category. Keep provider field paths, documents, bank details, account IDs and raw provider content out of the snapshot, response and audit. The summary never changes the verified Connect gate.
- `RULE-ADMIN-CLIENT-DIRECTORY` — Andrew approved Option A on 2026-12-05. Only a verified admin dashboard session can list customers. Search by case-insensitive display-name prefix or exact customer UUID. Filter by whether setup is complete. Return only reference, display name (nullable), joined date and setup status. Use bounded keyset pages ordered by joined date and reference, both descending. Trim the search and enforce `CFG-ADMIN-CLIENT-READS`. Append an audit record for each successful read, with the verified admin as actor and safe action metadata. Keep search terms and contact data out of audit records and URLs.
- `RULE-ADMIN-CLIENT-DETAIL` — Andrew approved Option A on 2026-12-05. Only a verified admin dashboard session can read a customer's profile, active and archived saved service addresses, bookings, payments, disputes and reviews. The profile adds email and mobile to the directory fields. Each section is independently paged, newest first with reference as the descending tie-break and limits from `CFG-ADMIN-CLIENT-READS`. Each row has its reference and creation time. Addresses show label, street, unit, locality, state, postcode and archived status. Bookings show type and status, payments show status and stored gross and refunded cents, disputes show status, and reviews show rating and visibility. Exclude access notes, coordinates, address-directory references, written dispute and review content, photos, payment provider and card details, and another party's personal fields. The profile and sections are read-only. Append an audit record before returning each successful read using the verified actor, customer reference and section only.
- `RULE-ADMIN-OVERVIEW-01` — Andrew approved Option A on 2026-12-05. Count current customer and barber profiles and unresolved bookings in `accepted_pending_payment`, `paid_confirmed`, `on_the_way`, `arrived`, `completed_by_barber`, `completion_prompt_sent` or `disputed`. Confirmed Scheduled bookings count even before the appointment. Open disputes include `open` and `under_review`. Show current payment and earning statuses for records created within the selected date range. The date filter applies only to those two breakdowns. Calendar inputs use inclusive Australia/Sydney dates and the query uses the half-open interval from the first midnight to the midnight after the last day. Read the default and maximum from `CFG-ADMIN-OVERVIEW`.
- `RULE-ADMIN-OVERVIEW-02` — Andrew approved Option A on 2026-12-05. Show current bookings awaiting capture, failed captures, open or under-review disputes, and payout items whose current status is failed, regardless of age. Each panel links to a read-only filtered list within the overview. Order by creation time then reference, oldest first, with bounded keyset pages from `CFG-ADMIN-OVERVIEW`. Only return the opaque record reference, current status and creation date. Retain the newest active dispute notice under `RULE-DISPUTE-08`. Full lists, details and resolution actions keep their owning tickets.

### Notifications

- `RULE-NOTIF-01` — Mobile push for request received, accepted, declined, expired, cancelled, barber on the way, barber marked complete and client completion prompt, final completion warning, dispute opened and resolved, review prompt, and payout or balance changes. A single client notice covers the barber marking complete and prompting the client to respond. Admin delivery follows `RULE-BOOKING-NOTIF-ADMIN-CHANNEL`; travel follows `RULE-BOOKING-NOTIF-ETA-SCOPE`.
- `RULE-NOTIF-02` — A notification payload carries no more personal data than the surface needs. Never an address, a phone number, or an amount that is not already the recipient's.
- `RULE-NOTIF-03` — Notification sends are recorded and failures logged. A failed push never blocks or reverses the state change that triggered it.
- `RULE-NOTIF-04` — No SMS at launch.
- `RULE-NOTIF-05` — The client Discover bell opens recent booking updates, newest first, with the existing client booking page size. Read the verified client's booking status history and terminal request states. Show acceptance with payment pending, confirmation, decline, expiry, cancellation, travel, arrival, completion and dispute updates. Each item opens its owned request or booking. Return only the event and destination IDs, status, timestamp and public barber name. In-app updates read committed state independently of push delivery. The screen groups updates by the client device’s calendar date, with Today and Yesterday followed by dated sections.
- `RULE-BOOKING-NOTIF-ETA-SCOPE` — Andrew approved Option A on 2026-12-12. Push the durable on-the-way status. Keep fresh ETA updates in the booking under `RULE-ETA-10`. ETA-change push is deferred until an approved event can drive it without storing travel times.
- `RULE-BOOKING-NOTIF-ADMIN-CHANNEL` — Andrew approved Option A on 2026-12-12. Surface durable dispute and payout alerts with links or corrective guidance inside the verified admin dashboard. Clients and barbers receive mobile push on their own current registrations. Browser push is outside this slice.
- `RULE-SENTRY-JS-ERROR-PRIVACY` — Andrew approved Option A for `P6-T03` on 2026-12-12. Send JavaScript errors from mobile and admin, including admin server rendering errors, to the app's environment-specific Sentry project. Build and environment labels, allowlisted stack and source-map identifiers, and an optional verified opaque account ID are sufficient. Strip raw messages, request data, breadcrumbs, arbitrary context and attachments before transmission. Configure each Sentry destination to discard stored IP addresses and IP-derived location values. Keep native crash uploads, replay, tracing and logs disabled. Native crash reporting requires separate pre-upload privacy verification on Android and iOS.
- `RULE-ANALYTICS-DEVELOPMENT` — Andrew approved Option A for `P6-T04` on 2026-12-13. Verify collection with explicitly allowlisted synthetic accounts in a dedicated customer-owned PostHog development project. Keep real-account collection disabled pending launch privacy review under `RULE-ONBOARD-PRIVACY`. Use explicit server-side event capture with person profiles, automatic capture, replay and IP-derived location disabled. Analytics delivery is best-effort and must not change a marketplace outcome.
- `RULE-ANALYTICS-STAGING` — Andrew approved a separate customer-owned PostHog staging project on 2026-12-14. Extend the server-side synthetic-account allowlist and existing privacy controls to the staged database and verify stored stage events. Keep real-account collection disabled, and keep the project key and environment control in staging Vault. Use the same explicit events and privacy filters as `RULE-ANALYTICS-DEVELOPMENT`.
- `RULE-ANALYTICS-CUSTOMER-FUNNEL` — Andrew approved Option A for `P6-T04` on 2026-12-13. Attribute committed booking milestones to the booking customer's opaque ID, including transitions caused by a barber, admin or workflow. Account events use the verified account's opaque ID. Permit only booking type, the catalogue category's opaque ID and an allowlisted outcome when relevant. Omit a dimension when it is unavailable or inapplicable. Do not send amounts, price or distance bands, names, addresses, locations, search text, provider identifiers or booking IDs.
- `RULE-EDGE-LOG-CORRELATION` — Andrew approved Option A for `P6-T05` on 2026-12-13. Internal Supabase operational logs may carry a server-generated correlation ID, verified actor ID and role, confirmed opaque booking, booking-request and payment IDs, and Stripe's API request ID. Propagate only the ephemeral correlation ID as tracing context on synchronous outbound calls. Start a fresh trace for independently initiated webhook and worker requests and link them using available verified references. Keep secrets, payloads, amounts, names, addresses, locations and contact details out of operational logs. Keep payment idempotency keys and immutable audit and status history independent of logging.
- `RULE-PUSH-PERMISSION-CONTEXT` — Andrew approved Option A for `P6-T01` on 2026-12-11. Offer a small optional Enable notifications action during customer booking review and on the barber homepage after onboarding. Only this action opens the system permission prompt. If permission is denied, explain which alerts the person may miss and keep booking, requests and in-app updates available. Refresh an existing enabled registration without presenting a permission prompt.
- `RULE-PUSH-SHARED-DEVICE-SIGNOUT` — Andrew approved Option A for `P6-T01` on 2026-12-11. Revoke the current app installation's push registration before completing sign-out. When revocation cannot be confirmed, retain the session and offer retry. The sender stops selecting that session's registration after revocation. A notification already handed to the provider can still arrive, so keep lock-screen copy generic and require the owning authenticated session for details. A delayed refresh from the revoked session cannot restore its registration.

### Copy and claims

- `RULE-COPY-01` — Client-facing and barber-facing copy must describe what the system actually does. Do not imply live tracking (`ADR-004`), do not describe a QuickTrimr balance as money already paid (`RULE-EARN-04`), and do not describe authorised funds as captured. This applies to the app, notifications, and the Wix site.

### Pending rules — reserved IDs, not yet decided

These IDs are cited by tickets but the rule does not exist yet. The decision ticket named writes it. **A ticket citing one of these cannot start until that decision closes.**

| Reserved ID | What it will say | Written by |
|---|---|---|

No reserved business-rule IDs remain. The scheduling architecture is decided in `ADR-011`;
its production implementations remain with the owning build tickets.

---

## 10. Statuses and Enums

Statuses are backend-controlled (`ADR-010`). Every set below is defined once in `packages/shared` and imported everywhere — mobile, admin, and functions.

### ENUM-USER-ROLE

```txt
client  barber  admin
```

### ENUM-VERIFICATION-STATUS

```txt
not_started  pending  verified  failed  requires_review
```

### ENUM-BOOKING-TYPE

```txt
available_now  scheduled
```

### ENUM-BOOKING-STATUS

```txt
requested
expired
declined
accepted_pending_payment
paid_confirmed
on_the_way
arrived
completed_by_barber
completed_by_client
completion_prompt_sent
completed
cancelled
disputed
refunded
admin_resolved
```

`accepted_pending_payment` exists because acceptance and capture are two steps (`ADR-006`). A booking sitting in it means capture is in flight or has failed — it is the state `RULE-PAY-05` recovers from, and it must be visible to admin.

### ENUM-REQUEST-STATUS

```txt
pending  accepted  declined  expired  cancelled
```

### ENUM-PAYMENT-STATUS

```txt
requires_authorisation
authorised
authorisation_cancelled
capture_pending
captured
capture_failed
refunded
partially_refunded
disputed
```

### ENUM-EARNING-STATUS

```txt
pending  available  queued_for_payout  paid_out  reversed
```

| Status | Meaning |
|---|---|
| `pending` | Client has paid; the job is not completed or auto-completed yet |
| `available` | Job complete; the amount sits in the barber's **QuickTrimr balance**, not their bank (`RULE-EARN-04`) |
| `queued_for_payout` | Included in an open payout batch |
| `paid_out` | The batch has settled |
| `reversed` | Reversed by refund, dispute resolution, or chargeback |

### ENUM-PAYOUT-STATUS

```txt
draft  queued  processing  paid  failed  cancelled
```

### ENUM-AVAIL-STATUS

```txt
active  busy  expired  manually_disabled  auto_disabled  cancelled
```

### ENUM-DISPUTE-STATUS

```txt
open  under_review  resolved_client_refund  resolved_barber_paid  resolved_partial_refund  resolved_operational  cancelled
```

`resolved_client_refund` denotes the full-client-refund resolution. `resolved_operational` records the operational outcome already permitted by `RULE-DISPUTE-04`; it is distinct from cancelling a dispute and does not establish review eligibility (`RULE-REVIEW-06`).

### ENUM-RELIABILITY-LEVEL

```txt
good_standing  watch  limited  restricted  suspended
```

---

## 11. Database Model Reference

Starting tables:

```txt
profiles                    client_profiles           barber_profiles
client_addresses            service_categories        barber_services
available_now_sessions      booking_requests          bookings
booking_services            booking_status_history    payments
barber_earnings             payout_batches            payout_batch_items
disputes                    reviews                   notifications
audit_logs                  barber_reliability_events barber_reliability_state
```

Principles:

- **Every table has RLS.** A table without it is a bug (`ADR-001`). Verify denial at the API, never the UI.
- PostGIS for every location column and every distance query (`ADR-008`).
- Integer cents for every monetary column (`ADR-009`).
- Price and commission snapshots on the booking, not looked up live.
- Every booking status transition writes `booking_status_history` (`ADR-010`).
- Every sensitive action writes `audit_logs`, append-only (`ADR-013`).
- Payments and earnings are separate tables. A payment is what the client paid; an earning is what the barber is owed. They are not the same number and never share a row.
- Config-driven values are read from config (§13), never baked into a column default that silently becomes the rule.
- Indexes for the access patterns that actually exist: booking status, barber id, client id, booking type, created date, Available Now session status, geography, payment status, dispute status.
- Pagination on anything that grows.

### Access expectations

**Client** reads: own profile, own addresses, own requests, bookings, payments in safe form, own disputes, own reviews, and public barber data. Never another client's anything, never barber private data, never payout internals, never audit logs.

**Barber** reads: own profile and services, own Available Now sessions, requests addressed to them, own bookings, own earnings, own reviews, and client contact details **only for an accepted active booking**. Never another barber's data, never unrelated client data, never platform payment totals, never audit logs.

**Admin** reads operational data through admin-authorised paths only (`RULE-ADMIN-01`).

---

## 12. API / Edge Function Rules

Every Edge Function must:

- Validate authentication. The user id comes from the verified JWT, **never the body**.
- Validate role.
- Validate input with a Zod schema from `packages/validation`.
- Recompute anything financial server-side. Never trust a client-supplied amount, commission, status, role, or user id.
- Use the shared error and response helpers, and return typed, safe errors that do not leak internals.
- Use a deterministic, server-derived idempotency key wherever a repeat call is possible.
- Handle concurrency where two callers can race (acceptance is the obvious one).
- Write an audit log for sensitive actions (`ADR-013`).
- Return only what the caller needs.

### RULE-API-CONTRACT-FOUNDATION — Executable contracts before implementation

On 2026-11-04 Andrew approved Option A for `P0-T08`: retain coverage of every function in
the inventory below (49 at approval), and extend `packages/validation` with the missing
request/response schemas rather than limiting documentation to the 15 contracts delivered
by `P0-T07`. Deliver importable synthetic fixtures, per-function caller/error definitions and
tests that detect drift between the inventory, schemas, fixtures and documentation. Keep the
existing contracts compatible unless an explicit KB/backlog inconsistency requires a recorded
correction. This is contract work, not implementation of the later features or provider calls.

The inventory is not a grant of public HTTP access. User-facing calls authenticate the
verified JWT and resolve permissions server-side (`ADR-001`, `RULE-ADMIN-01`); server-only
operations remain inaccessible to mobile/admin callers and recheck authoritative persisted state
(`ADR-011`). Stripe webhooks authenticate the original raw body using the provider signature
before decoding (`RULE-PAY-07`), not a user JWT. Document the relevant caller boundary for each
entry; schemas and fixture tests are never evidence that authentication or idempotency works.

Reuse shared enums and the `{ error, fields? }` envelope. Record technical error identifiers and
payload shapes in the executable contract, without inventing product statuses, price/radius
bounds, financial allocation, operational defaults or permissions. Business validation still
uses the owning KB rules and server configuration; an undecided product rule must be raised
through the TBC/drift protocol, not hidden in a schema. Fixtures contain synthetic data only,
are opt-in development imports, and must never be wired into production as a fallback.

### RULE-ADMIN-BARBER-STATUS-ALIAS — One audited reliability operation

Andrew confirmed on 2026-11-05 that `admin-update-barber-status` is an alias of
`admin-update-reliability-state`, not an independent mutation. Both names use the same request,
response, server-side admin authorization, mandatory reason, append-only reliability/audit
history and suspension/reinstatement safeguards (`RULE-RELY-05`, `RULE-RELY-06`, `ADR-013`).
Both routes delegate to the audited engine operation in `P3-T12`. The operator interface is owned by `P5-T13`. This creates no second
status enum, independent moderation permission or manual Stripe verification override.

Function inventory:

```txt
auth / onboarding    create-or-sync-profile  complete-client-profile  complete-barber-profile
                     manage-client-addresses
                     create-stripe-connect-onboarding-link  refresh-stripe-connect-status

services / pricing   create-service-category  update-service-category  archive-service-category
                     upsert-barber-service  archive-barber-service

public profiles      get-public-barber-profile

available now        start-available-now-session  update-available-now-session
                     stop-available-now-session  search-available-now-barbers
                     auto-disable-unresponsive-barber  get-discovery-filters

booking requests     create-booking-request  accept-booking-request  decline-booking-request
                     expire-booking-request  cancel-booking-request

payments             create-payment-authorisation  capture-authorised-payment
                     cancel-payment-authorisation  stripe-webhook  create-refund

lifecycle            mark-on-the-way  update-eta  mark-arrived
                     mark-job-complete-by-barber  confirm-job-complete-by-client
                     open-dispute  auto-complete-after-barber-complete-timeout
                     send-final-completion-prompt  auto-complete-after-final-prompt
                     cancel-booking

earnings / payouts   create-barber-earning  release-barber-earning
                     queue-payout-batch  process-payout-batch  mark-payout-batch-paid

reviews              create-review  update-review-admin-visibility  read-client-bookings

admin                admin-list-bookings  admin-get-booking-detail
                     admin-list-disputes  admin-get-dispute-detail
                     admin-override-booking-status  admin-resolve-dispute
                     admin-issue-refund  admin-update-barber-status
                     admin-update-reliability-state  admin-view-platform-analytics
                     admin-list-clients  admin-read-client-detail
                     admin-list-barbers  admin-read-barber-detail
```

---

## 13. Configuration Values

These are read from config. **A literal `5`, `12`, `20`, `60` or `2` inside feature logic is a defect**, and where a value affects money or history it is snapshotted on the booking (`ADR-009`).

| ID | Value | Notes |
|---|---|---|
| `CFG-COMMISSION-PCT` | 20 | Percentage of booked service price only. Snapshotted per booking; rounding and processing-fee treatment per `RULE-PAY-11`. |
| `CFG-SIGNUP-TERMS-VERSION` | Development preview | Identifies the Terms & Conditions text presented to new authenticated accounts. Replace it with the matching published version before opening external signup (`RULE-ONBOARD-TERMS`). |
| `CFG-AVAIL-EXPIRY-MIN` | `5` | Available Now request expiry, minutes (`RULE-AVAIL-06`). |
| `CFG-DISCOVERY-RADIUS-KM` | `{"min":1,"max":50}` | Andrew approved inclusive client search-radius bounds, including fractions, for both booking types on 2026-11-20. Separate from the barber's coverage radius; both constraints must pass (RULE-DISCOVERY-06). |
| `CFG-DISCOVERY-PAGE-SIZE` | `{"min":1,"max":50,"default":20}` | Andrew approved integer page limits and the omitted-limit default on 2026-11-20 (RULE-DISCOVERY-06). Apply ordering before the database limit. |
| `CFG-BARBER-INBOX-PAGE-SIZE` | `{"default":20,"max":50}` | Andrew approved bounded expiry-ordered pages for a barber’s own unexpired pending requests (RULE-BARBER-INBOX-01). A requested size must be a positive integer no greater than the configured maximum. |
| `CFG-DISCOVERY-MAP-REFRESH-MS` | `2000` | Andrew approved Option A on 2026-11-22: minimum milliseconds between gesture-triggered map refresh starts, only after a completed user gesture, with one coalesced trailing refresh. Read from server config; no hard-coded fallback. This is UI request throttling, not business-state enforcement. |
| `CFG-DISCOVERY-DISTANCE-BANDS` | `{"upperMeters":[2000,5000,10000],"labels":["under-2km","2-5km","5-10km","10km+"]}` | Runtime representation of the existing RULE-DISCOVERY-05 half-open bands. Exact boundaries belong to the next band; no new precision decision or rounding rule is introduced. |
| `CFG-AVAIL-SESSION-RADIUS-KM` | `{"min":1,"max":50}` | Inclusive Available Now session-radius bounds in kilometres; fractions allowed (`RULE-AVAIL-08`). |
| `CFG-AVAIL-SESSION-MAX-HOURS` | `12` | Maximum future Available Now session end time from current server time on each start/update. The end must be strictly in the future (`RULE-AVAIL-08`). |
| `CFG-SCHED-EXPIRY-HOURS` | `2` | Scheduled request expiry, hours (`RULE-SCHED-02`). |
| `CFG-ACCEPTED-PAYMENT-RECOVERY-WINDOW` | `{"available_now_minutes":5,"scheduled_hours":2}` | Start once at first confirmed payment failure or expiry. Scheduled recovery ends by appointment start; retries never reset the window (`RULE-PAY-17`). |
| `CFG-COMPLETION-RESPONSE-MIN` | `60` | Client response window after barber marks complete (`RULE-COMPLETE-02`). |
| `CFG-NO-ACTION-WARNING-HOURS` | `6` | Before the final completion prompt (`RULE-COMPLETE-04`). |
| `CFG-FINAL-DISPUTE-WINDOW-MIN` | `60` | Dispute window after the final prompt (`RULE-COMPLETE-04`). |
| `CFG-CLIENT-DISPUTE-DESCRIPTION-LENGTH` | `{"min":1,"max":1000}` | Inclusive character range after trimming leading and trailing whitespace in the mobile dispute form (`RULE-DISPUTE-09`). |
| `CFG-MISSED-REQUEST-THRESHOLD` | `2` | Consecutive missed requests before auto-disable (`RULE-AVAIL-03`). |
| `CFG-BOOKING-PUSH-WORKER-OPERATIONS` | `{"sweepSeconds":10,"batchSize":100,"scheduledConcurrency":1,"maxSendAgeHours":24,"retryDelaySeconds":[30,120,300],"receiptPollMinutes":15,"receiptRetentionHours":24,"healthCheckSeconds":60,"staleHeartbeatSeconds":120,"overdueSeconds":60,"runRetentionDays":30}` | Andrew approved Option A on 2026-12-12. Cap sends by the authoritative event deadline and maximum send age. Recheck event eligibility and device registration before submission. Recover claims interrupted before submission. Retry confirmed transient rejections only. Record and alert on ambiguous submissions without replaying them. Preserve minimal event and outcome evidence independently of expiring run telemetry. Verify with disposable local Supabase, an independent test alert receiver and the existing Android development build. |
| `CFG-AUTO-COMPLETION-WORKER-OPERATIONS` | `{"sweepSeconds":10,"reconcileSeconds":30,"batchSize":500,"scheduledConcurrency":1,"healthCheckSeconds":60,"staleHeartbeatSeconds":120,"overdueSeconds":60,"runRetentionDays":30,"peakDueBookings":1000,"peakHistoricalBookings":100000,"peakLatenessSecondsExclusive":60}` | Andrew approved Option A on 2026-12-03. The primary and reconciliation sweeps share one execution slot and a 500-booking limit per pass. An independent check alerts on failed runs, primary heartbeat older than 120 seconds, or work overdue by more than 60 seconds. Keep immutable history and retain operational runs for 30 days. Verify on isolated local Supabase with an independent monitor and local alert receiver. Across both completion stages and warning publication, test 1,000 simultaneous due bookings alongside 100,000 historical bookings with every effect strictly less than 60 seconds late and never early. Report failed measurements before changing settings. |
| `CFG-REQUEST-EXPIRY-WORKER-OPERATIONS` | `{"sweepSeconds":10,"reconcileSeconds":30,"batchSize":500,"scheduledConcurrency":1,"healthCheckSeconds":60,"staleHeartbeatSeconds":120,"overdueSeconds":60,"runRetentionDays":30,"peakDueRequests":1000,"peakHistoricalRequests":100000,"peakExpiryLatenessSecondsExclusive":60}` | Andrew approved Option A on 2026-11-26. Run one scheduled batch at a time across the 10-second primary and 30-second reconciliation jobs. Independent minute-level checks alert on a failed run, stale heartbeat over 120 seconds or due work over 60 seconds old. Retain operational runs for 30 days and preserve immutable audit/history. Test 1,000 simultaneous due requests alongside 100,000 historical requests with no early expiry and less than 60 seconds lateness under normal scheduling. Report failed measurements before changing settings. Product deadlines remain authoritative. |
| `CFG-AVAIL-WORKER-OPERATIONS` | `{"sweepSeconds":10,"batchSize":500,"scheduledConcurrency":1,"healthCheckSeconds":60,"staleHeartbeatSeconds":120,"overdueSeconds":60,"runRetentionDays":30,"peakDueSessions":1000,"peakHistoricalSessions":100000,"peakExpiryLatenessSecondsExclusive":60}` | Andrew approved these P2-T03 development settings on 2026-11-20. A failed run is unhealthy; heartbeat age greater than 120 seconds or active work overdue by more than 60 seconds is unhealthy. Test all 1,000 simultaneous deadlines alongside 100,000 historical sessions: every effect must occur at/after its deadline and less than 60 seconds late. Keep at most one scheduled sweep in flight, processing at most 500 sessions per transaction. Independent monitoring checks every minute. Thirty-day operational run retention never permits pruning immutable audit/history. These are measured acceptance targets, not demonstrated capacity or a production SLA; report failed measurements before changing the approved settings. |
| `CFG-AVAIL-WORKER-TEST-PROJECT` | `{"projectRef":"ysmsnhucvcocwdprdkkc","organizationId":"rwmvqrmqtpqboeekagfz"}` | The sole empty customer-owned QuickTrimr Supabase project verified in the approved hosted-test setup: Tokyo Free/Nano, zero Auth users, stored objects and application tables before deployment. Customer browser ownership and CLI/server API access were checked. Never target another linked project, silently create a paid project, or treat this as a production deployment authorization. |
| `CFG-AVAIL-WORKER-MONITOR` | `{"provider":"sentry","organizationSlug":"quicktrimr","organizationId":"4512461851983872","projectSlug":"quicktrimr-availability-worker","projectId":"4512461869744128","ingestHost":"o4512461851983872.ingest.us.sentry.io","region":"US","environment":"development","monitorSlug":"available-now-worker-health"}` | Dedicated backend monitoring project created under the verified customer-owned Sentry organization. The customer selected US storage during signup. Use one minute-level health monitor for the ten-second sweep, within the Developer plan's one included Cron monitor. SENTRY_WORKER_DSN belongs only in backend secret storage; no SDK or DSN is added to mobile/admin in P2-T03. Actual scheduler, monitor and alert tests remain required. |
| `CFG-AVAIL-WORKER-ALERT-EMAIL` | `joel@quicktrimr.com` | Andrew explicitly approved sending this worker's operational alerts to Joel on 2026-11-20, separately from account ownership. Covers the controlled alert-delivery checks required by P2-T03; unrelated messages are not authorized. |
| `CFG-LATE-CANCEL-WINDOW-HOURS` | `12` | Late-cancellation window for Scheduled bookings (`RULE-CANCEL-02`). |
| `CFG-ETA-REFRESH-MIN` | `3` | Fixed ETA refresh interval in minutes (`RULE-ETA-04`). |
| `CFG-ETA-STALE-MIN` | `6` (historical) | Original stored-ETA staleness threshold, superseded for this release by `RULE-ETA-10`. |
| `CFG-BARBER-SERVICE-RADIUS-KM` | `{"min":1,"max":50}` | Inclusive Scheduled service-radius bounds in kilometres. Fractional values are allowed (`RULE-BARBER-SERVICE-AREA-01`). |
| `CFG-BARBER-PHOTO-LIMITS` | `{"maxBytes":5242880,"maxPixelsPerSide":2048,"signedUrlSeconds":600}` | Server-enforced byte and longest-side limits for normalized JPEG profile photos, and signed URL lifetime (`RULE-BARBER-PHOTO-01`). |
| `CFG-BARBER-GALLERY-MAX-PHOTOS` | `12` | Maximum photos in one barber's work gallery (`RULE-BARBER-GALLERY-01`). |
| `CFG-REVIEW-MAX-PHOTOS` | `3` | Maximum photos attached to a single review (`RULE-REVIEW-10`). |
| `CFG-PAYOUT-SCHEDULE` | `{"frequency":"weekly","weekday":"Monday","time":"10:00","timezone":"Australia/Sydney"}` | Scheduled processing start and strict availability cut-off, local daylight saving; not a bank-arrival promise (`RULE-EARN-07`). Freeze the scheduled instant/config on the batch; late workers do not move it. |
| `CFG-PAYOUT-WORKER-OPERATIONS` | `{"sweepSeconds":60,"batchSize":20,"concurrency":4,"perBarberConcurrency":1,"claimSeconds":120,"healthCheckSeconds":60,"staleHeartbeatSeconds":180,"overdueSeconds":300,"holdingDeadlineNoticeDays":7,"runRetentionDays":30}` | Andrew approved Option A on 2026-11-30. Use renewable claims and a separate health check. Alert on failed runs, stale heartbeat, overdue actionable work and new holds or uncertain outcomes. Escalate before a verified provider deadline, including immediate escalation inside the notice window. Only operational telemetry expires. Verify using disposable local Supabase, a separate local test alert receiver and the customer Stripe sandbox. |
| `CFG-PAYOUT-MIN-CENTS` | `1` | Integer AUD cents; pay every positive eligible total, with no additional QuickTrimr minimum (`RULE-EARN-07`). |
| `CFG-BARBER-EARNINGS-PAGE-SIZE` | `20` | Newest entries first with access to older entries, including reversed earnings. Summary amounts are all-time totals grouped by current earning status. Andrew approved Option A on 2026-11-30. |
| `CFG-CLIENT-BOOKING-PAGE-SIZE` | `20` | Server-controlled page size for each client booking segment (`RULE-CLIENT-BOOKING-VIEWS-01`). |
| `CFG-BARBER-BOOKING-PAGE-SIZE` | `20` | Server-controlled page size for each barber booking segment (`RULE-BARBER-BOOKING-VIEWS-01`). |
| `CFG-BARBER-BOOKING-DETAILS-LEAD-MIN` | `120` | Scheduled service window starts exactly this many minutes before the saved appointment. Server time determines eligibility under `RULE-BARBER-BOOKING-DETAILS-01`. |
| `CFG-CANCEL-REFUND-PCT` | `scheduled: 75; available_now: 50` | Client late-cancellation refund percentage of booked service price; snapshot at request time, round refund up (`RULE-CANCEL-07`). |
| `CFG-INCONVENIENCE-FEE` | `scheduled: 25; available_now: 50` | Percentage allocation of booked service price, funded entirely by withheld client funds. Must complement the refund percentage; exact cents are service price minus rounded-up refund, not independently rounded. Snapshot at request time; no extra charge or fixed-dollar cap (`RULE-CANCEL-07`). |
| `CFG-RELIABILITY-WINDOW-DAYS` | `30` | Elapsed-day rolling window; lower boundary excluded, current timestamp included (`RULE-RELY-06`). |
| `CFG-RELIABILITY-RESET-DAYS` | `30` | Offence-free elapsed days to automatic good standing; equals the launch window; never overrides an admin suspension (`RULE-RELY-06`). |
| `CFG-RELIABILITY-COOLDOWN-MIN` | `60` | Available Now only, from each new offence at/above the limited threshold; no restart on retries/login/recovery (`RULE-RELY-06`). |
| `CFG-RELIABILITY-THRESHOLDS` | `watch: 1; limited: 2; restricted: 3; suspension_review: 4` | Current non-excused offence counts; suspension always requires admin approval (`RULE-RELY-06`). |
| `CFG-RELIABILITY-SEARCH-PENALTY` | `after_non_restricted` | Restricted barbers follow all otherwise eligible non-restricted barbers in both search types; retain normal deterministic ordering within each group (`RULE-RELY-06`). |
| `CFG-RELIABILITY-RECOVERY-WORKER-OPERATIONS` | `{"sweepSeconds":60,"reconcileSeconds":300,"batchSize":500,"scheduledConcurrency":1,"healthCheckSeconds":60,"staleHeartbeatSeconds":180,"overdueSeconds":300,"runRetentionDays":30,"peakDueBarbers":1000,"peakHistoricalEvents":100000,"peakRecoveryLatenessSecondsExclusive":300}` | Andrew approved Option A on 2026-11-30. Verify with disposable local Supabase, an independent monitor and a local test alert receiver. Alert on a failed run, a stale primary heartbeat or overdue recovery. Scheduled recovery never runs early. Exact server-side eligibility remains authoritative independently of recovery lag. Preserve immutable history. |
| `CFG-SCHED-MIN-LEAD-MIN` | `240` | Minimum lead time for a Scheduled request, in minutes (`RULE-SCHED-04`). |
| `CFG-SCHED-MAX-HORIZON-DAYS` | `30` | Maximum horizon for a Scheduled request, in days (`RULE-SCHED-04`). |
| `CFG-REVIEW-DEADLINE-DAYS` | `14` | Review window from completion, or from an eligible admin resolution, in days (`RULE-REVIEW-06`). |
| `CFG-REVIEW-TEXT-MAX-CHARS` | `500` | Maximum Unicode characters after trimming optional review text (`RULE-REVIEW-03`). |
| `CFG-PROFILE-REVIEW-PAGE-SIZE` | `20` | Visible reviews per barber profile page, newest first (`RULE-REVIEW-08`). |
| `CFG-GOOGLE-DEV-BUDGET` | `{"amountCents":10000,"currency":"AUD","period":"monthly"}` | Andrew confirmed A$100 monthly for development on 2026-10-14. This is a project-scoped alerts-only budget, not a hard usage/spending cap. Do not silently substitute another billing currency or convert the amount. Thresholds and quotas were subsequently approved on 2026-10-20 in the config below. |
| `CFG-GOOGLE-DEV-ALERT-EMAIL` | `joel@quicktrimr.com` | Andrew confirmed Joel as the development budget-alert recipient on 2026-10-14. Actual recipient delivery/settings must be verified in Google Cloud. |
| `CFG-GOOGLE-DEV-ALERT-THRESHOLDS` | `{"actualSpendPercent":[50,80,100],"forecastSpendPercent":[100]}` | Andrew explicitly approved these development budget-alert thresholds on 2026-10-20. Send to `CFG-GOOGLE-DEV-ALERT-EMAIL`; verify saved project scope, currency, thresholds and recipient. Alerts are not a spending cap. |
| `CFG-GOOGLE-DEV-QUOTAS` | `{"mapsJavaScriptMapLoadsPerMinutePerProject":30000,"placesNewAutocompleteRequestsPerMinutePerProject":12000,"placesNewOtherObservedMethodsRequestsPerMinutePerProject":600,"routesComputeRoutesRequestsPerMinutePerProject":3000,"routesComputeRouteMatrixElementsPerMinutePerProject":3000,"nativeMapsSdkQuotaPolicy":"retain_observed_development_defaults"}` | The original 2026-10-20 policy is amended by Andrew's approval to retain the observed `quicktrimr-dev` limits unchanged: first Maps JavaScript, then Places (New), Routes, and the adjustable unlimited iOS native defaults. The Android native unlimited defaults had no adjustable quota in this session. The Places 600/minute value applies only to the observed methods recorded in P0-T20 evidence, not future methods. Read back the effective project metrics, values and scopes; do not submit quota changes or assume unobserved limits are approved. No quota or budget guarantees a A$100 spending cap. No app business rule or staging/production quota changes. |
| `CFG-DEV-MOBILE-IDENTIFIERS` | `{"androidPackage":"com.quicktrimr.dev","iosBundleIdentifier":"com.quicktrimr.dev"}` | Provisional values selected under Andrew's permission to use any development placeholders (`RULE-OPS-DEV-PLACEHOLDERS`). Configure the actual development app to match before key-restriction tests. |
| `CFG-STAGING-MOBILE-IDENTITY` | `{"androidPackage":"com.quicktrimr.staging","iosBundleIdentifier":"com.quicktrimr.staging","scheme":"quicktrimr-staging"}` | Separate native identity and callback scheme for the staging build, approved on 2026-12-14. Verify restrictions with the actual Android signing fingerprint. Use the matching beta app record in `P6-T10`. |
| `CFG-PRODUCTION-MOBILE-IDENTITY` | `{"androidPackage":"com.quicktrimr","iosBundleIdentifier":"com.quicktrimr","scheme":"quicktrimr-production"}` | Andrew approved Option A on 2026-12-14, subject to availability in the customer-owned store accounts. Use this identity for the production profile and verify it against the actual signing and provider configuration before release. The staging TestFlight app continues to use `CFG-STAGING-MOBILE-IDENTITY`. |
| `CFG-STAGING-GOOGLE` | `{"amountCents":2500,"currency":"AUD","period":"monthly","alertEmail":"joel@quicktrimr.com","actualSpendPercent":[50,80,100],"forecastSpendPercent":[100],"computeRoutesRequestsPerMinutePerProject":10}` | Staging-only project, Android and iOS Maps SDKs and server-side Compute Routes. Restrict native keys to their staging app identities and the server key to Routes. Read back the supported native quotas. If the requested Routes limit cannot be set, report the effective limit and ask before substituting it. The budget is alerts-only. |
| `CFG-STAGING-RESOURCES` | `{"supabaseProjectRef":"ohxiovnnsmbrrjyatjdf","stripeTestAccountId":"acct_1UmKz8BxGj9DdIkn","googleProjectId":"quicktrimr-staging","sentryAdminProject":"quicktrimr-admin-staging","sentryMobileProject":"quicktrimr-mobile-staging"}` | Public identifiers of the actual customer-owned staging targets created under `RULE-OPS-STAGING`. Provider settings, credentials and end-to-end verification are tracked separately in the staging runbook. |
| `CFG-DEV-PROVIDER-URLS` | `{"browserReferrers":["http://localhost:3000/*","http://127.0.0.1:3000/*"],"stripeReturnUrl":"http://localhost:4242/connect/return","stripeRefreshUrl":"http://localhost:4242/connect/refresh"}` | Local development placeholders under `RULE-OPS-DEV-PLACEHOLDERS`; Next development uses port 3000 and a separate local Connect verification probe is planned on port 4242. These are not deployed routes or mobile onboarding implementation. |
| `CFG-ADMIN-BOOKING-READS` | `{"pageSize":20,"timezone":"Australia/Sydney"}` | Maximum and default booking directory and detail page sizes, and timezone for booking creation-date filters. Andrew approved for `P5-T04`. |
| `CFG-ADMIN-DISPUTE-READS` | `{"pageSize":20}` | Default and maximum queue page size. Linked booking sections use `CFG-ADMIN-BOOKING-READS`. Andrew approved for `P5-T06`. |
| `CFG-ADMIN-BARBER-READS` | `{"pageSize":20,"maxSearchLength":254}` | Barber directory and history page size and maximum trimmed search characters. Andrew approved for `P5-T03`. |
| `CFG-ADMIN-CLIENT-READS` | `{"pageSize":20,"maxSearchLength":254}` | Customer directory and related-record page size and maximum trimmed search characters. Andrew approved for `P5-T02`. |
| `CFG-ADMIN-OVERVIEW` | `{"timezone":"Australia/Sydney","defaultDays":30,"maxDays":90,"pageSize":20}` | Calendar date window and maximum, and attention page size. The default includes the current Sydney day. Andrew approved for `P5-T01`. |
| `CFG-ADMIN-SESSION-HOURS` | `8` | Maximum elapsed hours from successful admin dashboard sign-in. The server requires a fresh sign-in at expiry; token refresh and activity do not extend the deadline. This applies to admin dashboard access independently of mobile sessions. Andrew approved Option A for `P1-T02`. |

Config stored in the database lives in a platform config table, is updatable only by an admin, and is audit logged.

`CFG-STRIPE-WEBHOOK-WORKER` — Andrew approved a durable receipt before acknowledgement, a local Supabase sweep every 10 seconds, at most 20 events per sweep and at most four concurrent reconciliations. Retry failures after 1, 5, 15 and 60 minutes. Flag the fifth failed attempt for operator replay, preserving the receipt and append-only outcomes. Load-test a warmed endpoint with 100 simultaneous signed deliveries while processing is paused, with acknowledgement p99 under one second.

---

## 14. Open Decisions (TBC Register)

**Never delete a row.** When a decision is made, rewrite the row in place as `RESOLVED → <id>` and leave it. Tickets cite these IDs.

| ID | Question | Blocks | Decided by |
|---|---|---|---|
| `TBC-STAGING-HOSTING` | **RESOLVED → `RULE-OPS-STAGING`** — Andrew confirmed Render Free for initial staging on 2026-12-14. Vercel Pro is the planned replacement once Joel's team can activate billing. | `P6-T09` hosted database and admin deployment | Andrew |
| `TBC-STAGING-GOOGLE-LIMITS` | **RESOLVED → `CFG-STAGING-GOOGLE`** — Andrew selected the staging-only budget, alerts and quota policy on 2026-12-14. | `P6-T09` staging Maps and ETA | Andrew |
| `TBC-STAGING-ROUTES-FREE-TRIAL-LIMIT` | The staged Compute Routes project limit is 3,000 requests/minute and Google's Free Trial console reports it as non-adjustable. A: explicitly accept the observed 3,000/minute value for this staging project with the independent A$25 alerts-only budget. B: leave the Routes server key unconfigured until Google permits the approved 10/minute limit. | `P6-T09` staged Routes configuration and verification | Andrew |
| `TBC-STAGING-APP-IDENTITY` | **RESOLVED → `CFG-STAGING-MOBILE-IDENTITY`** — Andrew selected the separate staging identity on 2026-12-14. | `P6-T09` staged build and key restrictions, `P6-T10` signed beta | Andrew |
| `TBC-PRODUCTION-MOBILE-IDENTITY` | **RESOLVED → `CFG-PRODUCTION-MOBILE-IDENTITY`** — Andrew approved Option A on 2026-12-14. Availability and signing in the customer accounts still require verification. | `P6-T10` production build profile and `P6-T11` release verification | Andrew |
| `TBC-STAGING-SYNTHETIC-ANALYTICS` | **RESOLVED → `RULE-ANALYTICS-STAGING`** — Andrew selected allowlisted synthetic staging event delivery on 2026-12-14. | `P6-T09` PostHog staging configuration and verification | Andrew |
| `TBC-STAGING-PRODUCTION-ISOLATION-EVIDENCE` | **RESOLVED → `RULE-OPS-STAGING-ISOLATION`** — Andrew selected Option A on 2026-12-14. | `P6-T09` isolation evidence and `P6-T11` release gate | Andrew |
| `TBC-EDGE-LOG-CORRELATION-SCOPE` | **RESOLVED → `RULE-EDGE-LOG-CORRELATION`** — Andrew approved Option A on 2026-12-13. Internal Supabase operational logs may use the approved opaque booking, request, payment, actor and Stripe API request identifiers. Only the ephemeral trace ID travels on synchronous outgoing calls. | `P6-T05` log field contract, Stripe trace and cross-invocation verification | Andrew |
| `TBC-ANALYTICS-COLLECTION-SCOPE` | **RESOLVED → `RULE-ANALYTICS-DEVELOPMENT`** — Andrew approved synthetic development accounts only on 2026-12-13. | `P6-T04` capture eligibility, environment configuration and live test | Andrew |
| `TBC-ANALYTICS-FUNNEL-DIMENSIONS` | **RESOLVED → `RULE-ANALYTICS-CUSTOMER-FUNNEL`** — Andrew approved customer attribution and the three permitted dimensions on 2026-12-13. | `P6-T04` event dictionary and worked capture contract | Andrew |
| `TBC-SENTRY-MOBILE-CAPTURE-SCOPE` | **RESOLVED → `RULE-SENTRY-JS-ERROR-PRIVACY`** — Andrew approved Option A on 2026-12-12, covering JavaScript errors in both apps with native crash reporting deferred. | `P6-T03` privacy boundary, mobile SDK configuration and live verification | Andrew |
| `TBC-BOOKING-PUSH-ETA-SCOPE` | **RESOLVED → `RULE-BOOKING-NOTIF-ETA-SCOPE`** — Andrew approved Option A on 2026-12-12. | `P6-T02` launch event coverage under `RULE-NOTIF-01` | Andrew |
| `TBC-BOOKING-PUSH-ADMIN-CHANNEL` | **RESOLVED → `RULE-BOOKING-NOTIF-ADMIN-CHANNEL`** — Andrew approved Option A on 2026-12-12. | `P6-T02` admin delivery under `RULE-DISPUTE-08` and `RULE-EARN-07` | Andrew |
| `TBC-BOOKING-PUSH-WORKER-OPERATIONS` | **RESOLVED → `CFG-BOOKING-PUSH-WORKER-OPERATIONS`** — Andrew approved Option A on 2026-12-12. | `P6-T02` scheduling, deduplication, outage recovery and capacity acceptance | Andrew |
| `TBC-PUSH-PERMISSION-CONTEXT` | **RESOLVED → `RULE-PUSH-PERMISSION-CONTEXT`** — Andrew approved Option A on 2026-12-11. | `P6-T01` mobile permission flow | Andrew |
| `TBC-PUSH-SHARED-DEVICE-SIGNOUT` | **RESOLVED → `RULE-PUSH-SHARED-DEVICE-SIGNOUT`** — Andrew approved Option A on 2026-12-11. | `P6-T01` sign-out and `P6-T02` push delivery | Andrew |
| `TBC-ADMIN-RELIABILITY-BOOKING-VOLUME` | **RESOLVED → `RULE-ADMIN-RELIABILITY-BOOKING-VOLUME`** — Andrew approved Option A. | `P5-T13` decision context and read contract | Andrew |
| `TBC-ADMIN-RELIABILITY-NOTICE` | **RESOLVED → `RULE-ADMIN-RELIABILITY-NOTICE`** — Andrew approved Option A. | `P5-T13` barber notification and verification, `P6-T02` push integration | Andrew |
| `TBC-ADMIN-REVIEW-DIRECTORY` | **RESOLVED → `RULE-ADMIN-REVIEW-DIRECTORY`** — Andrew approved Option A. | `P5-T12` directory and API contract | Andrew |
| `TBC-ADMIN-REVIEW-CONFIRMATION` | **RESOLVED → `RULE-ADMIN-REVIEW-CONFIRMATION`** — Andrew approved Option A. | `P5-T12` preview and apply contracts, concurrency acceptance | Andrew |
| `TBC-ADMIN-SERVICE-CATEGORY-READS` | **RESOLVED → `RULE-ADMIN-SERVICE-CATEGORY-READS`** — Andrew approved Option A. | `P5-T11` scope, read contracts and evidence | Andrew |
| `TBC-ADMIN-FINANCIAL-LIST-BOUNDS` | **RESOLVED → `RULE-ADMIN-FINANCIAL-LIST-BOUNDS`** — Andrew approved Option A for `P5-T09`. | `P5-T09` filter contract, bounded reads and filtered totals | Andrew |
| `TBC-ADMIN-FINANCIAL-INCOMPLETE-TOTALS` | **RESOLVED → `RULE-ADMIN-FINANCIAL-INCOMPLETE-TOTALS`** — Andrew approved Option A for `P5-T09`. | `P5-T09` reconciliation contract and totals evidence | Andrew |
| `TBC-ADMIN-DISPUTE-PREVIEW-FEE` | **RESOLVED → `RULE-ADMIN-DISPUTE-PREVIEW-FEE`** — Andrew approved Option A on 2026-12-06. | `P5-T08` confirmation and result display | Andrew |
| `TBC-ADMIN-DISPUTE-CANCELLATION-DISPLAY` | **RESOLVED → `RULE-ADMIN-DISPUTE-CANCELLATION-DISPLAY`** — Andrew approved Option A on 2026-12-06. | `P5-T08` display scope and cancellation evidence | Andrew |
| `TBC-ADMIN-DISPUTE-OPERATIONAL-OUTCOME` | **RESOLVED → `RULE-ADMIN-DISPUTE-SETTLEMENT`** — Andrew approved Option A on 2026-12-06. | `P5-T07` settlement and `P5-T08` confirmation | Andrew |
| `TBC-ADMIN-STANDALONE-REFUND-SCOPE` | **RESOLVED → `RULE-ADMIN-REFUND-ELIGIBILITY`** — Andrew approved Option A on 2026-12-06. | `P5-T07` eligibility and allocation, `P5-T08` and `P5-T09` admin follow-up | Andrew |
| `TBC-ADMIN-REFUND-RECONCILIATION` | **RESOLVED → `RULE-ADMIN-REFUND-RECONCILIATION`** — Andrew approved Option A on 2026-12-06. | `P5-T07` outcome and recovery, `P5-T08` and `P5-T09` result display | Andrew |
| `TBC-ADMIN-DISPUTE-QUEUE` | **RESOLVED → `RULE-ADMIN-DISPUTE-QUEUE`, `CFG-ADMIN-DISPUTE-READS`** — Andrew approved Option A on 2026-12-06. | `P5-T06` list filters, paging, held amount and endpoint contract | Andrew |
| `TBC-ADMIN-DISPUTE-DETAIL` | **RESOLVED → `RULE-ADMIN-DISPUTE-DETAIL`** — Andrew approved Option A on 2026-12-06. | `P5-T06` detail projection and privacy tests, `P5-T08` consumes the detail | Andrew |
| `TBC-ADMIN-BOOKING-OVERRIDE-TRANSITIONS` | **RESOLVED → `RULE-ADMIN-BOOKING-OVERRIDE`** — Andrew approved both overdue completion paths with their existing deadline, publication and earning guards. | `P5-T05` allowed-transition matrix, confirmation and concurrency tests | Andrew |
| `TBC-ADMIN-BOOKING-OVERRIDE-REFUNDS` | **RESOLVED → `RULE-ADMIN-BOOKING-OVERRIDE`** — Andrew approved a completion-only override. `P5-T07` owns general admin refunds and their resulting booking state. | `P5-T05` refund boundary, backlog scope and tests | Andrew |
| `TBC-ADMIN-BOOKING-DIRECTORY` | **RESOLVED → `RULE-ADMIN-BOOKING-DIRECTORY`, `CFG-ADMIN-BOOKING-READS`** — Andrew approved Option A on 2026-12-05. | `P5-T04` | Andrew |
| `TBC-ADMIN-BOOKING-DETAIL` | **RESOLVED → `RULE-ADMIN-BOOKING-DETAIL`, `CFG-ADMIN-BOOKING-READS`** — Andrew approved Option A on 2026-12-05. | `P5-T04` | Andrew |
| `TBC-ADMIN-BARBER-DIRECTORY` | **RESOLVED → `RULE-ADMIN-BARBER-DIRECTORY`, `CFG-ADMIN-BARBER-READS`** — Andrew approved Option A on 2026-12-05. | `P5-T03` | Andrew |
| `TBC-ADMIN-BARBER-DETAIL` | **RESOLVED → `RULE-ADMIN-BARBER-DETAIL`, `CFG-ADMIN-BARBER-READS`** — Andrew approved Option A on 2026-12-05. | `P5-T03` | Andrew |
| `TBC-ADMIN-BARBER-CONNECT-REQUIREMENTS` | **RESOLVED → `RULE-ADMIN-BARBER-CONNECT-REQUIREMENTS`** — Andrew approved Option A on 2026-12-05. | `P5-T03` | Andrew |
| `TBC-ADMIN-CLIENT-DIRECTORY` | **RESOLVED → `RULE-ADMIN-CLIENT-DIRECTORY`, `CFG-ADMIN-CLIENT-READS`** — Andrew approved Option A on 2026-12-05. | `P5-T02` | Andrew |
| `TBC-ADMIN-CLIENT-DETAIL` | **RESOLVED → `RULE-ADMIN-CLIENT-DETAIL`, `CFG-ADMIN-CLIENT-READS`** — Andrew approved Option A on 2026-12-05. | `P5-T02` | Andrew |
| `TBC-ADMIN-OVERVIEW-COUNTS` | **RESOLVED → `RULE-ADMIN-OVERVIEW-01`, `CFG-ADMIN-OVERVIEW`** — Andrew approved Option A on 2026-12-05. | `P5-T01` query semantics, date validation and tests | Andrew |
| `TBC-ADMIN-OVERVIEW-DRILLDOWNS` | **RESOLVED → `RULE-ADMIN-OVERVIEW-02`, `CFG-ADMIN-OVERVIEW`** — Andrew approved Option A on 2026-12-05. | `P5-T01` attention panel navigation and acceptance evidence | Andrew |
| `TBC-REVIEW-AUTHOR-DISPLAY` | **RESOLVED → `RULE-REVIEW-09`** — Andrew approved opt-in first name and last initial plus profile photo on 2026-12-04. Earlier reviews remain anonymous until the author opts in. | Review-author publication, including existing private client avatars | Andrew |
| `TBC-APP-PRIVACY-PUBLICATION` | Confirm the legal operator, privacy contact, collection purposes, typical disclosures, overseas recipients and likely locations, retention and complaints process. Replace the development documents with Australian lawyer-reviewed Terms & Conditions, privacy policy and collection notice before distributing a signup-enabled beta. | External beta registration and public release | Andrew, with Joel and counsel |
| `TBC-CLIENT-SAVED-PAYMENT-METHODS` | Decide whether clients may opt in to save a card, set a default, and remove cards. Proposal: use Stripe-hosted payment fields and per-client Stripe Customers, retain provider references only, and charge only through the existing booking authorisation flow with explicit user confirmation. | Card settings and saved-card checkout | Andrew |
| `TBC-PROFILE-PORTFOLIO-LIMITS` | **RESOLVED → `RULE-BARBER-GALLERY-01`, `CFG-BARBER-GALLERY-MAX-PHOTOS`** — Andrew approved 12 gallery photos per barber on 2026-12-04, using the existing JPEG and signed URL limits. | Barber gallery uploads and public gallery | Andrew |
| `TBC-REVIEW-PHOTO-LIMITS` | **RESOLVED → `RULE-REVIEW-10`, `CFG-REVIEW-MAX-PHOTOS`** — Andrew approved up to three attachments per review on 2026-12-04. They share the review’s visibility and use the existing JPEG and signed URL limits. | Review photo upload and presentation | Andrew |
| `TBC-REVIEW-PROFILE-PUBLICATION` | **RESOLVED → `RULE-REVIEW-08`, `CFG-PROFILE-REVIEW-PAGE-SIZE`** — Andrew approved Option A on 2026-12-03. Show the newest visible anonymous reviews with rating and optional text, 20 per page. An author can reopen their own review from the booking. | `P4-T15` profile presentation and the read contracts needed for the profile and existing-review recovery. | Andrew |
| `TBC-REVIEW-TEXT-LENGTH` | **RESOLVED → `RULE-REVIEW-03`, `CFG-REVIEW-TEXT-MAX-CHARS`** — Andrew approved Option A. Optional review text may contain up to 500 characters after trimming. | `P4-T14` submission validation and `P4-T15` review form. | Andrew |
| `TBC-REVIEW-RATING-PRECISION` | **RESOLVED → `RULE-REVIEW-07`** — Andrew approved Option A. Round the visible-review mean to two decimals with halfway values rounded up. Use it for both display and discovery sorting. | `P4-T14` aggregate, public profile and discovery projections, and `P4-T15` review display. | Andrew |
| `TBC-ADMIN-DISPUTE-ELIGIBILITY` | **RESOLVED → `RULE-DISPUTE-07`** — Andrew approved Option A on 2026-12-03. | `P4-T12` admin creation and concurrency, with `P5-T06` visibility and `P5-T07` resolution downstream. | Andrew |
| `TBC-ADMIN-DISPUTE-NOTICE` | **RESOLVED → `RULE-DISPUTE-08`** — Andrew approved Option A on 2026-12-03. | `P4-T12` notice, `P5-T06` admin visibility, and `P6-T02` notification delivery. | Andrew |
| `TBC-AUTO-COMPLETION-WARNING-ANCHOR` | **RESOLVED → `RULE-COMPLETE-09`** — Andrew approved Option A on 2026-12-03. | `P4-T11` warning due state and recovery for both booking types. | Andrew |
| `TBC-AUTO-COMPLETION-PROMPT-PUBLICATION` | **RESOLVED → `RULE-COMPLETE-10`** — Andrew approved Option A on 2026-12-03. | `P4-T11` release eligibility, `P4-T10` saved deadline and `P6-T02` push delivery. | Andrew |
| `TBC-AUTO-COMPLETION-WORKER-OPERATIONS` | **RESOLVED → `CFG-AUTO-COMPLETION-WORKER-OPERATIONS`** — Andrew approved Option A on 2026-12-03. | `P4-T11` schedules, failure and recovery checks, and capacity evidence. | Andrew |
| `TBC-CLIENT-DISPUTE-CATEGORIES` | **RESOLVED → `RULE-DISPUTE-09`** — Andrew approved Option A on 2026-12-03. | `P4-T13` category selection and validation. | Andrew |
| `TBC-CLIENT-DISPUTE-DESCRIPTION-LENGTH` | **RESOLVED → `CFG-CLIENT-DISPUTE-DESCRIPTION-LENGTH`** — Andrew approved Option A on 2026-12-03. | `P4-T13` description validation and boundary tests. | Andrew |
| `TBC-CLIENT-DISPUTE-FORM-HANDOFF` | **RESOLVED → `RULE-COMPLETE-08`** — Andrew approved the guarded booking-specific handoff in `P4-T10` and the form and submission in `P4-T13`. | `P4-T10` and `P4-T13`. | Andrew |
| `TBC-COMPLETION-RESPONSE-BOUNDARY` | **RESOLVED → `RULE-COMPLETE-06`** — Andrew approved both client actions during the final window and closing responses at the persisted deadline on 2026-12-02. | `P4-T09`, `P4-T10`, `P4-T11`, `P4-T12`. | Andrew |
| `TBC-COMPLETION-TRANSACTION-SCOPE` | **RESOLVED → `RULE-COMPLETE-07`** — Andrew approved moving the atomic client dispute write and shared due completion operation into `P4-T09` on 2026-12-02. | `P4-T09`, `P4-T11`, `P4-T12`, `P6-T02`. | Andrew |
| `TBC-MARK-ARRIVED-POLICY` | **RESOLVED → `RULE-ETA-08`** — Andrew approved Option A on 2026-12-01. `P4-T04` delivers the arrival action and server transition from `on_the_way`, with the verified payment and dispute gates. | `P4-T04` scope and eligibility. Applies to `P4-T03` contract handoff, `P4-T05` ETA lifecycle and `P4-T07` completion handoff. | Andrew |
| `TBC-ON-THE-WAY-ETA-SCOPE` | **RESOLVED → `RULE-ETA-06`, `RULE-ETA-07`** — Andrew approved Option A on 2026-12-01. Ship the status transition using the two-hour Scheduled window, with ETA unavailable and no location collection. | `P4-T03` transition, `P4-T04` and `P4-T06` views, `P4-T05` location consent and ETA, and `P6-T02` push delivery. | Andrew |
| `TBC-ETA-ROUTING-STORAGE` | **RESOLVED → `RULE-ETA-10`** — Andrew approved Google Routes with no persisted or reusable estimate on 2026-12-01. A future stored design needs permission for its own use. | `P4-T05` first calculation and refresh, and `P4-T06` ETA display. | Andrew |
| `TBC-ETA-FRESH-ORIGIN` | **RESOLVED → `RULE-ETA-09`, `RULE-ETA-10`** — Andrew approved foreground-only, consented fresh samples. End ETA at arrival and use whole-minute display. | `P4-T05` consent and refresh, `P4-T06` display. | Andrew |
| `TBC-BARBER-BOOKING-VIEWS-POLICY` | **RESOLVED → `RULE-BARBER-BOOKING-VIEWS-01`, `RULE-BARBER-BOOKING-DETAILS-01`, `CFG-BARBER-BOOKING-PAGE-SIZE`, `CFG-BARBER-BOOKING-DETAILS-LEAD-MIN`** — Andrew selected Option A on 2026-12-01. The Scheduled window starts two hours before the appointment, and access depends on verified payment and the current booking state. | `P4-T02` booking grouping, read contract and private field access. Later consumers include `P4-T03`, `P4-T04` and `P4-T08`. | Andrew |
| `TBC-CLIENT-BOOKING-LIST-POLICY` | **RESOLVED → `RULE-CLIENT-BOOKING-VIEWS-01`, `CFG-CLIENT-BOOKING-PAGE-SIZE`** — Andrew approved Option A on 2026-12-01, with one combined list, three independently paged groups, and 20 rows per page. | `P4-T01` owner-only list and detail contract, grouping and paging; detail consumed by `P4-T06`, `P4-T10` and `P4-T15`. | Andrew |
| `TBC-RELIABILITY-RECOVERY-WORKER-OPERATIONS` | **RESOLVED → `CFG-RELIABILITY-RECOVERY-WORKER-OPERATIONS`** — Andrew approved Option A on 2026-11-30, including independent monitoring and disposable local verification. | `P3-T12` scheduling, capacity, recovery and alert verification. | Andrew |
| `TBC-RELIABILITY-ADMIN-OVERRIDE-LIFECYCLE` | **RESOLVED → `RULE-RELY-07`** — Andrew approved Option A on 2026-11-30, including override expiration and correction of cooldown eligibility. | `P3-T12` audited overrides and live recovery, and `P5-T13` operator controls. | Andrew |
| `TBC-BARBER-EARNINGS-HISTORY` | **RESOLVED → `CFG-BARBER-EARNINGS-PAGE-SIZE`** — Andrew approved Option A. Show all-time totals by current status and page the history newest first, 20 entries at a time. Reversed earnings appear in the history. | `P3-T05` totals, history bounds and earnings read contract. | Andrew |
| `TBC-PAYOUT-WORKER-OPERATIONS` | **RESOLVED → `CFG-PAYOUT-WORKER-OPERATIONS`** — Andrew approved Option A on 2026-11-30, including independent monitoring, the notice window, telemetry retention, and the local and Stripe sandbox verification target. | `P3-T11` worker dispatch, recovery, monitoring, alert acceptance and operational limits. The scheduled Monday cut-off and eligibility/retry rules continue to follow `RULE-EARN-07`. | Andrew |
| `TBC-CANCELLATION-DURING-PAYMENT-RECOVERY` | **RESOLVED → `RULE-CANCEL-08`** — Andrew approved Option A. Client request cancellation and paid booking cancellation use their existing eligibility, and accepted unpaid bookings follow the existing recovery and closure rules. | `P3-T07` cancellation eligibility and capture races, `P3-T08` and `P3-T09` confirmation, and `P3-T12` offence eligibility. | Andrew |
| `TBC-CANCELLATION-REFUND-SETTLEMENT` | **RESOLVED → `RULE-CANCEL-09`** — Andrew approved Option A. A verified server cancellation ends the job immediately. Reconcile the original refund separately, hold earning release for verified success and dispute clearance, and route confirmed failures to review. | `P3-T07` booking status, refund retry and earning-release behaviour, `P3-T08` and `P3-T09` result states, and `P5-T07` and `P5-T09` operator follow-up. | Andrew |
| `TBC-ACCEPTED-BOOKING-PAYMENT-RECOVERY` | **RESOLVED → `RULE-PAY-17`, `CFG-ACCEPTED-PAYMENT-RECOVERY-WINDOW`** — Andrew chose bounded recovery for the same booking and price, with one safe Stripe replacement when needed. | `P3-T06` capture recovery, payment reconciliation and client/barber guidance. Review `P4-T01`, `P4-T02` and `P5-T04` for the resulting visible booking states. | Andrew |
| `TBC-STRIPE-WEBHOOK-FINANCIAL-RECONCILIATION` | **RESOLVED → `RULE-PAY-16`** — Andrew approved review holds for bank disputes and unmatched refunds. Mapped QuickTrimr refund operations reconcile from Stripe. | `P3-T03`, `P3-T04`, `P3-T07`, `P3-T10`, `P3-T11`, `P5-T09`. | Andrew |
| `TBC-STRIPE-WEBHOOK-WORKER-OPERATIONS` | **RESOLVED → `CFG-STRIPE-WEBHOOK-WORKER`** — Andrew approved the durable receipt, development sweep, retry and load-test settings. | `P3-T03` deferred processing, replay and acknowledgement-load evidence. | Andrew |
| `TBC-PAYMENT-CAPTURE-NOTIFICATION-DELIVERY` | **RESOLVED → `RULE-PAY-15`** — Andrew approved Option A on 2026-11-28. Capture outcomes appear on existing booking status screens for both parties. Phase 6 reuses the durable event for push. | `P3-T02`, `P3-T06` and `P6-T02`. | Andrew |
| `TBC-REQUEST-PAYMENT-AUTHORISATION-FLOW` | **RESOLVED → `RULE-PAY-14`** — Andrew approved Option A on 2026-11-27. | `P3-T01` integration and sandbox evidence, consumed by `P3-T02`, `P3-T03`, `P3-T06` and `P3-T07`. | Andrew |
| `TBC-REQUEST-EXPIRY-WORKER-OPERATIONS` | **RESOLVED → `CFG-REQUEST-EXPIRY-WORKER-OPERATIONS`** — Andrew approved Option A on 2026-11-26. | `P2-T15` worker implementation and capacity, recovery and alert acceptance | Andrew |
| `TBC-REQUEST-EXPIRY-VERIFICATION` | **RESOLVED → `RULE-OPS-REQUEST-EXPIRY-VERIFICATION`** — Andrew approved Option A on 2026-11-26. | `P2-T15` local scheduler, independent heartbeat and overdue alert evidence | Andrew |
| `TBC-REQUEST-DECLINE-REASON` | **RESOLVED → `RULE-REQUEST-07`** — Andrew approved Option A on 2026-11-26. The optional reason is one of four codes, stored in the internal audit record. Clients see the status. | `P2-T13` decline contract and `P2-T14` consumer | Andrew |
| `TBC-AVAIL-ACCEPTANCE-BULK-CLOSURE` | **RESOLVED → `RULE-AVAIL-07`** — Andrew approved Option A on 2026-11-26. Only an Available Now acceptance closes its barber's other pending Available Now requests. Overdue requests become `expired` and the remainder become `declined`. The closures do not produce miss or response outcomes. Scheduled acceptance leaves the queue open. | `P2-T12` acceptance and dependent `P2-T14`, plus payment-release and notification consumers `P3-T06` and `P6-T02` | Andrew |
| `TBC-AVAIL-ACTIVE-JOB-STATUS` | **RESOLVED → `RULE-AVAIL-09`** — Andrew approved Option A on 2026-11-23. Hold the Available Now job slot through payment recovery and the client completion response window. Release on server-recorded client completion, automatic completion, cancellation or dispute. The rule is independent of session state, earnings and address disclosure. | `P2-T11` inbox eligibility, `P2-T12` concurrent acceptance, and `P2-T14` actions through those dependencies | Andrew |
| `TBC-BARBER-INBOX-PREACCEPTANCE` | **RESOLVED → `RULE-BARBER-INBOX-01`, `CFG-BARBER-INBOX-PAGE-SIZE`** — Andrew approved Option A on 2026-11-22. Show suburb and the request-time distance band, keep private access notes out of the inbox, use null when a saved distance band or client rating is unavailable, and paginate by earliest expiry. | `P2-T10` inbox projection and `P2-T11` cards; `P2-T12` and `P2-T13` depend on delivery | Andrew |
| `TBC-DISCOVERY-MAP-POLICY` | **RESOLVED → `RULE-DISCOVERY-07`, `CFG-DISCOVERY-MAP-REFRESH-MS`** — Andrew selected Option A on 2026-11-22: counts are loaded matches from deduplicated opaque-cursor pages, user-requested pagination only, selected-area cards, and completed-gesture refresh with a 2,000 ms minimum start interval and one coalesced trailing refresh. Search remains anchored to the selected service address and radius; existing precision and live-page rules are unchanged. Complete area totals/backend aggregation were not selected. | `P2-T07` policy resolved; implementation and native/provider verification remain required | Andrew |
| `TBC-DISCOVERY-SEARCH-POLICY` | **RESOLVED → `RULE-DISCOVERY-06`, `CFG-DISCOVERY-RADIUS-KM`, `CFG-DISCOVERY-PAGE-SIZE`** — Andrew approved Option A on 2026-11-20: radius 1–50 km inclusive/fractional, pages 1–50 default 20, restricted-last then distance/price/rating/count/ID ordering, and live rechecked pagination stable for unchanged data with refresh after live changes. Cursor privacy continues to follow RULE-DISCOVERY-05. | `P2-T04` policy decision resolved; implementation and consumer verification remain required | Andrew |
| `TBC-AVAIL-WORKER-OPERATIONS` | **RESOLVED → `CFG-AVAIL-WORKER-OPERATIONS`** — Andrew approved the proposed development cadence, batch/concurrency, health thresholds, run retention and peak-test envelope on 2026-11-20. Preserve the failed-measurement reporting requirement and immutable audit/history. | `P2-T03` worker implementation and individually checkable capacity/monitoring acceptance; consumers retain their existing product rules | Andrew |
| `TBC-AVAIL-WORKER-TEST-DEPLOYMENT` | **RESOLVED → `RULE-OPS-AVAIL-WORKER-TEST`, `CFG-AVAIL-WORKER-TEST-PROJECT`, `CFG-AVAIL-WORKER-MONITOR`, `CFG-AVAIL-WORKER-ALERT-EMAIL`** — Andrew selected hosted tests, completed customer CLI and Sentry signup, and separately approved Joel as the operational alert recipient on 2026-11-20. Verified customer ownership, empty Supabase inventory and API access; created the dedicated server monitoring project and privately stored its DSN. The customer selected US Sentry storage. Developer base plan is verified; a separate trial does not authorize paid or trial-dependent features. These prerequisites permit implementation; no hosted scheduler/capacity/recovery/alert acceptance criterion is waived or claimed complete. | `P2-T03` setup decision resolved; actual deployed tests remain in its Definition of Done | Andrew |
| `TBC-AVAIL-SESSION-BOUNDS` | **RESOLVED → `RULE-AVAIL-08`, `CFG-AVAIL-SESSION-RADIUS-KM`, `CFG-AVAIL-SESSION-MAX-HOURS`** — Andrew approved Option A on 2026-11-20: 1–50 km inclusive, fractions allowed, with `serverNow < availableUntil <= serverNow + 12 hours` on start/update. Separate from Scheduled radius and booking-request expiry. | `P2-T01` session validation and bounded tests; downstream `P2-T02` controls and session consumers | Andrew |
| `TBC-SERVICE-PRICE-BOUND-CHANGES` | **RESOLVED → `RULE-SERVICE-06`** — Andrew approved Option A on 2026-11-19: reject narrowing until active prices fit, ignore archived services and preserve booking snapshots. | `P1-T10` category updates; downstream pricing, discovery/request validation and `P5-T11` impact confirmation | Andrew |
| `TBC-SERVICE-CATEGORIES` | **RESOLVED → `RULE-SERVICE-05`** | Catalogue, barber pricing, discovery, seed data | `P0-D01` |
| `TBC-COMMISSION-PCT` | **RESOLVED → `RULE-PAY-11`** — 20% of booked service price, confirmed by Andrew on 2026-09-30. | Every payment, earning and payout row | `P0-D02` |
| `TBC-STRIPE-FEES` | **RESOLVED → `RULE-PAY-11`** — QuickTrimr absorbs payment-processing fees, including retained fees after refunds; no client card surcharge. | Commission maths, refunds, barber net | `P0-D02` |
| `TBC-CANCEL-SPLIT` | **RESOLVED → `RULE-CANCEL-07`** — 75% late Scheduled / 50% accepted Available Now; client refund rounded up, confirmed by Andrew on 2026-09-30. | Cancellation, refunds, admin resolution | `P0-D03` |
| `TBC-INCONVENIENCE-FEE` | **RESOLVED → `RULE-CANCEL-07`** — barber receives all withheld service money; zero cancellation commission; QuickTrimr absorbs retained processing fees. Earning release exception in `RULE-EARN-02`. | Cancellation, earnings, refund maths | `P0-D03` |
| `TBC-RELIABILITY-THRESHOLDS` | **RESOLVED → `RULE-RELY-06`** — Option A: 30-day window/reset, 60-minute Available Now cooldown, 1/2/3 escalation and admin-gated suspension review from 4; confirmed by Andrew on 2026-10-02. | Reliability engine, barber cancellation, admin | `P0-D04` |
| `TBC-PAYOUT-SCHEDULE` | **RESOLVED → `RULE-EARN-07`** — Option A: Monday 10:00 Australia/Sydney, strict cut-off, every positive AUD balance, global batch/per-barber processing, next-run retry or action-required hold, visible processing/estimated arrival and QuickTrimr-borne standard Connect/payout fees; confirmed by Andrew on 2026-10-02. | Payout batching and processing | `P0-D05` |
| `TBC-LOCATION-PRECISION` | **RESOLVED → `RULE-DISCOVERY-05`** | Discovery, map view, search function | `P0-D06` |
| `TBC-ETA-INTERVAL` | **RESOLVED → `RULE-DISCOVERY-05`** | ETA update function and display | `P0-D06` |
| `TBC-WORKFLOW-ENGINE` | **RESOLVED → `ADR-011`** — Option A: Supabase `pg_cron` with bounded indexed due-state sweeps, durable effects and reconciliation; confirmed by Andrew on 2026-10-03, including documentation-only comparison of unselected Trigger.dev. | Every expiry, auto-completion, prompt and payout run | `P0-D07` |
| `TBC-SCHED-LEAD-TIME` | **RESOLVED → `RULE-SCHED-04`** | Scheduled request validation and discovery | `P0-D08` |
| `TBC-REVIEW-ELIGIBILITY` | **RESOLVED → `RULE-REVIEW-06`** | Review creation and prompts | `P0-D08` |
| `TBC-GOOGLE-DEV-LIMITS` | **RESOLVED → `CFG-GOOGLE-DEV-BUDGET`, `CFG-GOOGLE-DEV-ALERT-EMAIL`, `CFG-GOOGLE-DEV-ALERT-THRESHOLDS`, `CFG-GOOGLE-DEV-QUOTAS`** — Andrew explicitly approved the concrete development policy on 2026-10-20: 50/80/100% actual and 100% forecast alerts; 10/minute Maps JavaScript project map loads, each Places API (New) method and Routes Compute Routes; 10 elements/minute Route Matrix; native SDK defaults only where no adjustable quota exists. Potential throttling and no guaranteed A$100 cap were disclosed. Unsupported/non-editable metrics must be reported, never silently substituted. Provider provisioning and saved-state evidence remain implementation requirements, deferred to `P0-T20` under `RULE-OPS-GOOGLE-DEV-DEFERRAL`. | `P0-T20` Google quotas and budget alerts; downstream Maps provisioning | Andrew during `P0-T18`; actual provider limits verified by Tony in `P0-T20` |
| `TBC-PROVIDER-APP-IDENTIFIERS` | **RESOLVED → `RULE-OPS-DEV-PLACEHOLDERS`, `CFG-DEV-MOBILE-IDENTIFIERS`, `CFG-DEV-PROVIDER-URLS`** — Andrew authorized any development placeholders on 2026-10-14. Real signing fingerprints, matching app builds, working local callbacks and accepted/rejected key usage remain implementation evidence; this does not approve release identities or claim those checks passed. | `P0-T18` restricted client keys and Connect callbacks; consumer configuration | Andrew during `P0-T18` |
| `TBC-GOOGLE-DEV-NATIVE-IOS-QUOTAS` | **RESOLVED → `CFG-GOOGLE-DEV-QUOTAS`** — Andrew explicitly accepted the observed adjustable unlimited iOS limits for map loads, paid map loads and Street View on `quicktrimr-dev` only. In the same approval Andrew accepted the observed Places and Routes defaults in that configuration. The project-scoped budget, credential restrictions and end-to-end verification remain required. | `P0-T20` native quota evidence and downstream Maps readiness | Andrew during `P0-T20` |
| `TBC-CONNECT-LOSS-LIABILITY` | **RESOLVED → `RULE-PAY-12`** — Andrew approved Option A on 2026-10-14 for sandbox implementation: Express Dashboard, hosted onboarding, separate charges/transfers, platform fees and QuickTrimr negative-balance responsibility. Live money/production legal acceptance is not authorized; P6-T11 requires customer confirmation before activation. Actual provider controls must still be demonstrated. | `P0-T18` sandbox Connect configuration; downstream development integration | Andrew during `P0-T18`; customer live confirmation during `P6-T11` |
| `TBC-STRIPE-RADAR-PLAN` | **RESOLVED → `RULE-OPS-STRIPE-SANDBOX-ACK`** — Andrew explicitly authorized clicking Acknowledge on 2026-10-15 after the actual sandbox dialog, responsibilities and Radar Pro rates were disclosed. Approval is limited to that sandbox acknowledgement; saved provider state and Connect controls still need evidence. No live activation, billing/plan acceptance or production legal terms are authorized. | `P0-T18` new Connect account provisioning and payout-control proof; downstream onboarding remains gated by its completion | Andrew during `P0-T18`; customer live confirmation remains `P6-T11` |
| `TBC-ADMIN-BARBER-STATUS-CONTRACT` | **RESOLVED → `RULE-ADMIN-BARBER-STATUS-ALIAS`** — Andrew confirmed the alias on 2026-11-05, with the same audited admin-only reliability safeguards and no manual Stripe verification override. | `P0-T08` all-inventory contracts; `P5-T13` alias implementation | Tony or Andrew |
| `TBC-ADMIN-SESSION-LIFETIME` | **RESOLVED → `CFG-ADMIN-SESSION-HOURS`** — Andrew approved Option A, eight hours from successful admin sign-in. | `P1-T02` expiry implementation and tests; Phase 5 tickets that depend on the admin guard | Andrew |
| `TBC-CLIENT-ADDRESS-POINT-SOURCE` | **RESOLVED → `RULE-ADDRESS-01`** — Andrew approved an independently licensed Australian source for lookup and saved coordinates, keeping Google for maps and routes. | `P1-T05` address save and autocomplete; downstream discovery and booking coordinate source | Andrew |
| `TBC-CLIENT-ADDRESS-REGION` | **RESOLVED → `RULE-ADDRESS-02`** — Andrew approved accepting any resolvable Australian address, with booking eligibility based on barber coverage and availability. | `P1-T05` supported-region validation and fixtures | Andrew |
| `TBC-BARBER-SERVICE-AREA-POINT-SOURCE` | **RESOLVED → `RULE-BARBER-SERVICE-AREA-01`** — Andrew approved server-resolved G-NAF lookup or confirmed foreground GPS, with public area from the versioned ABS SAL. | `P1-T06` location entry, persisted centre and SAL resolution for Scheduled discovery | Andrew |
| `TBC-BARBER-SERVICE-RADIUS` | **RESOLVED → `CFG-BARBER-SERVICE-RADIUS-KM`** — Andrew approved 1–50 km inclusive, with fractional values allowed. | `P1-T06` radius validation and `P2-T04` Scheduled coverage | Andrew |
| `TBC-BARBER-PHOTO-LIMITS` | **RESOLVED → `RULE-BARBER-PHOTO-01`, `CFG-BARBER-PHOTO-LIMITS`** — Andrew approved JPEG, up to 5 MiB and 2,048 px on the longest edge, with 10-minute signed URLs. | `P1-T06` photo upload and signed display; later client-facing profile photos in `P1-T12` | Andrew |
| `TBC-CONNECT-VERIFICATION-STATUS-MAPPING` | **RESOLVED → `RULE-CONNECT-STATUS-01`** — Andrew approved Option A on 2026-11-18, including mapping precedence, both eligibility gates, current-state event processing and preserving stored state on provider outages. | `P1-T09` status persistence, `P1-T08` status UI, and downstream discovery and payout eligibility | Andrew |

---

## 15. Testing and QA Expectations

Rules that must have automated coverage — these are the ones that cost money or leak data when they break:

- A client cannot hold two active pending Available Now requests (`RULE-AVAIL-04`).
- An Available Now request expires at `CFG-AVAIL-EXPIRY-MIN`; a Scheduled one at `CFG-SCHED-EXPIRY-HOURS`. Test the boundary, not the middle.
- A barber cannot accept an expired, declined, or cancelled request.
- A barber cannot hold two accepted Available Now jobs — **under real parallel calls**, not sequential ones.
- Capture is idempotent: a duplicate call charges once (`RULE-PAY-04`).
- A failed capture leaves a recoverable state (`RULE-PAY-05`).
- Webhook signature rejection, and duplicate delivery producing one effect (`RULE-PAY-07`).
- Client and barber cancellation maths, at and either side of `CFG-LATE-CANCEL-WINDOW-HOURS`.
- Completion in all three cases, including both auto-completion paths (`RULE-COMPLETE-02/03/04`).
- An open dispute holds the earning at `pending` (`RULE-EARN-03`).
- Reliability escalation and reset (`RULE-RELY-02`).
- Admin-only actions denied for client and barber roles, **called directly at the API**.
- RLS cross-user denial on every table, read and write, every verb, at the API.

Manual QA covers: client onboarding, barber onboarding, Stripe Connect, Available Now end to end, Scheduled end to end, cancellation, payment, completion, dispute, admin dispute and refund, ETA, and reviews.

---

## 16. Scope

### In scope for MVP

Client and barber mobile journeys, Available Now and Scheduled bookings, Stripe authorise/capture/refund, Stripe Connect onboarding and batched payouts, PostGIS discovery, controlled ETA, completion and auto-completion, disputes, reviews, reliability, push notifications, the admin dashboard, and the Wix marketing site.

### Out of scope unless separately approved

Full live tracking, in-app chat, SMS, promo codes, loyalty or referral schemes, barber subscriptions, advanced fraud detection, tax or accounting exports, support ticketing, multi-city operations tooling, AI matching, dynamic pricing, legal policy drafting, insurance and compliance workflow, a dedicated backend replacing Edge Functions, AWS migration, Firebase, a GraphQL layer, and Detox mobile E2E.

The following service categories and pricing variants are also deferred until after launch:

- kids haircuts — this requires an explicit guardian and minor-booking policy first;
- buzz or crew cuts;
- specialist scissor or long-hair cuts;
- head shaves and face shaves;
- line-up-only services;
- student, senior, or other concession pricing;
- colouring, waxing, and grooming add-ons; and
- wedding, event, after-hours, hospital, NDIS, or distance-priced services.

Student, senior, Sunday, after-hours, and distance pricing describe customer eligibility or booking
conditions, not separate launch service categories.

A ticket drifting into this list stops and is raised, not implemented.

---

## 17. Final Principle

QuickTrimr should feel simple to a client standing in their kitchen and to a barber between jobs. Behind that, it is a payments system with a stranger's home address in it.

Optimise for trust, payment correctness, access control, unambiguous booking state, admin visibility, and auditability. Then for clean code, shared components, and parallel delivery.

Do not solve future problems early. Do not create debt that blocks the next thousand bookings.
