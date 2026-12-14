# QuickTrimr Product Backlog

> **Companion file:** `QUICKTRIMR_KNOWLEDGE_BASE.md` — the product and engineering source of truth. Read it first.
>
> This file is the **source of truth for tickets**. Jira is a projection of it (§4).
>
> **To implement a ticket:** paste `QUICKTRIMR_TICKET_PROMPT.md` into a fresh agent session and name the ticket id. Do not paste the ticket body — the agent reads it from here, so there is one copy and it cannot drift.
>
> Never store Jira API tokens, Supabase service-role keys, Stripe secrets, webhook secrets, Google API keys, Expo credentials, Sentry tokens, or PostHog keys in this file or anywhere in source control.

---

## Contents

1. [Project summary](#1-project-summary)
2. [Ownership](#2-ownership)
3. [Ticket format](#3-ticket-format)
4. [Jira sync rules](#4-jira-sync-rules)
5. [Definition of ready / done](#5-definition-of-ready--done)
6. [Phase map](#6-phase-map)
7. [Backlog — Phase 0 → Phase 7](#7-backlog)
8. [Traceability: knowledge base → tickets](#8-traceability-knowledge-base--tickets)
9. [Reverse dependency index](#9-reverse-dependency-index)

---

## 1. Project Summary

**Product:** QuickTrimr — a two-sided barber marketplace, mobile-first.
**Team:** Tetrias Tech — Tony and Andrew, one monorepo.
**Quality bar:** Production-quality, with secure backend-controlled marketplace logic.

Clients request a barber to come to them, either immediately (**Available Now**) or at a future time (**Scheduled**). The barber accepts or declines. Payment is authorised at request and captured on acceptance, the barber's earning holds until completion, and money reaches their bank on a batched payout run.

Deliverables: one Expo mobile app carrying both journeys, a web-only Next.js admin dashboard, Supabase (Postgres/Auth/RLS/Storage/PostGIS/Edge Functions), Stripe Payments and Connect, Google Maps/Places/Routes, Expo push notifications, and a Wix marketing site last.

Stack, architecture, and product rules are **not** repeated here. They live in the knowledge base and tickets cite them by stable ID.

---

## 2. Ownership

Ownership is **vertical** (`ADR-012`). Each ticket has exactly one named owner who delivers it end to end — migration, RLS, function, UI, tests.

**Tony — money and trust.** Stripe payments, webhooks, capture, refunds, earnings, payout batches, cancellations, disputes, reliability, the workflow engine, schema and RLS foundations, admin dashboard, roles and access control, audit logging, CI and environments.

**Andrew — the marketplace.** Auth, profiles, addresses, client and barber onboarding, service catalogue and pricing, Available Now sessions, discovery and search, booking requests, request inbox, accept/decline surfaces, booking and job views, ETA, completion flows, reviews, notifications, analytics, mobile shell and shared UI, Wix.

There is no "Shared" owner. The previous backlog's `Owner stream: Shared` produced tickets nobody owned; foundation tickets have one owner too, they are just sequenced first.

**Phase handovers:** Andrew owns every ticket and Jira epic in Phases 1–6 (`RULE-DEV-PHASE1-OWNERSHIP`, `RULE-DEV-PHASE2-OWNERSHIP`, `RULE-DEV-PHASE3-OWNERSHIP`, `RULE-DEV-PHASE4-OWNERSHIP`, `RULE-DEV-PHASE5-OWNERSHIP`, `RULE-DEV-PHASE6-OWNERSHIP`).

---

## 3. Ticket Format

Every ticket has a YAML header (which maps to Jira fields) followed by a description an agent can act on cold.

### 3.1 Header fields

| Field | Meaning |
|---|---|
| `id` | Permanent. Never renumber, never reuse. |
| `title` | Becomes the Jira summary. |
| `issueType` | `Story` (user-visible feature), `Task` (technical), `Spike` (investigation), `Decision` (resolves a TBC). |
| `owner` | `Tony` or `Andrew`. Exactly one. |
| `phase` | 0–7. |
| `priority` | `Highest`, `High`, `Medium`, `Low`. |
| `jiraKey` | `null` until created in Jira, then written back (§4). |
| `dependsOn` | **Ordering.** Tickets that must close before this starts. Source of truth for sequencing. |
| `affects` | **Change impact, one-way.** "If this ticket's contract or stored shape changes, revisit these." Not derivable from `dependsOn`. Never write the reverse edge — §9 is generated. |
| `knowledgeBase` | Stable IDs from the knowledge base this ticket implements. Drives §8. |
| `blockedByTbc` | Unresolved `TBC-*` IDs. **A ticket with a non-empty `blockedByTbc` cannot start.** |
| `labels` | Jira labels. |

**`dependsOn` vs `affects`** — the distinction matters. `dependsOn` is "I cannot start until this is done." `affects` is "if I change, these break." A ticket can affect something it does not depend on. Only `dependsOn` sequences work.

**Why there is no `canRunInParallelWith`.** The previous backlog carried it on every ticket. It is fully derivable from `dependsOn`, it needed a matching edit on both sides of every edge, and it decayed into entries like "Any Phase 0 ticket" and "P6 polish tickets". Parallelism is computed from the dependency graph, not hand-maintained — see §9.

**Why there are no epics.** The previous backlog had 32 epics and three-part ids (`P2-E04-T01`). The epic layer carried no information the phase and labels did not, and the third id segment made every dependency list harder to read. There is now one Jira epic per phase (§4).

### 3.2 Body sections

| Section | Purpose |
|---|---|
| **Context** | Why this exists, what it unlocks, and the non-obvious decisions behind it. An agent reads this to understand intent, not just mechanics. |
| **Scope** | Exactly what to build: migration, RLS, functions, validation, UI. Concrete enough to act on. |
| **Contract example** | Worked request, success response, and error responses. Non-negotiable for anything with an API. |
| **Acceptance criteria** | Individually checkable. Each one is a thing someone can verify, not an aspiration. |
| **Tests** | What must have automated coverage. |
| **Out of scope** | What not to build, with the ticket that owns it instead. This is what stops scope creep. |
| **Sync notes** | What `affects` means for this ticket specifically. |

### 3.3 Ticket sizing

A ticket is one vertical slice a single person delivers in roughly 1–4 days. If it is bigger, split it.

The old backlog's `P2-E04-T01` — "validate, enforce one active job, capture payment, update status, resolve conflicting requests, disable the session, notify" — is now four tickets (`P2-T12`, `P3-T02`, `P3-T06`, `P6-T02`). It also created a silent Phase 2 → Phase 3 dependency, which is exactly what §6 exists to prevent.

---

## 4. Jira Sync Rules

**This file is the source of truth. Jira is a projection.**

1. Tickets are created in Jira **one phase at a time**, when the phase is about to start.
2. On creation, the agent writes the returned key back into this file as `jiraKey: TRIMR-123`, in the same run.
3. **`jiraKey` is the idempotency guard.** Before creating any issue, the agent checks it. A ticket with a non-null `jiraKey` is skipped — this is what stops Phase 0 being duplicated when you return for Phase 1.
4. If a Jira issue and this file disagree, **this file wins.** Correct Jira, never the reverse — with one exception: if someone deliberately changed a ticket's owner or scope *in Jira* as a real decision, bring that decision back into this file, then push. The rule exists to stop silent drift, not to overrule a person.
5. Changing a ticket after its Jira issue exists means updating both, in the same change:

   ```bash
   node scripts/jira/create-tickets.mjs --update --phase 0 --dry-run   # diff first
   node scripts/jira/create-tickets.mjs --update --phase 0
   ```

   `--update` re-pushes only tickets whose backlog entry actually changed, tracked by a content fingerprint stored on each Jira issue, so a no-op run writes nothing and Jira's history stays a record of real changes. It also backfills links that could not be made at creation time — a Phase 0 ticket's `affects` edge into Phase 1 is skipped when Phase 1 does not exist yet, and creating Phase 1 later does not go back for it.

**Both scripts refuse to run against any project key except `TRIMR`.** The stable key is pinned in `create-tickets.mjs`, checked against `JIRA_PROJECT_KEY` and again against what Jira returns. The Jira project display name is QuickTrimr. myClean (key `MC`) is a different project on the same Atlassian site and both repos export identical variable names, so a stale `source` in your shell would otherwise file QuickTrimr tickets onto the myClean board.

### 4.1 Field mapping

| Backlog | Jira |
|---|---|
| `title` | Summary |
| Body sections | Description (markdown) |
| **Acceptance criteria** | Acceptance Criteria field, or the description if the field is absent |
| `issueType` | Issue Type — `Decision` and `Spike` map down to `Task` |
| `owner` | Assignee |
| `priority` | Priority |
| `labels` + `phase` | Labels (`phase-N` added automatically) |
| `dependsOn` | "is blocked by" links |
| `affects` | "relates to" links |
| `knowledgeBase`, `blockedByTbc` | Appended to the description as a **References** block |

Epics: one Jira epic per phase, named `QuickTrimr Phase N — <phase title>`.

**`Decision` and `Spike` do not survive the projection.** The Jira project has neither issue type, so both land as `Task` carrying a `decision` label. The distinction is not lost — it lives in this file, which is authoritative. Do not "fix" this by adding issue types to Jira, and never classify a ticket from Jira's issue type.

---

## 5. Definition of Ready / Done

### Ready (from `KB §6.4`)

A ticket may not start until: it has one named owner; every `dependsOn` is closed; every `blockedByTbc` is resolved; every `knowledgeBase` ID exists as a real rule and not a reserved one; contract examples exist; and every acceptance criterion is individually checkable.

If a ticket cannot meet this, fix the ticket. Do not start it.

### Done

Beyond the ticket's own acceptance criteria:

- Lint and typecheck pass.
- Tests listed in the ticket exist and pass.
- **The feature works end to end in the running app**, not just in isolation. Vertical ownership means there is no later integration ticket to defer this into.
- Any new table has RLS enabled and a cross-user denial test.
- Any sensitive action writes an audit log.
- Any booking status change writes `booking_status_history`.
- Any money movement uses integer cents and a server-derived amount.
- Any schema change is a migration; no dashboard edits.
- User-facing screens have loading, error, and empty states.
- Shared types, schemas, and components are reused, not duplicated across mobile/admin/functions.
- No secrets committed.
- Nothing in **Out of scope** was built.
- If a knowledge base rule changed, §8 was checked and affected tickets were raised.

---

## 6. Phase Map

| Phase | Title | Gate — do not start the next phase until |
|---|---|---|
| 0 | Foundations & Decisions | Every `TBC-*` blocking Phase 1–3 is resolved; monorepo, CI, Supabase, Stripe and Google projects exist. Google billing/provider verification is explicitly deferred to P0-T20 under `RULE-OPS-GOOGLE-DEV-DEFERRAL`; only unrelated tickets whose own readiness gates pass may proceed before it closes. |
| 1 | Auth, Profiles, Onboarding & Services | A barber can be created, Connect-verified, priced and discoverable; a client can save an address. |
| 2 | Available Now, Discovery & Booking Requests | A client can find a barber and send a request, and exactly one acceptance can win it. No money yet. |
| 3 | Payments, Earnings, Cancellations & Payouts | An accepted request captures money, creates an earning, can be refunded, and can be batched for payout. |
| 4 | Booking Lifecycle, ETA, Completion, Disputes & Reviews | A confirmed booking can run to completion, auto-completion, or dispute. |
| 5 | Admin Dashboard | Admin can see everything and resolve disputes, refunds, payouts and reliability. |
| 6 | Notifications, Analytics, QA & Release | Both sides are told what happened, the critical paths have tests, and the thing is releasable. |
| 7 | Wix Marketing Website | — |

**Phases are gates, not walls.** A ticket may depend on a later-phase ticket only if the dependency is explicit in `dependsOn` — and `generate-indexes.mjs --check` rejects that, deliberately.

The previous backlog broke this in two places, both around payment. `P2-E04-T01` (accept) captured payment, and `P2-E04-T04` (expiry) cancelled authorisations — both reaching into Phase 3 from Phase 2. Here, `P2-T12` and `P2-T15` deliberately stop short of Stripe, and `P3-T06` wires payment into all three lifecycle points at once, so the phase order actually holds.

---

## 7. Backlog

<!-- TICKETS-START -->

## Phase 0 — Foundations & Decisions

**Goal:** everything that is true regardless of unanswered product questions, plus the decisions themselves.

**What is deliberately *not* here.** No booking logic, no pricing logic, no cancellation maths, no reliability engine. Every one of those requires answers we do not have — commission, refund split, inconvenience fee funding, reliability thresholds, payout cadence and launch categories are all unresolved (`KB §14`).

The schema *is* here (`P0-T10`), because QuickTrimr's enums and table shapes are decided (`KB §10`, `KB §11`) and both engineers are blocked without them. What is not here is seeding it with categories nobody has chosen — that is why `P0-T12` waits on `P0-D01`.

The bar for a Phase 0 ticket: **doable today without inventing an answer to a TBC, and it unblocks both engineers.**

---

### Decision tickets

These resolve the `TBC-*` register. Each one's deliverable is **an edit to the knowledge base**, not code. They are `Highest` priority because roughly half the backlog is blocked behind them.

---

#### P0-D01 — Decide launch service categories and price bounds

```yaml
id: P0-D01
title: "Decide launch service categories and price bounds"
issueType: Decision
owner: Andrew
phase: 0
priority: Highest
jiraKey: TRIMR-2
dependsOn: []
affects: [P0-T12, P1-T10, P1-T11, P1-T12, P2-T04, P2-T08, P5-T11]
knowledgeBase: [RULE-SERVICE-01, RULE-SERVICE-02, RULE-SERVICE-03, RULE-SERVICE-05]
blockedByTbc: []
labels: [quicktrimr, phase-0, decision, product]
```

**Context**

`TBC-SERVICE-CATEGORIES` blocks the catalogue, barber pricing, discovery filtering, and seed data — the spine of Phase 1 and 2. Nothing downstream can be specified until it exists.

This is a product decision, not a schema decision. Categories are admin-configurable data (`RULE-SERVICE-01`), so this ticket decides **what we launch with**, not what is possible forever. Being wrong is cheap and editable; being undecided blocks everything.

The knowledge base lists *examples* — Haircut, Skin fade, Beard trim, Haircut + beard, Kids haircut. Examples are not a decision, and an agent that treats them as one has invented the catalogue.

**Scope**

Decide, and record in `KB §9` as `RULE-SERVICE-05`:

- Which categories launch, with stable slugs (`skin_fade`, not "Skin Fade").
- Valid price bounds per category — a minimum and a maximum a barber may set. Without bounds, a typo of `$4500` for `$45.00` becomes an authorisation on a real card.
- Whether any category is barber-mandatory or platform-default.
- Display order.

Recommend the smallest set with real supply. A category with no barbers is a dead end for a client, and a client who searches once and finds nothing does not search twice.

**Acceptance criteria**

- [ ] Launch categories listed in `KB §9` as `RULE-SERVICE-05`, with stable slugs.
- [ ] Every category has a minimum and maximum allowed barber price, in integer cents.
- [ ] Display order is defined.
- [ ] `TBC-SERVICE-CATEGORIES` in `KB §14` rewritten as `RESOLVED → RULE-SERVICE-05`. Not deleted.
- [ ] `RULE-SERVICE-05` removed from `KB §9`'s *Pending rules* table and written into the section above it.
- [ ] Categories deferred to post-launch are listed under `KB §16` out of scope, so the decision is not re-litigated in three weeks.

**Out of scope** — building the catalogue tables or admin CRUD (`P1-T10`); barber pricing UI (`P1-T11`); seeding the data (`P0-T12`).

**Sync notes** — `affects` lists every ticket that hardcodes an assumption about categories or price bounds. If the launch set changes after Phase 1 starts, all seven need review.

---

#### P0-D02 — Decide platform commission and Stripe fee absorption

```yaml
id: P0-D02
title: "Decide platform commission and Stripe fee absorption"
issueType: Decision
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-3
dependsOn: []
affects: [P0-D03, P2-T08, P3-T01, P3-T02, P3-T04, P3-T07, P3-T10, P5-T07, P5-T09]
knowledgeBase: [ADR-009, RULE-PAY-01, RULE-PAY-08, RULE-PAY-11, RULE-EARN-01, CFG-COMMISSION-PCT]
blockedByTbc: []
labels: [quicktrimr, phase-0, decision, product, stripe]
```

**Context**

**This is the highest-stakes decision in the backlog.** The commission percentage is snapshotted onto every booking (`ADR-009`) and every earning derives from it. Changing it later does not change history — it changes only new bookings, which is correct, but it means the number chosen now is baked into every financial record QuickTrimr ever produces. Getting it wrong is not a config edit; it is a conversation with every barber on the platform.

**Decision confirmed by Andrew on 2026-09-30: Option A**, now recorded in `RULE-PAY-11`. Commission is 20% of booked service price only. QuickTrimr absorbs Stripe payment-processing fees, including fees retained after refunds, without a client card surcharge or deduction from barber net. Service refunds reverse commission proportionally; QuickTrimr's commission is rounded down and the barber receives the remaining cents. Internal dispute resolution barber-paid retains the normal split.

`TBC-COMMISSION-PCT` and `TBC-STRIPE-FEES` are resolved in place. The KB contains the authoritative integer-cent examples, including QuickTrimr's negative position after a full refund. The illustrative processing fee is not a fixed Stripe rate. Cancellation/inconvenience allocation remains `P0-D03`.

**Scope**

Decide, and record in `KB §9` as `RULE-PAY-11`, with `CFG-COMMISSION-PCT` given a value in `KB §13`:

- The commission percentage.
- Whether commission is charged on the service price only, or on the total the client pays.
- **Who absorbs the Stripe processing fee** — QuickTrimr out of commission, the barber out of net, or the client as a surcharge.
- What happens to the Stripe processing fee on a **full refund** and on a **partial service refund**, without choosing `P0-D03`'s cancellation split.
- Whether commission is refunded proportionally when a booking is refunded.
- The rounding rule, in integer cents, when a percentage does not divide evenly. Name the direction explicitly — "round down to the barber" or "round down to QuickTrimr" — because unspecified rounding is where a ledger drifts by a cent per booking.

Work each of these as a **numbered example**: a $45 haircut, full refund; a $45 haircut, partial refund; a $45 haircut, disputed and resolved barber-paid. If the three examples do not reconcile against what Stripe actually captured, the decision is not finished.

**Acceptance criteria**

- [ ] `RULE-PAY-11` written in `KB §9` covering commission basis, Stripe fee absorption, refund treatment and rounding.
- [ ] `CFG-COMMISSION-PCT` has a concrete value in `KB §13`.
- [ ] A worked example table for at least: full capture, full refund, partial refund, and dispute resolved barber-paid.
- [ ] The rounding rule names a direction, not "round sensibly".
- [ ] `TBC-COMMISSION-PCT` and `TBC-STRIPE-FEES` in `KB §14` rewritten as `RESOLVED → RULE-PAY-11`. Not deleted.
- [ ] `RULE-PAY-11` removed from `KB §9`'s *Pending rules* table.

**Out of scope** — implementing the calculation (`P3-T01`, `P3-T04`); the cancellation split, which is `P0-D03`.

**Tests** — documentation checks for the concrete config, resolved TBC pointers and removal from Pending rules; pure integer-cent checks against every KB worked example, including full capture, full/partial refund, barber-paid and uneven cents. Check cumulative-refund rounding, reconciliation including retained processing fees, and preservation of the original snapshots. These are specification checks, not production money logic or proof of a Stripe integration.

**Sync notes** — every ticket in `affects` either calculates or displays a derived number or makes the remaining cancellation decision. `§8 Traceability` additionally identified `P5-T07`, now included alongside `P0-D03`. All nine were reviewed for this decision; see `docs/decisions/P0-D02.md`. Any later change requires the same review; existing bookings keep their request-time snapshots. Generated indexes are left for CI on main.

---

#### P0-D03 — Decide cancellation refund split and inconvenience fee funding

```yaml
id: P0-D03
title: "Decide cancellation refund split and inconvenience fee funding"
issueType: Decision
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-4
dependsOn: [P0-D02]
affects: [P2-T08, P2-T09, P3-T04, P3-T05, P3-T07, P3-T08, P3-T09, P3-T10, P5-T07, P5-T08, P5-T09, P6-T06, P6-T07]
knowledgeBase: [ADR-009, RULE-CANCEL-01, RULE-CANCEL-02, RULE-CANCEL-03, RULE-CANCEL-04, RULE-CANCEL-05, RULE-CANCEL-07, RULE-EARN-02, RULE-EARN-03, RULE-PAY-11, CFG-CANCEL-REFUND-PCT, CFG-INCONVENIENCE-FEE, CFG-LATE-CANCEL-WINDOW-HOURS]
blockedByTbc: []
labels: [quicktrimr, phase-0, decision, product, stripe]
```

**Context**

**Decision confirmed by Andrew on 2026-09-30: Option A**, recorded in `RULE-CANCEL-07`. A late Scheduled client cancellation refunds 75%; an accepted Available Now client cancellation refunds 50%. The barber receives all withheld service cents, not an additional service earning or a platform top-up. Refunds round up; QuickTrimr reverses all cancellation commission and absorbs retained processing fees.

The approved earning exception in `RULE-EARN-02` makes the adjusted inconvenience earning available only after cancellation and successful refund processing, with no open dispute. The booking remains cancelled; bank payment follows the normal payout schedule. Pre-acceptance cancellation, outside-window Scheduled cancellation and barber-cancellation refunds remain as already specified. Normal service/dispute-refund commission treatment from `P0-D02` is unchanged.

**Scope**

Decide, and record in `KB §9` as `RULE-CANCEL-07`, with values for `CFG-CANCEL-REFUND-PCT` and `CFG-INCONVENIENCE-FEE` in `KB §13`:

- The client's refund percentage on a late cancellation.
- Whether the split differs between an Available Now booking (barber may already be travelling) and a Scheduled one inside `CFG-LATE-CANCEL-WINDOW-HOURS`. Recommend that it does — a barber halfway across town has incurred a real cost that a barber with a booking tomorrow has not.
- The inconvenience fee: fixed amount, percentage, or capped percentage.
- **Which side funds it** — the client's withheld amount, or QuickTrimr.
- Whether QuickTrimr keeps commission on the cancellation/inconvenience allocation. Confirmed: zero, with full reversal of original commission, separate from `RULE-PAY-11`'s normal service-refund formula. Do not double-count a barber service entitlement and an inconvenience payment from the same retained cents.
- Show what a barber cancellation costs QuickTrimr: the client is refunded in full (`RULE-CANCEL-04`), and **QuickTrimr absorbs the retained payment-processing fee**, already decided by `RULE-PAY-11`.
- Record the approved earning-release exception and its refund-success/dispute gates in `RULE-EARN-02`, without marking a cancelled booking completed or deciding payout cadence.

**Acceptance criteria**

- [ ] `RULE-CANCEL-07` written in `KB §9` covering refund percentage, inconvenience fee, funding source, and commission treatment.
- [ ] `CFG-CANCEL-REFUND-PCT` and `CFG-INCONVENIENCE-FEE` have concrete values in `KB §13`.
- [ ] Available Now and Scheduled are each addressed, whether or not they differ.
- [ ] A worked example for each of: client cancels before acceptance, client cancels late, barber cancels late — showing client refund, barber receipt, QuickTrimr position, and Stripe fee, all in integer cents, all summing to what was captured.
- [ ] `TBC-CANCEL-SPLIT` and `TBC-INCONVENIENCE-FEE` in `KB §14` rewritten as `RESOLVED → RULE-CANCEL-07`. Not deleted.
- [ ] `RULE-CANCEL-07` removed from `KB §9`'s *Pending rules* table.
- [ ] Refund rounding direction and the exact Scheduled-window boundary are explicit; terms are snapshotted rather than changed retrospectively by config.
- [ ] `RULE-EARN-02` and affected earnings/payout tickets reflect the approved exception; pending/failed refunds and open disputes cannot release the inconvenience earning.

**Tests** — specification checks against the KB's captured/uncaptured, early/late Scheduled, accepted Available Now and barber-cancellation examples, including uneven cents; exact 12-hour boundary; full commission reversal versus unchanged service-refund policy; config/pointer checks; cancellation contract fixture parity; refund-success/dispute release conditions in the rule and downstream tickets. These are documentation regressions, not production Stripe or earning-release tests.

**Out of scope** — implementing cancellation (`P3-T07`); reliability consequences of a barber cancellation, which is `P0-D04`; admin refunds (`P5-T07`).

**Sync notes** — `P3-T07` implements this, `P3-T08`/`P3-T09` display it, and `P5-T07`/`P5-T08` handle admin outcomes without confusing cancellation with service refunds. `P2-T08` snapshots the terms, `P2-T09` discloses them before booking, and `P3-T04`/`P3-T10` must permit the approved cancellation-earning path. The cancellation contract fixture and downstream display/QA tickets are synchronized. See `docs/decisions/P0-D03.md` for the full traceability review. Generated indexes remain for CI on main. Legal review of rates/disclosure remains required before launch, not claimed by this decision.

---

#### P0-D04 — Decide barber reliability thresholds and consequences

```yaml
id: P0-D04
title: "Decide barber reliability thresholds and consequences"
issueType: Decision
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-5
dependsOn: []
affects: [P2-T01, P2-T02, P2-T03, P2-T04, P2-T08, P2-T12, P2-T14, P3-T07, P3-T09, P3-T12, P5-T03, P5-T13]
knowledgeBase: [RULE-CANCEL-04, RULE-AVAIL-03, RULE-RELY-01, RULE-RELY-02, RULE-RELY-03, RULE-RELY-04, RULE-RELY-05, RULE-RELY-06, ENUM-RELIABILITY-LEVEL, CFG-RELIABILITY-WINDOW-DAYS, CFG-RELIABILITY-RESET-DAYS, CFG-RELIABILITY-COOLDOWN-MIN, CFG-RELIABILITY-THRESHOLDS, CFG-RELIABILITY-SEARCH-PENALTY, CFG-MISSED-REQUEST-THRESHOLD]
blockedByTbc: []
labels: [quicktrimr, phase-0, decision, product]
```

**Context**

Andrew confirmed **Option A on 2026-10-02**, recorded in `RULE-RELY-06`; Tony remains the owner. This resolves `TBC-RELIABILITY-THRESHOLDS`: a 30-day rolling window/reset, 60-minute Available Now cooldown, warning/limited/restricted at 1/2/3 current offences and eligibility for **human** suspension review from 4. Missed requests do not count as reliability offences.

This is a livelihood decision, not a config value. A barber who is suspended stops earning. Set the window too tight and one bad week ends someone's income; too loose and a client is stood up by the same barber twice with no consequence.

`RULE-RELY-02` already commits QuickTrimr to recoverability, so the decision is bounded: this is about numbers and thresholds, not about whether to forgive.

**Scope**

Record the approved policy in `RULE-RELY-06` and the `CFG-RELIABILITY-*` rows. Include the exact rolling-window/cooldown boundaries, per-booking offence deduplication, exclusions, step-down recovery, review threshold distinct from suspension, human reinstatement, emergency/error corrections and truthful barber-facing standing/recovery information.

Restricted means **demoted after non-restricted barbers**, not excluded. An active cooldown blocks Available Now only; suspension blocks new bookings of both types. Synchronize server-side session, discovery, request and acceptance guards, not just the cancellation screen. Do not automatically cancel existing bookings or confiscate earnings.

**Acceptance criteria**

- [ ] `RULE-RELY-06` written in `KB §9` defining offences, window, per-level thresholds, per-level consequences, and recovery.
- [ ] `CFG-RELIABILITY-WINDOW-DAYS`, `CFG-RELIABILITY-RESET-DAYS` and `CFG-RELIABILITY-COOLDOWN-MIN` have concrete values in `KB §13`.
- [ ] Every level in `ENUM-RELIABILITY-LEVEL` has both an entry threshold and a defined effect.
- [ ] Whether a missed Available Now request counts as an offence is stated explicitly, either way.
- [ ] Suspension is defined as automatic or admin-gated.
- [ ] A worked example: a barber cancels late three times across the window, showing the level after each and the date they return to `good_standing`.
- [ ] `TBC-RELIABILITY-THRESHOLDS` in `KB §14` rewritten as `RESOLVED → RULE-RELY-06`. Not deleted.
- [ ] `RULE-RELY-06` removed from `KB §9`'s *Pending rules* table.
- [ ] Cooldown and window boundaries, demotion versus exclusion, human reinstatement and the existing-booking/earnings safeguards are explicit in the KB and affected tickets.

**Tests** — specification regression checks for approved config and all enum levels; every UTC worked-example row; exact 30-day and 60-minute boundaries; second-and-later offence cooldown restart; fourth offence never automatically suspended; suspended state survives aging; missed/declined/client/early cancellations excluded; append-only correction and no-confiscation requirements; downstream guard/ordering consistency. These test the decision document and test-only arithmetic, not a production reliability engine, RLS, concurrency or scheduler.

**Out of scope** — building the reliability engine (`P3-T12`); admin reliability management (`P5-T13`); the Available Now missed-request auto-disable, which is already decided (`RULE-AVAIL-03`).

**Sync notes** — `P3-T07` produces qualifying cancellation events through `P3-T12`; `P3-T09` displays the result. `P2-T03` never produces offences for misses. Phase 2 entry points consume a shared read-side eligibility policy; `P3-T12` integrates live event calculation without a later-phase dependency in Phase 2. `P5-T03`/`P5-T13` distinguish automatic standing, review and human suspension. See `docs/decisions/P0-D04.md` for the full traceability review. Generated indexes are left for CI on main.

---

#### P0-D05 — Decide payout schedule and batch cadence

```yaml
id: P0-D05
title: "Decide payout schedule and batch cadence"
issueType: Decision
owner: Tony
phase: 0
priority: High
jiraKey: TRIMR-6
dependsOn: [P0-D02]
affects: [P0-T18, P1-T07, P3-T03, P3-T05, P3-T10, P3-T11, P5-T10, P6-T02]
knowledgeBase: [RULE-EARN-04, RULE-EARN-05, RULE-EARN-06, RULE-EARN-07, CFG-PAYOUT-SCHEDULE, CFG-PAYOUT-MIN-CENTS]
blockedByTbc: []
labels: [quicktrimr, phase-0, decision, product, stripe]
```

**Context**

**Decision confirmed by Andrew on 2026-10-02: Option A**, recorded in `RULE-EARN-07`. Process weekly on Monday at 10:00 am Australia/Sydney, following daylight saving, with a strict before-run availability cut-off. Pay every positive eligible AUD balance; one global batch has independently processed per-barber items. Confirmed temporary failures retry next run; invalid bank details/restrictions hold for verified correction with barber/admin notification; unknown outcomes reconcile before retry. Show processing timing, status and an estimated bank-arrival date when known, never promise bank arrival on Monday.

The approval also covers QuickTrimr absorbing standard Connect/payout fees and correcting the transfer-versus-bank-payout mismatch in `RULE-EARN-04`/`RULE-EARN-05`. `TBC-PAYOUT-SCHEDULE` is resolved in place. Provider account support must be demonstrated in `P0-T18`; this decision does not claim that Stripe is configured or a payout system exists.

This is the number barbers will ask about before they sign up, and `RULE-EARN-04` exists because the gap between "available" and "in my bank" is the single most likely support complaint on the platform. Deciding the cadence is also deciding what the barber-facing copy is allowed to promise.

**Scope**

Decide, and record in `KB §9` as `RULE-EARN-07`, with a value for `CFG-PAYOUT-SCHEDULE` in `KB §13`:

- Payout frequency and the specific day and time, including timezone. "Weekly" without a day is not implementable.
- The cut-off: which earnings make a given run — everything `available` at the moment the batch is cut, or everything available before a stated cut-off time.
- A minimum payout balance, if any, and what happens to a balance below it — carried, or paid anyway.
- Whether payouts run per barber or as one batch across all barbers.
- What happens to a **failed** payout: retry on the next run, retry immediately, or hold for admin. A barber's bank details being wrong is common and must not silently strand money.
- Whether a barber can see the date of their next payout in the app. Recommend yes — it is the cheapest possible answer to the most common question.

**Acceptance criteria**

- [ ] `RULE-EARN-07` written in `KB §9` covering frequency, day and timezone, cut-off, minimum balance, batching model, and failure handling.
- [ ] `CFG-PAYOUT-SCHEDULE` has a concrete value in `KB §13`.
- [ ] Failure handling names a specific behaviour, not "handle failures".
- [ ] The next-payout-date question is answered, because `P3-T05` renders it.
- [ ] `TBC-PAYOUT-SCHEDULE` in `KB §14` rewritten as `RESOLVED → RULE-EARN-07`. Not deleted.
- [ ] `RULE-EARN-07` removed from `KB §9`'s *Pending rules* table.
- [ ] Cut-off equality, daylight saving, delayed runs, positive/zero balances, provider holds, fee absorption and transfer-versus-bank-payout states are explicit and reflected in affected tickets.

**Tests** — specification regression checks parse the concrete schedule/minimum config, TBC pointer and real rule; validate every UTC/Sydney cut-off example, including strict equality, both daylight-saving offsets and one cent; check zero is not paid and delayed workers retain the scheduled cut-off; check downstream failure/reconciliation, unchanged barber net, next-processing versus estimated-arrival copy and all-items-successful batch completion. These are decision-document and test-only arithmetic checks, not a production scheduler, Stripe integration, database/RLS or concurrency proof.

**Out of scope** — building batching (`P3-T10`) or processing (`P3-T11`); the workflow engine that triggers the run (`P0-D07`).

**Sync notes** — `P3-T10` and `P3-T11` implement this, `P3-T05` displays it to the barber, `P5-T10` gives admin visibility, and `P6-T02` delivers its notification events. `P0-T18`/`P1-T07` must establish compatible payout controls/fee handling; `P3-T03` routes connected-account payout events. See `docs/decisions/P0-D05.md` for the traceability review and unchanged consumers. Generated indexes are left for CI on main.

---

#### P0-D06 — Decide barber location precision and ETA refresh cadence

```yaml
id: P0-D06
title: "Decide barber location precision and ETA refresh cadence"
issueType: Decision
owner: Andrew
phase: 0
priority: High
jiraKey: TRIMR-7
dependsOn: []
affects: [P1-T06, P2-T01, P2-T04, P2-T06, P2-T07, P4-T05, P4-T06]
knowledgeBase: [ADR-004, ADR-008, RULE-DISCOVERY-02, RULE-DISCOVERY-04, RULE-DISCOVERY-05, RULE-ETA-02, RULE-ETA-03, RULE-ETA-04, CFG-ETA-REFRESH-MIN, CFG-ETA-STALE-MIN]
blockedByTbc: []
labels: [quicktrimr, phase-0, decision, product, maps, security]
```

**Context**

Two related unknowns, both about how much location QuickTrimr reveals and how often.

`TBC-LOCATION-PRECISION` — the old backlog said barber markers "do not expose private exact location where not appropriate", which decides nothing. A barber running Available Now from home has broadcast their home address to every client who searches, and self-employed barbers working from home are common. Showing an exact pin is a safety decision made by omission.

`TBC-ETA-INTERVAL` — `CFG-ETA-REFRESH-MIN` is literally written as "2 or 3" in the source material. Every Routes call costs money and every refresh is a location read, so the interval is both a bill and a privacy surface.

**Scope**

Decide, and record in `KB §9` as `RULE-DISCOVERY-05`, with values for `CFG-ETA-REFRESH-MIN` and `CFG-ETA-STALE-MIN` in `KB §13`:

- The precision at which a barber's location is exposed **before** acceptance — exact point, jittered point, suburb centroid, or distance band only ("2–3 km away"). Recommend a distance band plus an approximate area: a client picking a barber needs to know how far, not where they live.
- Whether precision increases **after** acceptance, and for whom. The client of an accepted booking arguably should see a real ETA origin; nobody else should.
- Whether the map view (`P2-T07`) renders individual barbers at all, or an area. If markers are jittered, whether the jitter is stable per session — a marker that moves on every refetch reveals the true point by averaging, which is worse than no jitter.
- The ETA refresh interval, and whether it is fixed or scales with remaining distance.
- When an ETA becomes stale rather than continuing to be presented as current.
- Whether a client sees the barber's live position during on-the-way, or only an ETA. `ADR-004` says ETA only; this ticket confirms it and states what the UI is allowed to show.

**Acceptance criteria**

- [ ] `RULE-DISCOVERY-05` written in `KB §9` defining pre-acceptance precision, post-acceptance precision, and map rendering.
- [ ] Jitter stability is addressed explicitly if jitter is chosen.
- [ ] `CFG-ETA-REFRESH-MIN` has a single concrete value in `KB §13`, not a range.
- [ ] `CFG-ETA-STALE-MIN` has a concrete value tied to the refresh interval.
- [ ] `TBC-LOCATION-PRECISION` and `TBC-ETA-INTERVAL` in `KB §14` rewritten as `RESOLVED → RULE-DISCOVERY-05`. Not deleted.
- [ ] `RULE-DISCOVERY-05` removed from `KB §9`'s *Pending rules* table.

**Out of scope** — implementing search (`P2-T04`), the map (`P2-T07`), or the ETA function (`P4-T05`).

**Sync notes** — this decision changes what the search function is allowed to return, which means `P2-T04`'s response shape depends on it. Deciding it after `P2-T04` ships means changing an API contract that the list and map views already consume.

---

#### P0-D07 — Choose the workflow and scheduling engine

```yaml
id: P0-D07
title: "Choose the workflow and scheduling engine"
issueType: Spike
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-8
dependsOn: []
affects: [P2-T03, P2-T15, P3-T11, P3-T12, P4-T05, P4-T11, P6-T02]
knowledgeBase: [ADR-011]
blockedByTbc: []
labels: [quicktrimr, phase-0, decision, spike, backend]
```

**Context**

`TBC-WORKFLOW-ENGINE`, now resolved to `ADR-011`. QuickTrimr is a timer product wearing a marketplace: a 5-minute Available Now expiry, a 2-hour Scheduled expiry, a session available-until, a 1-hour completion window, a 6-hour no-action warning, a further 1-hour dispute window, throttled ETA refreshes, and a payout run. Seven downstream tickets consume this architecture, including reliability recovery.

**Approved by Andrew on 2026-10-03: Option A — Supabase `pg_cron` with bounded indexed
database-backed sweeps.** Approval explicitly includes documentation-only evaluation of the
unselected Trigger.dev candidate. Supabase and Inngest have local runtime evidence; Trigger.dev
has not been run. This amendment is limited to this spike's comparison, not production tests.

The previous backlog never decided this. `P2-E04-T04` said "cron scheduling infrastructure beyond what is required for this rule" was out of scope — which left the scheduling of every timed rule owned by nobody.

**This is a `Spike`, not a `Decision`** — it has measurable criteria, so you may build the proof and recommend. It is the only ticket in Phase 0 where that is true. Record the reasoning and let Tony or Andrew confirm before it lands in `ADR-011`.

**Scope**

Evaluate the realistic options — Supabase scheduled functions / `pg_cron`, Inngest, Trigger.dev — against criteria that come from QuickTrimr's actual rules:

| Criterion | Why it matters here |
|---|---|
| Sub-minute delay accuracy | `CFG-AVAIL-EXPIRY-MIN` is 5 minutes. A scheduler with 15-minute granularity cannot implement it, and a client watching a countdown will see it expire late. |
| Per-entity scheduling | Every request needs its own persisted deadline. The approved model is a bounded periodic due-state sweep, not a recurring cron job per entity. |
| Idempotency and replay | It will fire twice. `ADR-011` requires the second fire to be a no-op. |
| Cancellation | An accepted request must cancel its own expiry job, or the sweep must re-check state. |
| Reconciliation | What catches a dropped schedule. A request that silently never expires holds a client's authorisation. |
| Observability | Can you see a failed or missed run without a customer telling you? |
| Cost at volume | Priced against a realistic booking volume, not a free tier. |
| Local development | Both engineers need to test expiry without waiting 5 real minutes. |

Build a **working proof** of the hardest case: schedule a 5-minute expiry for a specific request, cancel it when the request is accepted, prove a duplicate fire is a no-op, and prove a dropped schedule is caught by reconciliation.

Note the fallback honestly. A periodic sweep query on `pg_cron` — "expire every pending request older than its expiry" — is unglamorous, has no per-entity scheduling to lose, and is trivially idempotent. It may be sufficient, and if it is, say so.

**Acceptance criteria**

- [ ] Each option evaluated against every criterion above, with measured local Supabase/Inngest evidence and clearly labelled documentation-only Trigger.dev evaluation, as explicitly approved by Andrew on 2026-10-03. Never report unexecuted cloud/vendor behavior as tested.
- [ ] A working proof of the 5-minute expiry case, including cancel-on-accept, duplicate fire, and reconciliation.
- [ ] Cost modelled at a stated booking volume.
- [ ] Local development story demonstrated — how an engineer tests a 6-hour rule without waiting 6 hours.
- [ ] A recommendation with reasoning, plus what it would cost to switch later.
- [ ] Confirmed by Tony or Andrew, then written into `ADR-011` naming the chosen engine.
- [ ] `TBC-WORKFLOW-ENGINE` in `KB §14` rewritten as `RESOLVED → ADR-011`. Not deleted.

**Tests**

- Reproduce the isolated proof in `scripts/spikes/P0-D07/README.md`; capture engine versions,
  actual deadline/delivery timestamps and per-check results. Label documentation-only claims
  and unexecuted vendor/cloud paths explicitly; they do not satisfy runtime evidence.
- Exact deadline boundaries; a real configured five-minute expiry; accepted-state stale no-op;
  repeated parallel duplicate calls with one effect; accept/expiry race with one atomic outcome;
  a deliberately omitted schedule recovered by reconciliation; paused-sweep recovery and visible
  failed-run history. The synthetic proof does not decide acceptance priority at the boundary.
- RLS read/insert/update/delete denial through the API for anonymous and two signed users on
  every fixture table; private time-injection RPCs unavailable to mobile roles; append-only effects.
- Demonstrate the six-hour case using a private controlled clock, not a production config change.
- Recompute stated-volume costs, including reconciliation, paid-plan floors and step/compute
  sensitivity. Re-run the graph check; do not resolve the TBC before human confirmation.
- Guard the approved engine, scope amendment, TBC resolution, deadline/idempotency/recovery
  contract and all seven downstream consumers in `scripts/decisions.test.mjs`.

**Out of scope** — implementing any actual scheduled rule (`P2-T15`, `P4-T11`, `P3-T11`).

**Sync notes** — seven tickets across four phases inherit the approved `ADR-011` sweep model.
Each owning vertical slice delivers its actual schedules, protected handlers, durable recovery,
monitoring and live tests; reuse shared patterns rather than defer integration to an unowned
engine ticket. The disposable proof is not a production implementation. Research/decision and
runtime evidence: `docs/decisions/P0-D07.md`, `docs/qa/P0-D07.md`.

---

#### P0-D08 — Decide scheduled booking lead time and review eligibility

```yaml
id: P0-D08
title: "Decide scheduled booking lead time and review eligibility"
issueType: Decision
owner: Andrew
phase: 0
priority: High
jiraKey: TRIMR-9
dependsOn: []
affects: [P0-T06, P0-T10, P0-T18, P2-T05, P2-T08, P2-T09, P4-T14, P4-T15, P5-T07]
knowledgeBase: [ADR-006, RULE-SCHED-01, RULE-SCHED-02, RULE-SCHED-04, RULE-REVIEW-01, RULE-REVIEW-02, RULE-REVIEW-06, ENUM-DISPUTE-STATUS, CFG-SCHED-MIN-LEAD-MIN, CFG-SCHED-MAX-HORIZON-DAYS, CFG-REVIEW-DEADLINE-DAYS]
blockedByTbc: []
labels: [quicktrimr, phase-0, decision, product]
```

**Context**

Two smaller unknowns that both block Phase 2 and Phase 4 validation.

`TBC-SCHED-LEAD-TIME` — before this decision nothing said how far ahead a Scheduled booking must be, or how far ahead it may be. Without a minimum, a client can book for "in 4 minutes" and bypass Available Now entirely, including its one-active-request rule (`RULE-AVAIL-04`) and its 5-minute expiry. Without a maximum, the platform can capture payment months before service and accept plans likely to go stale. Under `ADR-006`, authorisation lifetime constrains the two-hour pending-request window, not the later appointment: payment is captured when the barber accepts.

`TBC-REVIEW-ELIGIBILITY` — the original `RULE-REVIEW-01` allowed a review on a completed booking without defining auto-completed, admin-resolved or cancelled outcomes. `RULE-REVIEW-06` now records Andrew's approved Option A, including both auto-completion paths, outcome-specific admin resolutions, and a 14-day deadline.

**Scope**

Decide, and record in `KB §9` as `RULE-SCHED-04` and `RULE-REVIEW-06`, with values for the corresponding configuration in `KB §13`:

Lead time:

- The minimum lead time for a Scheduled request, and what a client sees if they pick a time inside it.
- The maximum booking horizon and its interaction with `ADR-006`: authorisation covers only the pending request and capture occurs on acceptance, so the horizon controls how early QuickTrimr may take payment rather than how long it holds an authorisation.
- Whether the barber's own availability constrains it, or only these bounds.

Review eligibility:

- Whether an **auto-completed** booking is reviewable. Recommend yes — the service happened.
- Whether a **disputed then admin-resolved** booking is reviewable, and whether the outcome matters.
- Whether a **cancelled** booking is reviewable. Recommend no.
- Whether there is a deadline after completion beyond which a review can no longer be left.

**Acceptance criteria**

- [ ] `RULE-SCHED-04` written in `KB §9` with minimum lead time, maximum horizon, and the authorisation-lifetime interaction.
- [ ] `CFG-SCHED-MIN-LEAD-MIN` has a concrete value in `KB §13`.
- [ ] `CFG-SCHED-MAX-HORIZON-DAYS` has a concrete value in `KB §13`.
- [ ] `RULE-REVIEW-06` written in `KB §9` covering auto-completed, admin-resolved, and cancelled bookings, plus any review deadline.
- [ ] `CFG-REVIEW-DEADLINE-DAYS` has a concrete value in `KB §13`.
- [ ] Every listed completion, dispute-resolution and cancellation outcome is explicitly reviewable or not — none left implied.
- [ ] `TBC-SCHED-LEAD-TIME` and `TBC-REVIEW-ELIGIBILITY` in `KB §14` rewritten as `RESOLVED → RULE-SCHED-04` / `RULE-REVIEW-06`. Not deleted.
- [ ] Both reserved IDs removed from `KB §9`'s *Pending rules* table.

**Tests** — `node scripts/jira/generate-indexes.mjs --check`; inspect the three concrete config values, every outcome and deadline origin in `RULE-REVIEW-06`, both resolved TBC rows, and the Pending rules table. This Decision ticket changes documentation only; boundary and runtime tests belong to the affected build tickets.

**Out of scope** — implementing request validation (`P2-T08`) or review creation (`P4-T14`).

**Decision recorded** — Andrew approved Option A: minimum 240 minutes, maximum 30 days, the existing two-hour request expiry, manual barber availability checks, and the eligibility matrix and 14-day review window in `RULE-REVIEW-06`. Validation evidence: `node scripts/jira/generate-indexes.mjs --check` and the rule/config/TBC entries in the knowledge base. No application code is delivered by this Decision ticket.

**Sync notes** — the lead-time bounds are surfaced in `P2-T05`'s time picker, validated in `P2-T08`, and rechecked by `P2-T09` before submission; review eligibility is enforced in `P4-T14`, drives whether `P4-T15` shows a prompt at all, and requires `P5-T07` to record the resolution outcome and time used by the review window.

---

### Foundation tickets

Everything that can be built today without inventing an answer to a TBC.

---
#### P0-T01 — Scaffold the monorepo

```yaml
id: P0-T01
title: "Scaffold the monorepo"
issueType: Task
owner: Andrew
phase: 0
priority: Highest
jiraKey: TRIMR-10
dependsOn: [P0-T19]
affects: [P0-T02, P0-T04, P0-T06, P0-T13, P0-T16]
knowledgeBase: [ADR-007]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation]
```

**Context**

Everything else lands inside this. `ADR-007` and `KB §7` define the layout; this ticket creates it so that the first shared type lands in `packages/shared` rather than in whichever app needed it first and got copied.

`packages/domain` is in the structure from day one even though nothing fills it until Phase 2. It exists so that when someone writes the refund calculation, the pure place to put it already exists — a directory created after the code is written never gets used.

**Scope**

pnpm workspaces. Create `apps/mobile`, `apps/admin`, `packages/shared`, `packages/domain`, `packages/validation`, `packages/ui`, `supabase/{functions,migrations,seed}`, `scripts/{jira,db,stripe}`, `docs/{architecture,decisions,api,qa}` per `KB §7`.

Root `package.json` with workspace-wide scripts: `typecheck`, `lint`, `format`, `test`, `build`. Each script runs across every workspace, so one command at the root is the real answer to "does this repo pass".

`README.md` covering install, run mobile, run admin, run Supabase locally, typecheck, lint, test.

Package boundaries: `shared` depends on nothing; `domain` depends only on `shared`; `validation` depends on `shared`; `ui` depends on `shared`. Apps depend on all four. No cycles, and no package importing an app.

**Acceptance criteria**

- [ ] `pnpm install` succeeds from a clean clone.
- [ ] The directory structure matches `KB §7` exactly.
- [ ] Root `typecheck`, `lint`, `format`, `test` and `build` scripts exist and run across all workspaces.
- [ ] A type exported from `packages/shared` can be imported by `apps/mobile`, `apps/admin` and a Supabase function without a relative `../../..` path.
- [ ] No package imports an app; no dependency cycle exists between packages.
- [ ] `README.md` documents install, run, typecheck, lint, and test.
- [ ] No placeholder files beyond what the generators produce.

**Tests** — a smoke check that each root script exits zero on the empty workspace.

**Out of scope** — TypeScript and lint configuration (`P0-T02`); CI (`P0-T04`); app shells (`P0-T13`, `P0-T16`); any schema or feature code.

**Sync notes** — every ticket in `affects` places files inside this structure. Moving a package after Phase 1 starts means touching every import in the repo.

---

#### P0-T02 — Configure TypeScript, linting, formatting and quality scripts

```yaml
id: P0-T02
title: "Configure TypeScript, linting, formatting and quality scripts"
issueType: Task
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-11
dependsOn: [P0-T01]
affects: [P0-T04, P0-T05]
knowledgeBase: [ADR-007]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation]
```

**Context**

The quality bar in `KB §15` and the review checklist are only real if a machine enforces them. Rules configured now are cheap; rules added after 40 files exist mean a day of fixing violations nobody wants to review.

The rules that matter most here are the ones that catch the defects `KB §12` cares about: an unused import is cosmetic, but a floating promise around a Stripe call is a payment that silently never happened.

**Scope**

`tsconfig.base.json` with `strict: true`, `noUncheckedIndexedAccess`, `noImplicitOverride`, and `exactOptionalPropertyTypes`. Per-package configs extend it. Path aliases so `@quicktrimr/shared` resolves everywhere.

ESLint flat config covering TypeScript, React, React Hooks, and import ordering. Rules that are errors, not warnings:

- `@typescript-eslint/no-floating-promises` — an unawaited Stripe or Supabase call is a defect.
- `@typescript-eslint/no-explicit-any` — `KB §15`.
- `react-hooks/exhaustive-deps`.
- `no-restricted-imports` preventing an app importing another app, and preventing `packages/domain` importing anything with I/O.

Prettier, plus `.prettierignore`. A `format:check` script CI can run.

Wire all of it into the root scripts from `P0-T01`.

**Acceptance criteria**

- [ ] `pnpm typecheck` passes across every workspace with `strict: true`.
- [ ] `pnpm lint` passes and flags a deliberately introduced `any`, floating promise, and hook-dependency violation.
- [ ] `pnpm format:check` passes and fails on unformatted input.
- [ ] `packages/domain` cannot import a network or database client — verified by a lint rule, not convention.
- [ ] An app cannot import another app.
- [ ] Path aliases resolve in mobile, admin, and Supabase functions.
- [ ] Generated and build output directories are excluded.

**Tests** — fixture files that must fail lint, asserted as failing. A rule nobody proved fires is a rule that is not configured.

**Out of scope** — CI wiring (`P0-T04`); the PR checklist (`P0-T05`).

**Sync notes** — `P0-T04` runs exactly these scripts. If a script is renamed, CI breaks.

---

#### P0-T03 — Environment variable strategy

```yaml
id: P0-T03
title: "Environment variable strategy"
issueType: Task
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-12
dependsOn: [P0-T01]
affects: [P0-T04, P0-T09, P0-T18, P0-T20, P1-T07, P4-T05, P6-T03, P6-T04, P6-T09]
knowledgeBase: [ADR-001, ADR-008, RULE-PAY-10, RULE-ETA-02]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, security]
```

**Context**

QuickTrimr holds four categories of secret that must never reach a client bundle: the Supabase service-role key, the Stripe secret and webhook secret (`RULE-PAY-10`), and the Google server API key used for Routes (`RULE-ETA-02`, `ADR-008`).

A mobile bundle is not a secure environment. Anything shipped in an Expo build is extractable from the app, and a Google server key found in a bundle is billed to QuickTrimr until someone notices. This ticket makes the public/private split structural instead of a thing each engineer remembers.

**Scope**

`.env.example` at the root and in `apps/mobile`, `apps/admin`, and `supabase/`, listing every variable with a comment on what it is and where it may be read.

Document and enforce the split:

| Tier | May appear in | Examples |
|---|---|---|
| Public | Mobile bundle, admin browser | Supabase URL, Supabase anon key, Google **client** Maps key (referrer/bundle-restricted) |
| Server-only | Edge Functions, CI secrets | Supabase service-role, Stripe secret, Stripe webhook secret, Google **server** key for Routes |

A typed environment accessor per app that reads only its own tier. Mobile and admin cannot reference a server-only variable because the accessor does not expose one.

A `scripts/check-client-env.mjs` that fails if a server-only variable name appears anywhere under `apps/`, run in CI.

Document local, staging, and production setup, and how each engineer gets their own values without sharing a `.env`.

**Acceptance criteria**

- [ ] `.env.example` files exist and cover every variable the repo reads.
- [ ] No real secret is committed anywhere, including in examples.
- [ ] The public/server-only split is documented per variable.
- [ ] Mobile and admin code cannot reference the Supabase service-role key, the Stripe secret, the webhook secret, or the Google server key — enforced by the typed accessor.
- [ ] `check-client-env.mjs` fails on a deliberately planted server-only reference under `apps/`.
- [ ] Google client and server keys are separate variables with different restrictions documented.
- [ ] Local, staging and production setup documented.

**Tests** — `check-client-env.mjs` asserted against a fixture that plants a service-role reference in `apps/mobile`.

**Out of scope** — creating the actual third-party accounts (`P0-T18`, with remaining Google setup in `P0-T20`); CI secret configuration (`P0-T04`); staging (`P6-T09`).

**Sync notes** — every ticket in `affects` reads a variable defined here. Renaming one breaks the app that reads it and the CI that injects it.

---

#### P0-T04 — GitHub Actions CI

```yaml
id: P0-T04
title: "GitHub Actions CI"
issueType: Task
owner: Tony
phase: 0
priority: High
jiraKey: TRIMR-13
dependsOn: [P0-T02, P0-T03]
affects: [P0-T05, P6-T08]
knowledgeBase: [ADR-007, RULE-DEV-CI]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation]
```

**Context**

Two engineers merging into one monorepo need the machine, not each other, to catch a broken typecheck. CI also runs the docs workflow that validates this backlog's own ticket graph.

**Scope**

`.github/workflows/ci.yml` running on pull requests and pushes to `main`: install with a pnpm cache, `typecheck`, `lint`, `format:check`, `test`, and `check-client-env.mjs`.

Jobs run in parallel where they do not depend on each other, and the workflow fails on any error. No secrets are required for these checks — a fork PR must still be able to run them.

A composite action for the repeated setup steps, so adding a job later does not mean copying six lines.

Branch protection on `main`: CI must pass, and at least one review.

Approved scope extension (`RULE-DEV-CI`): adapt the existing docs workflow to generate indexes
from `main` after merge and open/update a dedicated PR instead of pushing directly to `main`.
The generated PR requires the same CI and human review; no protection bypass or auto-merge.
Document GitHub's workflow-execution approval step for bot-created PRs.

**Acceptance criteria**

- [ ] CI runs on every PR to `main` and on push to `main`.
- [ ] Typecheck, lint, format check, tests and the client-env check all run.
- [ ] A failure in any one fails the workflow.
- [ ] No secret is required for the quality checks.
- [ ] Dependency install is cached; a no-change run completes in a reasonable time.
- [ ] Branch protection requires CI to pass before merge.
- [ ] `README.md` documents what CI enforces.
- [ ] Generated-index updates use a scoped, reusable PR branch with no direct write to `main`,
      automated approval, or merge; generation is restricted to validated pushes on `main`.

**Tests** — parse and assert workflow triggers, independent checks, cached frozen setup and
read-only/no-secret permissions; execute the required-check gate against success, failure,
cancelled and skipped results; run the workflow on a PR and repeat it unchanged to inspect
cache reuse; read back `main` protection to confirm required CI and at least one review.
Assert docs generation is main-only, validation-gated and serialized; generated commits are
restricted to the backlog file and use the default repository token, without bypasses.
After merge, observe the first generated-index PR and approve its workflow runs before review.

**Out of scope** — deployment (`P6-T09`, `P6-T10`); Playwright (`P6-T08`); changing the index generator or Jira synchronisation scripts.

**Sync notes** — CI invokes the script names from `P0-T02`. They are a contract.

---

#### P0-T05 — PR template and review checklist

```yaml
id: P0-T05
title: "PR template and review checklist"
issueType: Task
owner: Tony
phase: 0
priority: High
jiraKey: TRIMR-14
dependsOn: [P0-T01]
affects: []
knowledgeBase: [ADR-012, ADR-013, RULE-ADMIN-01]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation]
```

**Context**

Vertical ownership (`ADR-012`) means one person delivers migration through UI, and the other reviews all of it. The checklist is what stops a review from being a glance at the diff — particularly for the parts that are invisible in a diff, like whether RLS denial was actually tested at the API rather than assumed.

**Scope**

`.github/pull_request_template.md` with the ticket id, a summary, and checkboxes that mirror `KB §15` and the ticket prompt's Definition of Done:

- Ticket id, and confirmation that nothing in **Out of scope** was built.
- Evidence per acceptance criterion — the command or test name, not "verified".
- Migration and RLS notes: new tables listed, cross-user denial test named.
- Money: integer cents, server-derived amount, idempotency key deterministic.
- Screenshots or a screen recording for any UI change.
- Loading, error and empty states.
- Secrets: none added; no server-only variable referenced from `apps/`.
- Knowledge-base sync: any rule changed, `§8 Traceability` checked, affected tickets named.

`docs/qa/review-checklist.md` with the longer version and the reasoning, linked from the template.

**Acceptance criteria**

- [ ] PR template exists and applies automatically to new PRs.
- [ ] Template asks for evidence, not assertion.
- [ ] Template covers migrations, RLS, money, secrets, UI states and KB sync.
- [ ] Template asks for screenshots or a recording on UI changes.
- [ ] Template includes the out-of-scope confirmation.
- [ ] `docs/qa/review-checklist.md` exists and is linked.

**Tests**

- Check that GitHub's default template discovery locations contain exactly one PR template, at `.github/pull_request_template.md`, with unchecked checkboxes.
- Resolve the template's review-guide link and the guide's repository links; fail on a missing target.
- Review the rendered template against each acceptance criterion and the ticket prompt's Definition of Done; record the evidence in `docs/qa/P0-T05.md`.
- After merge to the default branch, open a new PR form without a `template` query parameter or supplied body and confirm GitHub inserts the template automatically. Record this separately from local structural checks.

**Out of scope** — automated review bots; CI checks (`P0-T04`).

---

#### P0-T06 — Shared constants, enums and types

```yaml
id: P0-T06
title: "Shared constants, enums and types"
issueType: Task
owner: Andrew
phase: 0
priority: Highest
jiraKey: TRIMR-15
dependsOn: [P0-T01]
affects: [P0-T07, P0-T10, P0-T14, P0-T17, P1-T03, P2-T01, P2-T08, P3-T01, P3-T04, P4-T07]
knowledgeBase: [ADR-007, ADR-010, ENUM-USER-ROLE, ENUM-VERIFICATION-STATUS, ENUM-BOOKING-TYPE, ENUM-BOOKING-STATUS, ENUM-REQUEST-STATUS, ENUM-PAYMENT-STATUS, ENUM-EARNING-STATUS, ENUM-PAYOUT-STATUS, ENUM-AVAIL-STATUS, ENUM-DISPUTE-STATUS, ENUM-RELIABILITY-LEVEL]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, database]
```

**Context**

Eleven status sets (`KB §10`) are consumed by mobile, admin, Edge Functions and the database. Defined once here, they are one source of truth; defined per consumer, they drift, and the first symptom is an admin dashboard rendering a status the mobile app cannot produce.

These must land before the schema (`P0-T10`), because the Postgres enum types are generated from the same list. A mismatch between a Postgres enum and a TypeScript union is a runtime error that typecheck cannot see.

**Scope**

In `packages/shared`, one module per enum, each exporting a `const` tuple and the derived union type:

```ts
export const BOOKING_STATUS = ['requested', 'expired', /* ... */] as const;
export type BookingStatus = (typeof BOOKING_STATUS)[number];
```

Every set in `KB §10`, verbatim — `ENUM-USER-ROLE`, `ENUM-VERIFICATION-STATUS`, `ENUM-BOOKING-TYPE`, `ENUM-BOOKING-STATUS`, `ENUM-REQUEST-STATUS`, `ENUM-PAYMENT-STATUS`, `ENUM-EARNING-STATUS`, `ENUM-PAYOUT-STATUS`, `ENUM-AVAIL-STATUS`, `ENUM-DISPUTE-STATUS`, `ENUM-RELIABILITY-LEVEL`.

Shared money types: an integer-cents branded type so a raw `number` cannot be passed where cents are expected. This is the cheapest possible guard against `ADR-009` being violated by accident.

A generator or test that asserts the Postgres enum values in `P0-T10`'s migration match these tuples exactly.

**Acceptance criteria**

- [ ] Every enum in `KB §10` is exported from `packages/shared` with values matching the knowledge base character for character.
- [ ] Each exports both a runtime tuple and a TypeScript union.
- [ ] An integer-cents type exists and a plain `number` cannot be assigned to it without an explicit conversion.
- [ ] Mobile, admin and a Supabase function each import and use one, proving resolution in all three runtimes.
- [ ] No status string literal is duplicated anywhere outside this package.
- [ ] No circular dependency between shared packages.

**Tests** — an assertion per enum that the exported tuple equals the knowledge base list; a compile-time test that a raw number is rejected where cents are required.

**Out of scope** — Zod schemas (`P0-T07`); the migration (`P0-T10`).

**Sync notes** — ten tickets import these. Adding a status is safe; renaming or removing one breaks the database enum, every function, and both apps at once.

---

#### P0-T07 — Shared Zod schemas for core contracts

```yaml
id: P0-T07
title: "Shared Zod schemas for core contracts"
issueType: Task
owner: Andrew
phase: 0
priority: Highest
jiraKey: TRIMR-16
dependsOn: [P0-T06]
affects: [P0-T08, P1-T03, P2-T08, P2-T12, P3-T01, P4-T07, P4-T09, P4-T14]
knowledgeBase: [ADR-007, RULE-PAY-01, RULE-ADMIN-01]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, backend]
```

**Context**

One schema, three consumers: the mobile form validates with it, the Edge Function validates the request with it, and the type is inferred from it. That is what makes `KB §12`'s "validate input with Zod" a single implementation instead of three that disagree at the edges.

**The rule that matters most:** no request schema may contain a field the server calculates. A schema with `commissionAmount` or `netAmount` in the request body is an invitation to send one, and `RULE-PAY-01` says the server ignores it. If it cannot be sent, it cannot be trusted by mistake.

**Scope**

In `packages/validation`, request and response schemas for the contracts Phase 2–4 will implement: create booking request, accept, decline, cancel, mark on the way, ETA update, mark complete by barber, confirm complete by client, open dispute, create review, start/update/stop Available Now session, and upsert barber service.

Shared primitives reused across all of them: integer cents, a Postgres-safe uuid, a geographic point, a timestamp, and the enums from `P0-T06`.

A shared error response schema — a stable `{ error, fields? }` shape every function returns, so both apps handle errors uniformly rather than each parsing a different body.

Types inferred from schemas, never declared alongside them.

**Acceptance criteria**

- [ ] Schemas exist for every contract listed in Scope, exported from `packages/validation`.
- [ ] Types are inferred with `z.infer`, not hand-written in parallel.
- [ ] **No request schema accepts a server-calculated financial field** — no commission, no net amount, no payout, no total the server derives.
- [ ] Amount fields are integer cents and reject decimals and negatives.
- [ ] Enum fields reference `packages/shared`, not inline string literals.
- [ ] A shared error response schema exists and is used by every contract.
- [ ] Valid and invalid example payloads exist for each schema.

**Tests** — per schema, a valid example passing and at least three invalid ones failing with a field-level error, including a decimal amount and an out-of-set enum value.

**Out of scope** — implementing any function; contract documentation (`P0-T08`).

**Sync notes** — eight tickets validate against these. Changing a schema changes an API contract that a mobile screen already submits.

---

#### P0-T08 — API contract documentation

```yaml
id: P0-T08
title: "API contract documentation"
issueType: Task
owner: Andrew
phase: 0
priority: High
jiraKey: TRIMR-17
dependsOn: [P0-T07]
affects: [P1-T03, P1-T04, P1-T06, P1-T07, P1-T08, P1-T09, P1-T10, P1-T11, P2-T01, P2-T03, P2-T04, P2-T08, P2-T09, P2-T12, P2-T13, P2-T14, P2-T15, P3-T01, P3-T02, P3-T03, P3-T04, P3-T06, P3-T07, P3-T08, P3-T10, P3-T11, P4-T03, P4-T04, P4-T05, P4-T07, P4-T09, P4-T10, P4-T11, P4-T12, P4-T14, P5-T01, P5-T04, P5-T05, P5-T07, P5-T08, P5-T12, P5-T13]
knowledgeBase: [ADR-001, ADR-002, ADR-007, ADR-011, RULE-ADMIN-01, RULE-ADMIN-04, RULE-PAY-01, RULE-PAY-07, RULE-API-CONTRACT-FOUNDATION, RULE-ADMIN-BARBER-STATUS-ALIAS]
blockedByTbc: [TBC-ADMIN-BARBER-STATUS-CONTRACT]
labels: [quicktrimr, phase-0, foundation, backend]
```

**Context**

`KB §6.3` — the worked example is what unblocks the other engineer. Andrew builds a request screen against a documented response shape while Tony builds the function behind it, and neither waits.

The documentation is only load-bearing if it is honest about **errors**. A screen built against the success shape alone has no empty state, no expired state, and no "someone else accepted first" state — which is exactly the state `RULE-REQUEST-05` guarantees will happen.

Readiness inspection found that `P0-T07` supplies 15 schemas while the KB inventory contains
49 functions. On 2026-11-04 Andrew approved Option A: this ticket also defines the missing
34 request/response schema pairs and their contract/error fixtures, preserving all-inventory
coverage (`RULE-API-CONTRACT-FOUNDATION`). This does not reopen the completed prerequisite or
authorize implementing its future feature consumers.

On 2026-11-05 Andrew resolved `TBC-ADMIN-BARBER-STATUS-CONTRACT`: the generic
`admin-update-barber-status` name is an alias of `admin-update-reliability-state`, with
identical schemas and safeguards (`RULE-ADMIN-BARBER-STATUS-ALIAS`). Both remain in the
49-entry inventory; no separate status enum or manual verification override is introduced.

**Scope**

`docs/api/contracts.md`, one section per function from the KB inventory. For each: required
caller/role, the named shared request/response schemas, a worked request and success response,
and every defined error response with its status code and stable error string. Extend the
existing shared contract registry with the missing schemas; derive payload types rather than
maintaining separate interfaces. Preserve the existing 15 schemas and reuse their examples.

Document the shared error envelope and standard user-call failures — `401 unauthenticated`,
`403 forbidden`, `422 validation_failed` with field errors. Document server-only operations
as internal contracts, not client-callable money/worker controls. The Stripe entry describes
signature authentication and its raw-body boundary, not a JWT requirement; any decoded example
is synthetic and does not claim a verified signature or actual provider delivery.

Mock fixtures under `docs/api/fixtures/` that mobile and admin can import while a function does not exist yet, so mock mode is real data in the real shape rather than a hand-written object.

**Acceptance criteria**

- [ ] Every function in the KB inventory has a documented, schema-backed contract; an exact-set test detects omissions and extras.
- [ ] Each states its required caller/role, including the internal-only and signed-provider boundaries.
- [ ] Each has a worked request and success response with realistic values.
- [ ] Each documents every error case, with status code and stable error string — not just the happy path.
- [ ] Mock fixtures exist and are importable by mobile and admin.
- [ ] Fixtures validate against the shared schemas (the original 15 plus the approved additions), asserted in CI; negative cases reject invalid fields and private response additions.
- [ ] Existing contract examples and consumers remain compatible, or a KB-mandated correction is explicitly recorded with affected tickets.
- [ ] Mobile and admin can import the fixture entry without provider credentials, network access or enabling a production mock mode.

**Tests** — every documented fixture parsed against its schema; inventory/registry/docs/fixture
exact-set parity; documented error status/code parity; malformed requests and unexpected/private
response fields rejected; user-payload server-owned fields never become trusted inputs; actual
mobile/admin-context fixture imports. A fixture that has drifted from its schema fails CI.

**Out of scope** — implementing functions, database changes, provider calls, production mock
wiring, choosing unresolved business rules or declaring later feature acceptance criteria met.

**Sync notes** — these are contracts for later tickets, not evidence of their implementation.
The `affects` list names the owners of the documented consumers. When a function ships and its
contract differs, its owning ticket updates schemas, fixtures and documentation together in the
same PR. Generated sections 8/9 remain untouched on this branch and are proposed by CI after merge.

**Contract drift corrections (2026-11-05)** — P0-T07's strict shared error envelope wins over
legacy illustrative extra error properties in downstream examples. Remove those properties;
clients read permitted authoritative records separately, never parse an ad hoc error status/id
or a client secret. P3-T01 must deliver and test its owner-scoped SDK/SCA recovery as part of
that feature, updating shared contracts and fixtures for any additional typed success/action
payload it actually needs; a client secret is not an ordinary error field. The current
contract foundation does not claim to implement that recovery. The pre-existing mark-on-way
schema also required location despite P4-T04's permission-denied flow: coordinates are now an
optional pair and the unavailable-ETA success branch is retained. Original valid inputs remain
valid. P4-T03/T04/T05 and the affected error consumers listed above must use these corrections.

---

#### P0-T09 — Supabase local development and migration workflow

```yaml
id: P0-T09
title: "Supabase local development and migration workflow"
issueType: Task
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-18
dependsOn: [P0-T01, P0-T03]
affects: [P0-T10, P0-T11, P0-T12]
knowledgeBase: [ADR-001, ADR-002, ADR-008]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, database, supabase]
```

**Context**

Both engineers need a database they can break. Local Supabase with PostGIS, plus a migration workflow that makes "no dashboard edits" (`KB §7`) enforceable rather than aspirational.

The discipline this establishes: a schema change is a file in a PR. A schema change made in the hosted dashboard is invisible, unreviewable, and silently absent from the next engineer's local database.

**Scope**

`supabase/config.toml` and an infrastructure-only migration enabling PostGIS, since every discovery query depends on it (`ADR-008`) and a local database without it fails differently from production. The extension is enabled by the migration, not a manual dashboard step. Use a distinct QuickTrimr project ID and local ports so another project's stack can run alongside it.

Document and script: start and stop local Supabase, create a migration, apply migrations, reset to a clean state, and serve Edge Functions locally.

Root scripts: `db:start`, `db:reset`, `db:migrate`, `db:new`, `functions:serve`.

Migration naming and review conventions, and the rule that a migration is never edited after merge — a correction is a new migration.

Document how to link and push to the hosted project, and that only `main` does so.

Make the existing `workspace-contract` foundation probe invokable through the local Edge runtime, reusing its shared workspace identity. It returns no user, booking or financial data, and does not add a marketplace API. Keep gateway JWT verification enabled; no production credentials or role-specific access are needed for this constant-only probe.

**Contract example — local foundation probe**

`GET /functions/v1/workspace-contract` with the local stack's valid anon JWT in `Authorization: Bearer <local-anon-jwt>` returns `200` and `{"product":"QuickTrimr","surface":"function"}`. Missing or forged JWTs are denied by the gateway with `401`. An authenticated non-GET request returns `405` with `{"error":"Use GET."}`. The probe accepts no request fields and accesses no data or external service.

**Acceptance criteria**

- [ ] Local Supabase starts from a clean clone with a documented command.
- [ ] PostGIS is available locally, verified by a query.
- [ ] Creating, applying and resetting migrations each have a root script and documentation.
- [ ] Edge Functions can be served and invoked locally.
- [ ] `db:reset` produces an identical database from migrations alone — no manual step.
- [ ] Migration naming convention documented, including that merged migrations are never edited.
- [ ] No production credentials are required for any local workflow.

**Tests**

- Exercise the local command runner with a fake CLI: verify fixed local targets, reject remote/unknown flags, validate migration names, and propagate child failures. These tests run without Docker or credentials.
- From a clean checkout, start the isolated local stack; query `PostGIS_Full_Version()` and perform a geography calculation, then create and apply a scratch migration using the root commands.
- Reset twice and compare normalized schema fingerprints and migration history, with seed loading disabled for this foundation ticket. Confirm the same extension-only schema returns without a dashboard edit.
- Serve and invoke the real local foundation probe; assert its exact response, missing/forged JWT denial and method rejection. Do not print local private keys.
- Keep live Docker checks explicit and separate from the existing credential-free CI suite; document commands and observed outputs in `docs/qa/P0-T09.md`.

**Out of scope** — the schema itself (`P0-T10`); RLS (`P0-T11`); seed data (`P0-T12`); staging (`P6-T09`).

**Sync notes** — `P0-T10` through `P0-T12` all run through this workflow. `P0-T10` follows the extension migration and uses `extensions`-qualified PostGIS types/functions; `P0-T11` adds application RLS; `P0-T12` enables committed seed paths in config when it adds seed data. Local command wrappers never accept a hosted target. Generated traceability is left to the reviewed automation PR after merge.

---

#### P0-T10 — Core schema migration

```yaml
id: P0-T10
title: "Core schema migration"
issueType: Task
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-19
dependsOn: [P0-T06, P0-T09]
affects: [P0-T11, P0-T12, P1-T03, P2-T01, P2-T08, P3-T01, P3-T04, P4-T12, P4-T14]
knowledgeBase: [ADR-001, ADR-005, ADR-008, ADR-009, ADR-010, ADR-013, RULE-AVAIL-01, RULE-EARN-01, RULE-EARN-07, RULE-REVIEW-02, RULE-RELY-01, ENUM-USER-ROLE, ENUM-VERIFICATION-STATUS, ENUM-BOOKING-TYPE, ENUM-BOOKING-STATUS, ENUM-REQUEST-STATUS, ENUM-PAYMENT-STATUS, ENUM-EARNING-STATUS, ENUM-PAYOUT-STATUS, ENUM-AVAIL-STATUS, ENUM-DISPUTE-STATUS, ENUM-RELIABILITY-LEVEL]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, database, supabase]
```

**Context**

The starting tables, core relationships and enum sets are decided (`KB §10`, `KB §11`), so this is buildable now. This is the minimal foundation, not a full feature schema: profile/contact fields, catalogue content, deadlines, provider references and payout allocation/retry mappings ship with their owning features (`KB §6.3`).

What is **not** baked in here: any undecided number. No commission default, no refund percentage, no reliability threshold. Those are config (`KB §13`) and per-booking snapshots (`ADR-009`), and a column default is not the place to record a business rule nobody has agreed — a default silently becomes the rule, and nobody reviews a default.

Money columns are integer cents throughout. A `numeric` money column in this migration is the defect `ADR-009` exists to prevent, and it is far cheaper to prevent here than to migrate after the first real payment.

**Scope**

Enable `postgis` and `pgcrypto`.

Postgres enum types from `packages/shared` (`P0-T06`) — values must match exactly.

The tables in `KB §11`: `profiles`, `client_profiles`, `barber_profiles`, `client_addresses`, `service_categories`, `barber_services`, `available_now_sessions`, `booking_requests`, `bookings`, `booking_services`, `booking_status_history`, `payments`, `barber_earnings`, `payout_batches`, `payout_batch_items`, `disputes`, `reviews`, `notifications`, `audit_logs`, `barber_reliability_events`, `barber_reliability_state`.

Shape requirements:

- Every monetary column is `integer` cents. Name them so the unit is unmissable: `gross_cents`, `commission_cents`, `barber_net_cents`, `refunded_cents`.
- `bookings` carries its own snapshots: `service_price_cents`, `commission_pct_snapshot`, and the derived amounts (`ADR-009`).
- Location columns are `geography(Point, 4326)`, with GiST indexes on `available_now_sessions` and `barber_profiles` service area.
- `booking_status_history` records booking, from-status, to-status, actor id, actor role, reason, timestamp (`ADR-010`).
- `audit_logs` records actor id, actor role, action, entity type, entity id, previous value, new value, reason, timestamp, metadata (`ADR-013`).
- `payments` and `barber_earnings` are separate tables. They hold different numbers and must not be merged.
- Foreign keys everywhere, with deliberate `on delete` behaviour. A booking is never cascade-deleted by removing a user — financial history outlives an account.
- `created_at` / `updated_at` on every table, with an `updated_at` trigger.
- Unique constraints that enforce a rule rather than describing one: one earning per booking (`RULE-EARN-01`), one review per booking (`RULE-REVIEW-02`), one active Available Now session per barber (`RULE-AVAIL-01`, partial unique index on status).
- Indexes for the access patterns in `KB §11`: booking status, barber id, client id, booking type, created date, session status, payment status, dispute status.
- Enable RLS immediately on all 21 tables, with no access policies yet: deny-all is the foundation (`ADR-001`). `P0-T11` adds authorised access, not the first moment data becomes protected. Revoke client `TRUNCATE`, which RLS does not govern.
- Enforce append-only `booking_status_history`, `audit_logs` and `barber_reliability_events`; reject update, delete and truncate, including through privileged application paths. They still carry both timestamps, but a correction is another row, never an update.
- Use conservative `ON DELETE RESTRICT` relationships. This prevents accidental loss, not a completed account-erasure workflow. Actor references may be null for server-originated events; do not invent a fourth user role or attribute a timer to a human. Later handlers must record truthful reasons/metadata.

**Contract example — baseline API denial**

With a real local authenticated user A's JWT, `GET /rest/v1/bookings?select=*&id=eq.<user-B-booking-id>` returns `200 []`; `PATCH`/`DELETE` of that row with `Prefer: return=representation` return `200 []` and leave the stored row unchanged. `POST` of an otherwise valid new row returns `403` with PostgreSQL code `42501`. The same deny-all contract applies to every starting table, including a user's own rows, until `P0-T11` introduces access policies. The verifier uses disposable local users/fixtures and never hosted credentials.

**Acceptance criteria**

- [ ] Migration applies cleanly to an empty database and `db:reset` reproduces it exactly.
- [ ] Every Postgres enum matches its `packages/shared` tuple exactly — asserted by a test, not by eye.
- [ ] **Every monetary column is an integer type.** A `numeric`, `float` or `money` column anywhere in the migration fails this criterion.
- [ ] Booking price and commission snapshot columns exist on `bookings`.
- [ ] PostGIS is enabled and location columns are `geography(Point, 4326)` with GiST indexes.
- [ ] A partial unique index prevents a second active Available Now session per barber.
- [ ] Unique constraints prevent a second earning per booking and a second review per booking.
- [ ] `booking_status_history` and `audit_logs` carry every field listed in `ADR-010` and `ADR-013`.
- [ ] No column default encodes an undecided value — no commission, refund, or reliability number appears anywhere in the migration.
- [ ] Foreign keys exist with deliberate delete behaviour; deleting a user does not cascade-delete bookings or payments.
- [ ] All 21 tables have RLS enabled; real authenticated cross-user API requests cannot read, insert, update or delete rows, and denied writes leave the database unchanged.
- [ ] History, audit and reliability events reject privileged update/delete/truncate; mutable tables' update triggers advance `updated_at`.

**Tests** — enum parity against `packages/shared` both in committed SQL and live PostgreSQL catalogs; column-type assertions; duplicate inserts and repeated genuinely parallel inserts proving each unique constraint; live FK/delete-retention tests, timestamp and append-only checks; authenticated API denial for all 21 tables/every verb, asserting raw bodies and unchanged database state. Keep Docker tests explicit, separate from credential-free CI; record reset/replay and test output in `docs/qa/P0-T10.md`.

**Out of scope** — RLS policies (`P0-T11`); seed data (`P0-T12`); any feature-specific column, which ships with its feature (`KB §6.3`).

**Sync notes** — nine tickets write to these tables. Later tickets add columns via their own migrations; this one establishes the shape and the conventions they follow. `P0-T11` must preserve immediate deny-all protection and append-only enforcement while adding policies; `P0-T12` seeds only fields actually delivered. Payout items are per-barber obligations (`RULE-EARN-07`); `P3-T10` owns their earning-allocation and retry guards, not this foundation. Generated sections 8/9 remain untouched on this feature branch.

---

#### P0-T11 — Baseline RLS policies

```yaml
id: P0-T11
title: "Baseline RLS policies"
issueType: Task
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-20
dependsOn: [P0-T10]
affects: [P0-T12, P1-T01, P1-T02, P1-T03, P2-T10, P4-T01, P4-T02, P5-T02]
knowledgeBase: [ADR-001, ADR-013, ROLE-CLIENT, ROLE-BARBER, ROLE-ADMIN, RULE-ADMIN-01, RULE-ONBOARD-01, RULE-ONBOARD-05]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, database, security]
```

**Context**

RLS is the access model (`ADR-001`), not a second layer behind the API. A missing policy leaks a client's home address to a barber who was never booked — a privacy breach under the Australian Privacy Act, and a physical safety problem before it is a legal one.

**Enable RLS on every table, without exception.** A table with RLS enabled and no policy denies everything, which is the correct failure mode: a feature that cannot read its own table gets noticed in an hour. A table with RLS off leaks silently for months.

The role comes from the verified JWT and the server's own lookup, never a claim the client can set.

**Scope**

`alter table ... enable row level security` on all 21 tables from `P0-T10`.

A security-definer helper that resolves the current user's role from `profiles`, used by every policy. Never read a role from JWT app metadata a client can influence.

Baseline policies per `KB §11`:

- **Client** — own `profiles`, `client_profiles`, `client_addresses`, own `booking_requests`, `bookings`, own `payments` in safe form, own `disputes`, own `reviews`.
- **Barber** — own `profiles`, `barber_profiles`, `barber_services`, own `available_now_sessions`, requests addressed to them, own `bookings`, own `barber_earnings`, own reviews.
- **Public barber data** — exposed through a view or a policy returning public columns only (`RULE-ONBOARD-05`). Never by a client selecting fewer columns.
- **Admin** — read access to operational tables, gated on the resolved admin role.
- **No table is broadly readable.** `payments`, `payout_batches`, `payout_batch_items`, `audit_logs`, `booking_status_history`, `barber_reliability_events` are not client- or barber-readable except where a rule says so.
- **`audit_logs` has no update or delete policy at all** (`ADR-013`). The absent policy is the enforcement.

This baseline is **read-only** for authenticated application users, including admins. There are no insert/update/delete policies: identity, role, verification, status, money and sensitive writes remain with authorised server handlers. Feature-specific non-sensitive write policies, if required, ship with their feature. Preserve P0-T10's append-only triggers and revoked `TRUNCATE`.

Use explicit read grants for the columns delivered by P0-T10, not a table-wide grant that silently exposes a later private column. `public_barber_profiles` is a read-only, security-barrier projection of barber IDs only: no public name/photo fields exist yet, and exact service-area coordinates are private. This is not discovery or a claim of Connect eligibility. Future profile fields require explicit publication in their owning migration.

`client_payments` is a read-only, security-barrier projection of the caller's own booking-linked payments: `id`, `booking_id`, `status`, `gross_cents`, `refunded_cents`, `created_at`, `updated_at`. Clients have no base-table payment read policy; provider/private fields added later cannot leak through a direct select or this explicit projection. Admin reads the base table through its role-gated policy.

Other non-admin baseline reads are exactly the lists above. Categories, booking services, notifications, reliability tables and payout internals stay deny-all for non-admins until their owning feature adds the required policy. Client addresses/contact are never exposed to barbers by this foundation; the accepted-active projection belongs to booking-view features once those fields/relationships exist.

**Contract examples — actual local PostgREST**

- Authenticated client A: `GET /rest/v1/bookings?id=eq.<own-booking-id>&select=*&limit=1` returns `200 [{...own booking...}]`; the same query for B's booking returns `200 []`.
- A: `GET /rest/v1/client_payments?booking_id=eq.<own-booking-id>&select=*&limit=1` returns only the seven safe columns above; B's payment returns `200 []`. Direct `GET /rest/v1/payments?select=*&limit=1` returns `200 []` for clients/barbers.
- Client/barber with a database profile: `GET /rest/v1/public_barber_profiles?id=eq.<barber-id>&select=*&limit=1` returns `200 [{"id":"<barber-id>"}]`, never service area or private fields. A missing profile is fail-closed; anonymous access is denied.
- Database-authorised admin: `GET /rest/v1/audit_logs?select=*&limit=1` can return operational rows. Client/barber A returns `200 []`, even with signed JWT user/app metadata claiming admin.
- Every authenticated role: direct `POST` of a structurally valid table row returns `403`, code `42501`; `PATCH`/`DELETE` with `Prefer: return=representation` return `200 []`, leaving rows unchanged, including own rows. Views grant SELECT only and reject all writes. Forged JWTs fail authentication with `401`.

A reusable test helper that runs a query as a given user and asserts denial.

**Acceptance criteria**

- [ ] RLS is enabled on all 21 tables — asserted by a query against `pg_tables`, not by inspection.
- [ ] Client A cannot read or write client B's profile, addresses, bookings, requests, payments, disputes or reviews — **verified at the API for every verb**.
- [ ] Barber A cannot read barber B's profile, services, sessions, bookings or earnings.
- [ ] A barber cannot read a booking request not addressed to them.
- [ ] A client cannot read any barber's private columns; public barber data comes only from the view or public-column policy.
- [ ] A non-admin cannot read `audit_logs`, `payout_batches`, `payout_batch_items` or `booking_status_history`.
- [ ] **No client can update or delete an `audit_logs` row** — no such policy exists.
- [ ] No policy reads a role from a client-settable JWT claim.
- [ ] A cross-user denial test helper exists and is reused by later tickets.
- [ ] Own-user and admin positive reads are proven alongside denials; no-profile, anonymous and forged-JWT callers fail closed, and signed metadata cannot elevate a role.
- [ ] All direct writes remain denied, even for own rows/admins; view writes and newly added private-column reads fail closed, with unchanged stored-row evidence.

**Tests** — real authenticated cross-user denial for every table/every verb plus own-user/admin positives, including HEAD count privacy and denied PUT/merge-upsert routes; raw projection field allowlists and base-table/embedding bypass attempts; signed user/app metadata privilege forgery, database role grant/revocation without JWT refresh, missing profiles, anon and invalid JWTs; denied own/admin writes and unchanged database snapshots; read-only view grants, private-column additions and preserved immutable evidence. Reuse local target/reset/Auth/HTTP tooling; keep Docker tests explicit, with commands/output in `docs/qa/P0-T11.md`. A UI-only denial does not count.

**Out of scope** — feature-specific policies, which ship with their feature; admin dashboard implementation (Phase 5).

**Sync notes** — every later ticket that adds a table adds its policies and its denial test. This ticket establishes the helper and the pattern they follow. `P0-T10` already enables RLS, revokes application `TRUNCATE`, and enforces append-only history/audit/reliability events. Preserve those guards; the core verifier now exercises own-user/admin positives and cross-user negatives through the reusable `scripts/db/api-test-helpers.mjs`. The role helper is private, not a public RPC: `P1-T02` can query its verified caller's own profile role, with RLS invoking that same database-backed resolver. New fields need deliberate column grants and public/safe projections. Any feature enabling direct writes must narrow writable columns before adding a policy; never let a profile form update role/verification or a booking form update status/money. `P0-T12` seeds with privileged local SQL, not by relaxing client policies. `P2-T10`/`P4-T01`/`P4-T02` must preserve raw embedding/contact/location boundaries; accepted-active contact exposure remains with its owning feature. Generated indexes update only through the reviewed main automation.

---

#### P0-T12 — Seed data for local development

```yaml
id: P0-T12
title: "Seed data for local development"
issueType: Task
owner: Tony
phase: 0
priority: Medium
jiraKey: TRIMR-21
dependsOn: [P0-D01, P0-T10, P0-T11]
affects: [P0-T17, P5-T01, P5-T04]
knowledgeBase: [ADR-001, ADR-008, ADR-009, ADR-010, ADR-013, RULE-SERVICE-05, RULE-PAY-11, ENUM-USER-ROLE, ENUM-VERIFICATION-STATUS, ENUM-BOOKING-TYPE, ENUM-BOOKING-STATUS, ENUM-REQUEST-STATUS, ENUM-PAYMENT-STATUS, ENUM-EARNING-STATUS, ENUM-PAYOUT-STATUS, ENUM-AVAIL-STATUS, ENUM-DISPUTE-STATUS, ENUM-RELIABILITY-LEVEL]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, database]
```

**Context**

Admin pages and mobile screens are built against seed data long before real bookings exist (`KB §6.3`). Seed data that only covers the happy path produces UIs that break on the first refund.

**This depends on `P0-D01`** — seeding service categories requires knowing which categories launch (`RULE-SERVICE-05`). Seeding invented categories means every screen is built against a catalogue that changes, and price bounds that do not exist.

**Scope**

User-confirmed foundation-only scope (Option A, 2026-10-08), consistent with P0-T10/P0-T11's Sync notes. Idempotent, re-runnable SQL under `supabase/seed/`, loaded by local `db:reset`, with name-derived deterministic UUIDs and fixed timestamps. A non-destructive `db:seed` applies the same committed file to the named local QuickTrimr database. Existing IDs are never updated or deleted, including immutable evidence; reset is how to restore modified fixtures.

Populate all 21 delivered tables: synthetic Auth/profile identities including an admin, two clients, and barbers spanning every verification/reliability level; address geography; five category identities explicitly mapped to the approved `RULE-SERVICE-05` slugs in the fixture source; barber services with in-bound example prices; every request, booking, payment, earning, payout, Available Now and dispute status; booking-service snapshots; a history row per booking; payout items; reviews; notifications; reliability events; and audit logs. Share enum tuples and SQL serialization with the existing verifiers. Amounts are illustrative snapshots of the documented worked example, not a second financial rules engine or defaults.

Geography is synthetic, clustered around one Sydney metro origin at varying offsets. A documented test-only radius query uses PostGIS and returns some but not all fixture barbers, with a bounded result. It does not implement discovery eligibility, precision or production radius rules.

Auth emails use `@example.com`; no passwords, provider IDs, credentials, real names, phones or street/unit addresses are committed. Seed Auth rows are relationship fixtures, not login-ready accounts. Tests obtain disposable, real local Auth sessions without committed passwords. No client policies, role assignment API, schema columns or provider integrations are added.

Explicitly deferred until their owning feature migrations: catalogue slug/name/order/bounds columns (`P1-T10`), profile/contact fields (`P1-T04`/`P1-T06`), address text (`P1-T05`), Connect IDs/capabilities/restrictions (`P1-T07`/`P1-T09`), and review content/visibility (`P4-T14`). Verification and reliability enum fixtures do not prove Stripe eligibility, restricted-Connect exclusion or hidden-review behaviour. Those tickets must extend the seed and its tests in the same feature PR.

**Acceptance criteria**

- [ ] Local `db:reset` loads the committed seed; a second `db:seed` changes no seeded row, count or timestamp, proven by a full application/Auth-fixture data fingerprint. A second clean reset reproduces that fingerprint.
- [ ] Exactly five category IDs map to the approved `RULE-SERVICE-05` slugs in the fixture source, and seeded service prices lie within those approved bounds. No absent catalogue fields are invented or claimed.
- [ ] **Every value of `ENUM-BOOKING-STATUS` has at least one booking.** A status with no seed row is a UI state nobody sees before production.
- [ ] Every value of `ENUM-PAYMENT-STATUS` and `ENUM-EARNING-STATUS` is represented, including `capture_failed` and `reversed`.
- [ ] Every verification, request, Available Now, payout, dispute and reliability enum value is represented; every delivered table has at least one row. No fixture claims to enforce future Connect/discovery/review behaviour.
- [ ] A bounded PostGIS radius query on clustered fixture geography returns both in-radius and out-of-radius cases; the live plan can use the existing GiST index.
- [ ] All Auth-fixture emails are synthetic `@example.com`; no committed passwords, tokens, real contact fields or provider identifiers. Geography is generated from documented synthetic offsets, not copied from customer data.
- [ ] UUIDs derive from stable case names, not enum order/randomness; timestamps are fixed. Regeneration and two resets preserve identities.
- [ ] RLS/column grants and append-only guards remain unchanged. Real local authenticated own/admin positive and cross-user read/write denial checks run on seeded rows; immutable records reject privileged mutation.
- [ ] Re-running the seed preserves an edited mutable fixture, an appended correction, and unrelated rows. A failed seed application rolls back atomically; seed commands reject target overrides.
- [ ] The seed is documented, including restoring fixtures, adding a case, verifier cleanup and the feature-owned deferred coverage.

**Tests** — credential-free deterministic generation/committed-SQL parity, enum coverage, approved catalogue mapping/bounds, FK/snapshot consistency and local-command safety; explicit Docker reset/reseed/reset full-data fingerprints, non-destructive rerun/atomic rollback, bounded PostGIS/plan evidence, real authenticated seeded-row RLS/API checks and immutable-evidence denials. Preserve and re-run core/RLS/replay checks; they use an explicit unseeded local reset and clean up disposable rows. Record per-criterion output in `docs/qa/P0-T12.md`.

**Out of scope** — production or staging data; performance-volume data; feature schema, APIs/UI, business transitions, Stripe calls, discovery eligibility and review moderation.

**Sync notes** — `P0-T17`/`P5-T01`/`P5-T04` consume stable IDs, core relationships and full status coverage only; rendered contact/catalogue/provider/review fields remain feature-owned. Adding an enum value requires a coherent seed case and tests, not automatically inventing its financial meaning. `P1-T04`/`P1-T05`/`P1-T06`/`P1-T07`/`P1-T09`/`P1-T10`/`P4-T14` extend the committed seed with their delivered fields and safe grants; preserve category IDs and existing evidence. Reruns insert missing IDs only, never repair evidence by mutation. P0-T10/P0-T11 verifiers explicitly reset without seed data so their isolated constraint/denial fixtures remain meaningful. No upstream product rule changes; generated indexes remain for the reviewed main automation.

---

#### P0-T13 — Expo mobile app shell

```yaml
id: P0-T13
title: "Expo mobile app shell"
issueType: Task
owner: Andrew
phase: 0
priority: Highest
jiraKey: TRIMR-22
dependsOn: [P0-T01]
affects: [P0-T14, P0-T15, P1-T01, P6-T01, P6-T10]
knowledgeBase: [ADR-003, ADR-007]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, mobile]
```

**Context**

One Expo app carries both journeys, role-switched (`KB §3.1`). The routing structure decided here determines whether "client" and "barber" are two coherent apps sharing a binary, or one app with role checks scattered through every screen.

**Scope**

Expo with TypeScript and Expo Router. Route groups: `(auth)` for unauthenticated, `(client)` and `(barber)` for the two authenticated journeys, and a shared `(modals)` group.

A root layout that routes on auth state and role, with a defined state for authenticated-but-onboarding-incomplete — a user who signed up and closed the app mid-onboarding is the common case, not the edge case.

Feature folder structure under `src/features` per `KB §7`.

Verify that `@quicktrimr/shared`, `@quicktrimr/validation` and `@quicktrimr/ui` all resolve inside the Expo bundler, which is the integration most likely to need Metro configuration.

**Acceptance criteria**

- [ ] The app runs on iOS simulator and Android emulator from a clean clone.
- [ ] Expo Router is configured with `(auth)`, `(client)`, `(barber)` and `(modals)` groups.
- [ ] The root layout routes on auth state and role, with placeholders behind each.
- [ ] An authenticated user with incomplete onboarding lands somewhere defined, not a blank screen.
- [ ] All four shared packages import and resolve through the Expo bundler.
- [ ] Feature folder structure matches `KB §7`.
- [ ] No feature implementation beyond placeholders.

**Tests** — a route-access matrix covering signed-out, incomplete-onboarding, client and barber
states; a structural test asserting every required route group exists and every shared workspace
package is imported; Android and iOS bundle exports; launch from a clean clone on both an iOS
simulator and Android emulator.

**Out of scope** — auth (`P1-T01`); UI primitives (`P0-T14`); state management (`P0-T15`); push (`P6-T01`).

**Sync notes** — every mobile ticket adds routes inside these groups.

---

#### P0-T14 — Shared mobile UI primitives

```yaml
id: P0-T14
title: "Shared mobile UI primitives"
issueType: Task
owner: Andrew
phase: 0
priority: High
jiraKey: TRIMR-23
dependsOn: [P0-T06, P0-T13]
affects: [P1-T04, P1-T06, P2-T05, P2-T09, P2-T11, P3-T05, P4-T01, P4-T10]
knowledgeBase: [ADR-007, ENUM-BOOKING-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, mobile]
```

**Context**

Every user-facing screen in this backlog requires loading, error and empty states (backlog §5). If those are not primitives, they are reimplemented per screen, inconsistently, and the empty state is the one that gets skipped.

`StatusBadge` matters more than it looks: booking status appears on at least eight screens across both journeys, and a status the badge does not know about must render as something rather than nothing.

**Scope**

In `packages/ui`, typed and composable: `Button` with loading and disabled states, `TextInput` with error display, `Screen` wrapper handling safe area and keyboard, `Card`, `Badge`, `StatusBadge` mapping every `ENUM-BOOKING-STATUS` value to a label and colour, `Avatar`, `LoadingState`, `EmptyState` taking a message and an optional action, `ErrorState` with a retry callback, `BottomSheet`, and `ConfirmDialog`.

`ConfirmDialog` supports a body that states a consequence, because `RULE-CANCEL-06` requires the financial outcome to be shown before a cancellation is confirmed.

A theme module for colour, spacing and typography — no hardcoded hex values in feature code.

An example screen or Storybook-equivalent demonstrating each.

**Acceptance criteria**

- [ ] Every primitive listed exists in `packages/ui`, typed, with no `any`.
- [ ] `Button` renders a loading state that is not tappable.
- [ ] `StatusBadge` maps **every** `ENUM-BOOKING-STATUS` value; an unknown value renders a defined fallback rather than crashing or rendering blank.
- [ ] `EmptyState` and `ErrorState` both take an action, and `ErrorState`'s retry is wired.
- [ ] `ConfirmDialog` supports a consequence body and a destructive variant.
- [ ] Theme values are centralised; no hex literal appears in a feature folder.
- [ ] An example surface demonstrates each primitive.

**Tests** — a render test per primitive; a test asserting `StatusBadge` covers every enum value, driven from the `packages/shared` tuple so adding a status fails the test until the badge handles it.

**Out of scope** — final branding; animation; admin components (`P0-T17`).

**Sync notes** — eight feature tickets compose these. A prop change ripples through all of them.

---

#### P0-T15 — Mobile state management foundations

```yaml
id: P0-T15
title: "Mobile state management foundations"
issueType: Task
owner: Andrew
phase: 0
priority: High
jiraKey: TRIMR-24
dependsOn: [P0-T07, P0-T13]
affects: [P2-T05, P2-T06, P2-T09, P4-T01, P4-T06]
knowledgeBase: [ADR-003]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, mobile]
```

**Context**

`ADR-003` splits state by kind, and the split only holds if the wiring makes the wrong choice inconvenient. The failure mode it prevents is real: booking status copied into a Zustand store, then rendered from there after the server has already moved on — a client looking at a stale "pending" for a booking that was accepted two minutes ago.

**Scope**

TanStack Query provider with deliberate defaults: retry policy, stale time, and refetch-on-focus set with booking data in mind. A booking screen that does not refresh on focus shows a stale status; one that refetches aggressively burns battery and quota.

A query-key factory in one module, so invalidation after a mutation is a call rather than a guess at a key someone typed elsewhere.

A typed mutation helper that calls an Edge Function, parses the response with the `P0-T07` schema, and surfaces the shared error envelope — so every screen handles errors the same way.

Zustand store pattern with an example booking-draft store: selected barber, service, address, booking mode. Draft state, not server state.

React Hook Form with the Zod resolver, demonstrated on one real form using a `packages/validation` schema.

`docs/architecture/state.md` stating the rule plainly: **server truth is never mirrored into Zustand.**

**Acceptance criteria**

- [ ] TanStack Query provider is configured with documented, deliberate defaults.
- [ ] A query-key factory exists and is the only place keys are constructed.
- [ ] A typed Edge Function mutation helper parses responses with a shared schema and surfaces the shared error shape.
- [ ] An example booking-draft Zustand store exists holding only draft state.
- [ ] React Hook Form with Zod resolver works on a real form using a shared schema.
- [ ] No Redux.
- [ ] `docs/architecture/state.md` documents the TanStack-versus-Zustand rule and the no-mirroring prohibition.

**Tests** — the mutation helper returning a typed error on a `422`; the query-key factory producing stable keys.

**Out of scope** — feature stores and queries, which ship with their features.

**Sync notes** — five tickets use the key factory and mutation helper.

---

#### P0-T16 — Next.js admin dashboard shell

```yaml
id: P0-T16
title: "Next.js admin dashboard shell"
issueType: Task
owner: Andrew
phase: 0
priority: Highest
jiraKey: TRIMR-25
dependsOn: [P0-T01]
affects: [P0-T17, P1-T02, P5-T01]
knowledgeBase: [ADR-007, RULE-ADMIN-01]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, admin]
```

**Context**

Admin is web-only (`KB §3.2`) and is the most sensitive surface in QuickTrimr: it can refund money, resolve disputes and override booking statuses.

The structural decision made here is that **admin data is fetched server-side after the role is verified** (`RULE-ADMIN-01`). A client-side fetch that a guard hides is not access control — the data has already crossed the network to a browser that was never entitled to it.

**Scope**

Next.js App Router with TypeScript, Tailwind and shadcn/ui.

Route structure with an `(admin)` group behind a layout that verifies the admin role **server-side** before rendering or fetching. A placeholder guard now; `P1-T02` makes it real.

Server component by default. A client component requires a reason — interactivity — not convenience.

Verify shared package resolution through the Next bundler.

Vercel deployment configuration, without deploying.

**Acceptance criteria**

- [ ] The admin app runs locally from a clean clone.
- [ ] Tailwind and shadcn/ui are configured and render a component.
- [ ] An `(admin)` route group exists behind a layout that checks the role server-side.
- [ ] **No admin data is fetched before the role check resolves** — verified by inspecting the network on an unauthorised load, which must contain no operational data.
- [ ] Shared packages resolve through the Next bundler.
- [ ] Server components are the default; any client component is justified in a comment.
- [ ] Vercel configuration exists.

**Tests**

- Clean install, typecheck, lint and production build; serve the built app locally.
- Guard unit tests: deny missing sessions and each non-admin role; allow only the server-resolved admin role; never continue rendering while verification is pending or fails.
- Direct HTTP and React Server Component requests, including forged role headers/cookies/query parameters, expose no protected content or operational data.
- Browser test of the public access screen and denied dashboard navigation; Tailwind styling and shadcn button render. Loading, error/retry and protected empty states have component tests.
- Shared-package imports execute through the Next bundler; server/client boundaries and Vercel configuration have regression checks.

**Out of scope** — real auth (`P1-T02`); admin components (`P0-T17`); any data screen (Phase 5).

**Sync notes** — every Phase 5 ticket mounts inside this group and inherits its guard. Next layouts and nested pages can render independently: `P0-T17`, `P1-T02` and `P5-T01` must also call the server-only guard at every protected page, data loader and action boundary before fetching. `P1-T02` replaces the deny-all session resolver with verified identity and a database role lookup; this shell has no authentication bypass.

---

#### P0-T17 — Admin layout and shared admin components

```yaml
id: P0-T17
title: "Admin layout and shared admin components"
issueType: Task
owner: Tony
phase: 0
priority: High
jiraKey: TRIMR-26
dependsOn: [P0-T06, P0-T12, P0-T16]
affects: [P5-T01, P5-T02, P5-T03, P5-T04, P5-T06, P5-T09, P5-T11, P5-T12]
knowledgeBase: [ADR-007, ADR-009, ADR-013, RULE-ADMIN-01, RULE-ADMIN-04, ENUM-BOOKING-STATUS, ENUM-PAYMENT-STATUS, ENUM-EARNING-STATUS, ENUM-PAYOUT-STATUS, ENUM-DISPUTE-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, admin]
```

**Context**

Eight Phase 5 tickets are list-and-detail screens over different entities. Built as primitives once, they are consistent and each screen is a day; built per screen, they are eight different tables with eight pagination bugs.

`ConfirmDialog` here carries real weight: it is what stands between an admin and an irreversible refund. `RULE-ADMIN-02` and `RULE-DISPUTE-04` both require a recorded reason, so the dialog must be able to demand one.

**Scope**

User-confirmed Option A (2026-10-08): presentation foundation and controlled server-table contracts, not real auth/data integration. Build sidebar/header/content compositions, accepting the identity returned by the server guard. Integrate the shell behind `requireAdmin()`; keep `readAdminSession()` deny-all in development and production. Positive interactive browser evidence uses a separate loopback-only fixture harness outside Next routes, never a preview session, public operational page or runtime auth bypass. Real signed-in-app evidence belongs to `P1-T02`.

Components: `DataTable` wrapping TanStack Table with server-side pagination, sorting and filtering — never client-side over a full fetch (`RULE-ADMIN-04`); `StatusBadge` covering booking, payment, earning, payout and dispute statuses; `PageHeader`; `DetailPanel`; `ConfirmDialog` supporting a **required reason field** and a financial-impact summary; `LoadingState`; `EmptyState`; `ErrorState`; and a `Money` component rendering integer cents in a consistent format.

The `Money` component is the only place cents become a displayed string. A number formatted ad hoc in one screen and differently in another is how an admin reads $4.50 as $450.

Use `P0-T12`'s current synthetic seed source in the isolated harness. Do not invent absent contact/catalogue/Connect/review fields. The harness serves only an explicitly projected fixture page and filtered row count; it cannot read `.env`, query a real database or accept a target URL. It is not shipped as a production app route. Capture responsive screenshots and real browser interactions. Fixture HTTP paging/sorting/filtering proves the component protocol, not Phase 5's eventual indexed/authenticated production queries.

**Component contract examples**

- `DataTable`: controlled `query = { pagination: { pageIndex: 0, pageSize: 5 }, sorting: [{ id: 'status', desc: false }], columnFilters: [] }`; caller supplies **one page** of rows, its filtered `rowCount`, column definitions and stable row IDs. Next emits `pageIndex: 1`; sorting/filtering emits page zero. Manual pagination/sorting/filtering stay enabled; no client row transformations. Loading/error/empty states do not display stale rows. The owning server loader must independently verify admin, validate/allowlist query fields, bound its DB query, and supply the filtered count.
- `ConfirmDialog`: `open`, `title`, consequence/financial-impact content, `requireReason`, `onCancel`, and async `onConfirm({ reason })`. Whitespace-only required reasons cannot submit. One pending submission disables repeat/cancel/escape; rejection displays a safe retry state without error internals. Only the reason is emitted, not a client-derived amount/status/permission. Server actions later revalidate reason, role, amount/idempotency and append audit/history; this dialog is not their enforcement.
- `Money`: branded integer AUD cents, e.g. `4501 → A$45.01`, `-1 → -A$0.01`; no fractional-cent input or floating-point money arithmetic. Share a native-free formatter and status presentation metadata through `packages/ui`, with web adapters in the admin component folder and unchanged native component APIs.

**Acceptance criteria**

- [ ] Shell/sidebar/header/content render in server-resolved admin unit fixtures and the isolated browser harness. Actual protected HTML/RSC requests remain denied before shell/data render, including forged admin claims.
- [ ] `DataTable` is manually controlled for pagination/sort/filter; browser requests obtain one projected fixture page and filtered count from the harness server, never the full dataset. State changes/reset-to-first-page and terminal-page controls are tested; production integration remains Phase 5.
- [ ] `StatusBadge` covers every value of every status enum it is used with, with a defined unknown fallback.
- [ ] `ConfirmDialog` can require a reason and block confirmation until it is provided.
- [ ] `ConfirmDialog` can display a financial-impact summary.
- [ ] `Money` renders integer cents consistently and is the only formatter used.
- [ ] Every component renders correctly against seed data, including empty and error cases.
- [ ] No duplicate table or badge implementation exists outside `packages/ui` or the admin component folder.
- [ ] Confirmation blocks whitespace-only required reasons and duplicate pending submissions; rejection/retry, keyboard focus/escape and cancellation are tested. No business action/provider call is performed.
- [ ] Docs specify component contracts, independent server guards, fixture isolation, extension points and deferred real auth/data evidence.

**Tests** — a render test per component; shared-tuple badge coverage for all five enum families and safe unknown/prototype fallbacks; exact integer money formatting (zero/whole dollar/cent remainder/negative/safe-integer limits; reject fractions/non-finite values); controlled table state/no client transformations/terminal/loading/error/empty cases; async reason/duplicate/rejection/focus/cancel dialog cases; isolated fixture browser paging/filter/sort/confirmation/responsive screenshots. Preserve actual Next HTML/RSC/forged-role/no-operational-network denial tests. Build/typecheck/lint/test/format/client-env/graph checks and the advisory audit; evidence in `docs/qa/P0-T17.md`.

**Out of scope** — real data integration (Phase 5); admin auth (`P1-T02`); production query endpoints, business mutations, audit/history writers, Stripe/refund/payout calls, schema/RLS changes or deployments.

**Sync notes** — P5-T01/T02/T03/T04/T06/T09/T11/T12 consume these controlled presentation contracts; their loaders/actions independently call `requireAdmin()` before data work. They own query validation/bounds/allowlists/index plans, cancellation/refresh/stale-request handling and real auth/API denial, not this fixture harness. P1-T02 replaces the deny-all resolver and proves the signed-in app; no production path imports fixture identities/data/server code. Shared presentation preserves the native booking badge API; currency formatting is single-source. Generated sections remain for the reviewed main automation.

---

#### P0-T18 — Provision Stripe test mode and Connect

```yaml
id: P0-T18
title: "Provision Stripe test mode and Connect"
issueType: Task
owner: Tony
phase: 0
priority: Highest
jiraKey: TRIMR-27
dependsOn: [P0-D05, P0-T03]
affects: [P0-T20, P1-T07, P1-T09, P3-T01, P3-T03, P3-T11, P6-T09, P6-T11]
knowledgeBase: [ADR-006, RULE-OPS-PROVIDER-OWNERSHIP, RULE-OPS-DEV-PLACEHOLDERS, RULE-OPS-GOOGLE-DEV-DEFERRAL, RULE-OPS-STRIPE-SANDBOX-ACK, RULE-OPS-STRIPE-TEST-ONBOARDING, RULE-PAY-07, RULE-PAY-10, RULE-PAY-12, RULE-PAY-13, RULE-ONBOARD-04, RULE-EARN-05, RULE-EARN-07, CFG-AVAIL-EXPIRY-MIN, CFG-SCHED-EXPIRY-HOURS, CFG-DEV-PROVIDER-URLS]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, stripe, security]
```

**Context**

Downstream Stripe tickets assume a test account with Connect enabled and demonstrated payout controls. This ticket originally also owned Google Maps provisioning; the approved split below preserves that work in a separate gated follow-up.

Stripe Connect requires platform settings and a completed platform profile. Discovering missing setup on the morning someone starts `P1-T07` costs a day.

The customer account is `joel@quicktrimr.com` (`RULE-OPS-PROVIDER-OWNERSHIP`). Andrew reported creating both provider accounts on 2026-10-14. Preflight reached the shared Stripe test-mode overview; the subsequently connected Stripe integration also exposes a separate customer sandbox with two existing, disabled sample connected accounts. Google Cloud's new-project form is under the correct email. These observations do not discharge the provisioning criteria. Andrew approved A$100 monthly, alerts to Joel and development placeholders (`RULE-OPS-DEV-PLACEHOLDERS` and the cited development config), then explicitly approved implementation of the Stripe sandbox design (`RULE-PAY-12`). Google configuration was initially paused by `TBC-GOOGLE-DEV-LIMITS`; the subsequent concrete approval below resolves that decision, not the provider evidence requirements. See `docs/qa/P0-T18.md`.

Subsequent provider inspection exposed `TBC-STRIPE-RADAR-PLAN`: the sandbox acknowledgement required for new platform-liable accounts discloses an additional Radar Pro plan. Andrew explicitly approved submitting the reviewed sandbox acknowledgement on 2026-10-15, recorded as `RULE-OPS-STRIPE-SANDBOX-ACK`; the TBC is resolved in place. Apply and verify that acknowledgement, then continue sandbox Connect provisioning under `RULE-PAY-12`. No live plan or production legal acceptance is authorized. On 2026-10-20 Andrew approved the concrete Google alert/quota policy in `CFG-GOOGLE-DEV-ALERT-THRESHOLDS` and `CFG-GOOGLE-DEV-QUOTAS`, resolving `TBC-GOOGLE-DEV-LIMITS` in place. Google provisioning can now proceed; unsupported or non-editable limits must be reported rather than substituted. This decision does not claim provider configuration is complete or approve a hard spending cap.

Later on 2026-10-20 Andrew explicitly approved deferring Google billing and remaining provider verification to `P0-T20` (`RULE-OPS-GOOGLE-DEV-DEFERRAL`). **QuickTrimr Development** / `quicktrimr-dev` exists under the customer account; its Billing page reports no linked billing account. Keep that project unbilled and hand it off without claiming APIs, keys, quotas or budgets are configured. This scope change removes no Stripe criterion: secure bank correction and durable prevention of bypass payouts remain required here. The genuine capture-failure fixture is **not obtainable** — `RULE-PAY-13` records that Stripe publishes no such test method and moves that proof to `P3-T02`/`P6-T07`.

**Scope**

**Stripe test mode:**

- Implement `RULE-PAY-12` in the customer sandbox: Express Dashboard, Stripe-hosted onboarding, separate charges/transfers, platform-paid fees and QuickTrimr negative-balance responsibility. Record explicit account fields and API-version mapping; a legacy type label alone is insufficient. Preserve `RULE-ONBOARD-04`'s charges/payouts eligibility gate when assessing current APIs. Demonstrate platform-controlled bank payouts compatible with the Monday run, platform-borne standard Connect/payout fees, separate transfer/payout identities and connected-account webhook delivery. Independent automatic payouts or on-demand controls must not bypass the approved policy. Record applicable settlement/minimum/holding constraints and secure bank-detail correction; stop if the actual configuration cannot support the policy, rather than silently changing it. No live configuration or production legal acceptance.
- Apply the approved sandbox provider acknowledgement from `RULE-OPS-STRIPE-SANDBOX-ACK` before new account provisioning and record saved-state evidence. Do not change the approved responsibilities, bypass the provider gate or accept a live plan/production agreement.
- Complete the synthetic Express fixture's separate hosted test onboarding under Andrew's approval in `RULE-OPS-STRIPE-TEST-ONBOARDING`, using only Stripe test data. Verify account eligibility and callback delivery rather than treating form submission as success; no live mode or real person/bank details.
- Confirm manual-capture PaymentIntents are available, since `ADR-006` depends on them.
- Configure the Connect onboarding branding and development return/refresh URLs from `CFG-DEV-PROVIDER-URLS`. Placeholder permission is not proof that the local callback routes work; demonstrate them through the verification probe without implementing production onboarding.
- Create a webhook endpoint for local development and note the signing secret handling (`RULE-PAY-07`).
- Record which test cards exercise which failure: successful auth and a card requiring authentication. **Capture-time failure has no Stripe test card** — Tony confirmed on 2026-11-13 that every documented fixture declines at authorisation, fails at refund or raises a dispute, so `RULE-PAY-13` moves that proof to a simulated provider error in `P3-T02` and `P6-T07`. Record the finding and its sources here; do not substitute an authorisation decline.
- **Confirm the authorisation hold period on the account for supported payment methods.** It must cover the pending-request window through acceptance under `ADR-006`. Capture occurs on acceptance, so the appointment date and maximum booking horizon do not extend this hold.

**Google handoff only:**

- Record the existing customer-owned development project's name, ID and observed unbilled state, with redacted evidence. Remaining billing, API enablement, four restricted keys, quota/budget configuration and provider usage tests belong to `P0-T20`. No billing details or terms are entered as part of this ticket.

Record every variable name in `P0-T03`'s `.env.example`. **No key value is committed** — this ticket produces documentation and configuration, not secrets in the repo.

**Acceptance criteria**

- [ ] Customer-owned Stripe test-mode account exists with Connect enabled and its approved account configuration, charge flow and responsibilities recorded with reasoning.
- [ ] Test-mode evidence demonstrates the `RULE-EARN-07` payout controls and fee responsibility, distinguishes transfer funding from bank payout, and records applicable provider limits plus the bank-detail correction path without committing secrets or bank details.
- [ ] A manual-capture PaymentIntent can be created and captured in test mode, demonstrated.
- [ ] The **authorisation hold period is recorded** in `docs/architecture/` and checked against the configured pending-request windows. Any mismatch is raised before payment integration; it is not solved by changing the appointment horizon.
- [ ] Connect onboarding return and refresh URLs are configured.
- [ ] A test webhook endpoint receives a signed event locally, with signature verification demonstrated.
- [ ] Test cards for success and authentication-required are documented, **and the absence of any capture-failure test card is recorded with its Stripe documentation sources** (`RULE-PAY-13`), with that proof reassigned to `P3-T02`/`P6-T07` rather than left open here.
- [ ] The customer-owned Google development project's identity and observed unbilled state are recorded with evidence; all remaining Google provider work is tracked in `P0-T20` with explicit consumer dependencies, not marked completed here.
- [ ] Every variable name appears in `.env.example`; **no key value is committed anywhere.**

**Tests** — actual Stripe test-mode evidence per criterion, including duplicate manual-capture calls producing one charge, supported-method authorisation deadlines covering both configured pending windows, the approved payout/fee/loss configuration and separate transfer/bank-payout references. Exercise success and authentication-required test methods without recording card or bank numbers; record the capture-failure fixture finding and its sources per `RULE-PAY-13` instead of inducing one. Prove a signed event reaches the local verification probe, an invalid signature is rejected and duplicate delivery has no duplicate effect; production business webhook handlers remain Phase 3. Check the Google project-identity/unbilled handoff and graph dependencies on `P0-T20`, not deferred API/key/budget success. Check template coverage and the client environment boundary without printing credentials. Documentation, mocks and successful graph checks do not replace provider evidence.

**Out of scope** — remaining Google development provisioning and verification (`P0-T20`); implementing Connect onboarding (`P1-T07`); payment code (Phase 3); live mode (`P6-T11`); staging projects (`P6-T09`).

**Sync notes** — preserve `P0-T03`'s variable names and the local Connect callback contract. P1-T07 and P3-T01/P3-T03/P3-T11 consume the approved sandbox design only after its provider proof; P6-T11 still needs customer confirmation for live financial responsibility. The authorisation hold period informs `P3-T01`, `P3-T02` and `P3-T06`; `P0-D08`'s maximum booking horizon is an operational limit on advance capture. Google consumers now wait on `P0-T20`, not this ticket: P2-T07 (map) and P4-T05 (Routes). P1-T05 uses an independently licensed address source under `RULE-ADDRESS-01`. P2-T04 is a PostGIS query and needs no Google setup. P6-T09/P6-T11 retain the Stripe prerequisite and add P0-T20; they still establish their own staging/release identities and quotas. P0-T20 may proceed independently of remaining Stripe checks using the documented project handoff. Generated sections 8/9 remain for the reviewed automation on main.

---

#### P0-T19 — Rename the product and repository to QuickTrimr

```yaml
id: P0-T19
title: "Rename the product and repository to QuickTrimr"
issueType: Task
owner: Andrew
phase: 0
priority: Highest
jiraKey: TRIMR-28
dependsOn: []
affects: []
knowledgeBase: [ADR-014]
blockedByTbc: []
labels: [quicktrimr, phase-0, foundation, product]
```

**Context**

The customer changed the product from its former name to QuickTrimr before implementation began. The
repository, source-of-truth documents, automation, package namespace, agent instructions and Jira
projection must agree before more tickets are created or implementation starts.

Jira is the one deliberate exception to a blind string replacement: the existing project key
`TRIMR` and issue keys such as `TRIMR-21` are stable external identifiers. Recreating issues to
change those keys would lose history and create duplicates.

**Scope**

Rename the canonical documents, product copy, GitHub repository, repo layout examples, package
scope, skills, labels, Jira epic summaries, and sync metadata to QuickTrimr. Update local Git remotes
after the GitHub repository rename. Update existing Jira issues in place and migrate legacy sync
metadata without forcing duplicate issue creation.

**Acceptance criteria**

- [ ] The knowledge base records QuickTrimr as the product name under `ADR-014`.
- [ ] Canonical document filenames and every internal reference use `QUICKTRIMR_*`.
- [ ] The GitHub repository is `TetriasTech/QuickTrimr`, and the local `origin` points to it.
- [ ] New package names use `@quicktrimr/*`, the repo layout uses `quicktrimr/`, and labels use `quicktrimr`.
- [ ] The Jira project key and every existing `TRIMR-*` issue key remain unchanged.
- [ ] The Jira project display name, epic summaries, issue content, and labels use QuickTrimr.
- [ ] Existing Jira tickets are updated in place; no existing ticket is recreated or duplicated.
- [ ] Repository search finds no stale former-brand use outside documented stable Jira identifiers and legacy migration compatibility.
- [ ] `node scripts/jira/generate-indexes.mjs --check` passes.
- [ ] Phase 0 create and update dry runs are reviewed before any Jira write.

**Tests** — ticket-graph validation; Phase 0 create dry run; Phase 0 update dry run with Jira credentials; repository-wide stale-brand search; Git remote verification.

**Out of scope** — changing the Jira project key or existing issue keys; implementing the mobile app, admin dashboard, backend, or Wix site.

**Sync notes** — this ticket changes the projection text for every existing Jira ticket. Run the
Phase 0 update in place before creating later phases, then update each later phase as it is created.

---
#### P0-T20 — Enable Google development billing and verify Maps services

```yaml
id: P0-T20
title: "Enable Google development billing and verify Maps services"
issueType: Task
owner: Tony
phase: 0
priority: High
jiraKey: TRIMR-29
dependsOn: [P0-T03]
affects: [P2-T07, P4-T05, P6-T09, P6-T11]
knowledgeBase: [ADR-008, RULE-OPS-PROVIDER-OWNERSHIP, RULE-OPS-DEV-PLACEHOLDERS, RULE-OPS-GOOGLE-DEV-DEFERRAL, RULE-ETA-02, CFG-GOOGLE-DEV-BUDGET, CFG-GOOGLE-DEV-ALERT-EMAIL, CFG-GOOGLE-DEV-ALERT-THRESHOLDS, CFG-GOOGLE-DEV-QUOTAS, CFG-DEV-MOBILE-IDENTIFIERS, CFG-DEV-PROVIDER-URLS]
blockedByTbc: [TBC-GOOGLE-DEV-NATIVE-IOS-QUOTAS]
labels: [quicktrimr, phase-0, foundation, maps, security, billing]
```

**Context**

Andrew approved this split from P0-T18 / TRIMR-27 on 2026-10-20 (`RULE-OPS-GOOGLE-DEV-DEFERRAL`). The customer-owned **QuickTrimr Development** project, ID **`quicktrimr-dev`**, already exists under `joel@quicktrimr.com`. Its Billing page was observed to have no linked billing account. API enablement, four restricted keys, applied quotas and saved budget alerts have not been verified. See `docs/qa/P0-T18.md` and its Google evidence; do not recreate the project or treat the approved policy as applied settings.

This is deferred foundation work, not permission to ship mocked Google integrations. It must close before P2-T07 map rendering or P4-T05 ETA starts. P1-T05 address lookup uses its own independently licensed source under `RULE-ADDRESS-01`. Unrelated tickets may proceed only when their own readiness gates pass. It does not depend on unfinished Stripe checks in P0-T18.

**Scope**

- Confirm the customer account and exact existing project before any configuration. When this ticket is picked up, ask the customer to link/create its billing account, enter payment details directly with Google and personally accept billing terms. Keep payment details out of chat, logs and source control. Record billing-enabled state and currency only; do not record payment/profile fields. Stop if the billing currency cannot support the approved AUD policy rather than converting it silently.
- Enable Maps SDK for Android, Maps SDK for iOS, Maps JavaScript API, Places API (New) and Routes API for the development project as required by P0-T03's environment contract.
- Provision **four separate keys across two trust tiers**: Android package/actual development signing SHA-1 restricted to Maps SDK for Android; iOS bundle ID restricted to Maps SDK for iOS; browser referrers restricted to Maps JavaScript API; backend key API-restricted to Places/Routes for Edge Functions only (`ADR-008`, `RULE-ETA-02`). Apply server IP restrictions only with verified stable egress. No shared cross-platform client key, placeholder fingerprint or Places/Routes call from the client.
- Use `CFG-DEV-MOBILE-IDENTIFIERS` and `CFG-DEV-PROVIDER-URLS` for development restrictions and make the selected development app/probe match before testing. P0-T03 owns the variable names and public/server-only contract; populate only ignored local env/approved secret storage, never commit credentials.
- Read back the approved existing project-wide Maps JavaScript, Places (New), Routes and native SDK limits from `CFG-GOOGLE-DEV-QUOTAS` without changing them. Record each actual metric, scope and effective limit. If a metric or value differs from the observed limits explicitly approved for this project, stop and report it; do not substitute another limit.
- Configure the project-scoped monthly AUD budget from `CFG-GOOGLE-DEV-BUDGET`, recipient `CFG-GOOGLE-DEV-ALERT-EMAIL` and exact thresholds `CFG-GOOGLE-DEV-ALERT-THRESHOLDS`. Verify saved settings and recipient configuration without generating spend just to trigger an alert. Budgets and rate limits do not guarantee a spending cap.
- Deliver redacted operator documentation and actual allowed/rejected usage evidence in `docs/architecture/` and `docs/qa/P0-T20.md`. These are disposable verification probes, not production Places, discovery, map or ETA features.

**Contract example** — consumes P0-T03's existing environment contract; no new application API. Android/iOS/browser keys may reach only their matching Maps client; the backend Places/Routes key stays in Edge Functions. A matching development app/referrer and allowed API succeeds; a different app identity/referrer or disallowed API is rejected by Google. Record response status/error category without credential-bearing URLs, headers, payloads, address or location data.

**Acceptance criteria**

- [ ] The exact customer-owned `quicktrimr-dev` project is linked to customer-managed billing; enabled state and AUD billing/budget currency are evidenced without payment/profile data.
- [ ] All five required SDK/API services are enabled, evidenced against the selected project.
- [ ] Four separate Android, iOS, browser and backend keys have saved application/API restrictions matching P0-T03; the Android restriction uses the actual selected signing SHA-1.
- [ ] Each key's permitted usage succeeds and mismatched identity/referrer or disallowed API usage is rejected, using actual provider responses/builds rather than mocks.
- [ ] Places/Routes use only the backend key from a server probe; client-env and bundle inspection show no backend key in mobile/admin output, and no credential value is committed.
- [ ] Every quota in `CFG-GOOGLE-DEV-QUOTAS` has effective metric/scope/limit evidence matching the unchanged project-specific defaults Andrew approved, including the adjustable iOS native defaults.
- [ ] The saved monthly budget matches `CFG-GOOGLE-DEV-BUDGET`, is scoped only to this project, and contains every approved actual/forecast threshold and Joel as recipient. Documentation states it is alerts-only, not a hard spending cap.
- [ ] `docs/qa/P0-T20.md` maps each criterion to redacted provider evidence and reproducible checks; no billing terms are accepted or payment details entered by the agent.

**Tests** — actual project/billing/service state; positive and negative restriction checks for all four keys, including matching native development builds and real signing identity; backend-only Places/Routes calls; client-env/bundle secret-boundary checks; saved quota/budget/recipient inspection; environment-template coverage; non-disclosing secret scan; graph validation proving the first Google consumers depend on this ticket. Automated mocks or a project-exists screenshot alone do not discharge provider criteria.

**Out of scope** — Stripe setup/checks (`P0-T18`); production address, Maps or ETA feature implementation (`P1-T05`, `P2-T07`, `P4-T05`); staging/release identities, keys, budgets or live activation (`P6-T09`, `P6-T11`); agent entry of payment details or acceptance of billing terms.

**Sync notes** — retain P0-T03's variable names and trust tiers. P2-T07 and P4-T05 directly depend on this evidence; P2-T04 remains PostGIS-only and does not need a Google prerequisite. P6-T09/P6-T11 depend on both provider foundations but must obtain their own staging/production quota and billing approval. Do not mark P0-T18 Done to create this ticket, or mark this ticket Done from approved policy alone. Generated sections 8/9 are left to reviewed automation on main.

---

## Phase 1 — Auth, Profiles, Onboarding & Services

**Goal:** a barber can be created, Connect-verified, priced and made discoverable; a client can sign up and save an address. No bookings yet.

**Ownership:** Andrew owns all Phase 1 work under `RULE-DEV-PHASE1-OWNERSHIP`. Readiness and delivery requirements are unchanged.

**Gate:** a barber exists end to end — profile, photo, service area, services with prices, Stripe Connect satisfied — and a client exists with a saved address. Until both are true, Phase 2 has nothing to search for.

---

#### P1-T01 — Client and barber authentication

```yaml
id: P1-T01
title: "Client and barber authentication"
issueType: Story
owner: Andrew
phase: 1
priority: Highest
jiraKey: TRIMR-31
dependsOn: [P0-T11, P0-T13, P0-T14, P0-T15, P1-T03]
affects: [P1-T04, P1-T06, P6-T01]
knowledgeBase: [ADR-001, ROLE-CLIENT, ROLE-BARBER, RULE-ONBOARD-01, RULE-DEV-PROFILE-FIRST, RULE-ONBOARD-PRIVACY, RULE-ONBOARD-TERMS]
blockedByTbc: []
labels: [quicktrimr, phase-1, mobile, security]
```

**Context**

The entry point for both journeys. The decision that shapes everything downstream is **when and how a role is chosen**, because a user who picks "barber" and abandons onboarding must not be stuck, and a user must not be able to become a barber by editing a request.

`RULE-ONBOARD-01` — the profile row is created server-side from the verified JWT (`P1-T03`), never by the mobile app inserting into `profiles`. This ticket owns the auth surface; the profile row is `P1-T03`'s.

**Scope**

Sign up with email and password, log in, log out, and password reset, using Supabase Auth in `apps/mobile`.

Role selection at signup — client or barber — passed to `P1-T03`, which validates it against the allowed set server-side.

Provide the privacy collection notice before the email and password form, with the full notice available in Profile (`RULE-ONBOARD-PRIVACY`). After successful signup and email confirmation, both roles accept the versioned Terms & Conditions on their first authenticated screen before profile creation. The server stores the first acceptance for that account and version (`RULE-ONBOARD-TERMS`).

Session persistence across app restarts using secure storage. A session token in plain `AsyncStorage` is a token any other process on a rooted device can read.

Routing on auth state and role into the `(client)` / `(barber)` groups from `P0-T13`, including incomplete onboarding. Ordinary sign-in opens Discover first for a customer with completed onboarding.

Errors that are safe and useful: wrong password and unknown email must not be distinguishable, because a distinguishable response enumerates who has an account.

**Contract example** — sign-in failure surfaces

```jsonc
// invalid credentials — identical response for wrong password and unknown email
{ "error": "invalid_credentials" }

// email not confirmed
{ "error": "email_not_confirmed" }

// rate limited
{ "error": "too_many_attempts", "retryAfterSeconds": 60 }
```

**Acceptance criteria**

- [ ] A user can sign up as a client or as a barber, log in, and log out.
- [ ] Session persists across app restart and is stored in secure storage, not plain async storage.
- [ ] The app routes to `(client)` or `(barber)` by role, and to an onboarding route when the profile is incomplete.
- [ ] **A wrong password and an unknown email produce an identical response** — no account enumeration.
- [ ] Repeated failed attempts are rate limited with a safe message.
- [ ] Password reset works end to end.
- [ ] Loading states cover the auth check on cold start; the app never flashes a signed-out screen for a signed-in user.
- [ ] No auth secret appears in the bundle.
- [ ] A user cannot set their own role by modifying a request — role is validated server-side in `P1-T03`.

**Tests** — identical response for wrong-password versus unknown-email; session survives a restart; routing for each of client, barber, and incomplete-onboarding; a crafted request attempting to self-assign `admin` is rejected.

**Out of scope** — the profile row itself (`P1-T03`); profile completion forms (`P1-T04`, `P1-T06`); admin auth (`P1-T02`); social login; push registration (`P6-T01`).

**Sync notes** — `P1-T03` receives the role this screen collects. `P6-T01` registers a push token against the session established here.

---

#### P1-T02 — Admin authentication and route guard

```yaml
id: P1-T02
title: "Admin authentication and route guard"
issueType: Story
owner: Andrew
phase: 1
priority: Highest
jiraKey: TRIMR-32
dependsOn: [P0-T11, P0-T16]
affects: [P5-T01, P5-T02, P5-T03, P5-T04, P5-T06, P5-T09, P5-T11, P5-T12, P5-T13]
knowledgeBase: [ROLE-ADMIN, RULE-ADMIN-01, ADR-013, CFG-ADMIN-SESSION-HOURS]
blockedByTbc: [TBC-ADMIN-SESSION-LIFETIME]
labels: [quicktrimr, phase-1, admin, security]
```

**Context**

Every Phase 5 ticket sits behind this guard. It is the single point where "admin" is decided, and it must be decided from the database, server-side, on every request.

The failure this prevents: a guard implemented client-side, where the browser has already received the booking list before deciding not to render it. Nine tickets inherit whichever way this is built.

**Scope**

Admin login in `apps/admin` using Supabase Auth against the same `profiles` table, with the role resolved by the security-definer helper from `P0-T11`.

A server-side guard in the `(admin)` layout that resolves the role **before** any data is fetched or rendered. Reusable, so a Phase 5 screen cannot accidentally opt out.

An unauthorised visitor gets a redirect or a safe error, never a partial render and never an error revealing whether the account exists.

Admin sign-in and sign-out write audit logs (`ADR-013`) — who accessed the operational dashboard and when is itself operational information.

Enforce the absolute `CFG-ADMIN-SESSION-HOURS` deadline on the server. A refreshed token does not extend admin access. Require a fresh admin sign-in after expiry and preserve the mobile session policy.

**Contract example** — guard outcomes

```jsonc
// authenticated admin       → 200, page renders
// authenticated non-admin   → 403, serves /forbidden, no operational data in the response
// unauthenticated           → 302 to /login
// expired session           → 302 to /login?reason=expired
```

**Acceptance criteria**

- [ ] An admin can log in and log out of the admin dashboard.
- [ ] **A client or barber account cannot reach any `(admin)` route** — verified by logging in as each and requesting an admin URL directly.
- [ ] **No operational data appears in the response body for a non-admin request** — asserted on the raw response, not the rendered page.
- [ ] The role is resolved server-side from the database on every request, never from a client-settable claim.
- [ ] The guard is reusable and applied by the layout, so a new page inherits it without opting in.
- [ ] Admin sign-in and sign-out write audit log entries.
- [ ] Admin sessions expire on a shorter window than mobile, with the value documented.
- [ ] An expired session redirects to login rather than erroring.

**Tests** — direct URL requests as client, barber, unauthenticated and expired-session, each asserted on the raw response body for absence of operational data; a crafted request with a forged role claim is rejected.

**Out of scope** — admin feature screens (Phase 5); admin user management; SSO or MFA.

**Sync notes** — nine Phase 5 tickets inherit this guard. Weakening it weakens all of them at once.

---

#### P1-T03 — Profile creation and sync function

```yaml
id: P1-T03
title: "Profile creation and sync function"
issueType: Task
owner: Andrew
phase: 1
priority: Highest
jiraKey: TRIMR-33
dependsOn: [P0-T07, P0-T10, P0-T11]
affects: [P1-T01, P1-T04, P1-T06, P5-T02, P5-T03]
knowledgeBase: [ADR-002, ADR-013, RULE-ONBOARD-01, RULE-DEV-PROFILE-FIRST, RULE-ONBOARD-TERMS, ROLE-CLIENT, ROLE-BARBER, ENUM-USER-ROLE, ENUM-VERIFICATION-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-1, backend, security]
```

**Context**

The one place a `profiles` row is created. `RULE-ONBOARD-01` puts it server-side because the alternative — the mobile app inserting its own profile — means the app chooses the user id and the role, and both are things a crafted request can lie about.

**Idempotency is the requirement, not a nicety.** This runs on every sign-in and on app resume. It must create on first call and be a no-op afterwards, including when two calls race on a cold start with a slow network.

**Scope**

`create-or-sync-profile` Edge Function.

The user id comes from the verified JWT. A user id in the request body is ignored — and if present and different, that is worth logging as a signal.

Role comes from the request but is validated against `ENUM-USER-ROLE` **minus `admin`**. A self-assigned admin role is rejected. Admin is granted out-of-band, never through a signup path.

Creates `profiles` plus the matching `client_profiles` or `barber_profiles` row, with `verification_status` at `not_started` (`ADR-005`).

Read `onboardingComplete` from server-owned completion state. New profiles are incomplete; sync never sets or clears completion. Verify independently of the mobile UI with disposable local Auth users (`RULE-DEV-PROFILE-FIRST`).

Idempotent on the user id: create if absent, return existing otherwise. Safe under concurrent calls — use an upsert with a unique constraint, not check-then-insert.

Audit log on creation (`ADR-013`), not on every sync — an audit row per app resume is noise that buries the events that matter.

**Contract example** — `create-or-sync-profile`

```jsonc
// request — note: no userId. It comes from the JWT.
{ "role": "barber" }

// 200 — created
{ "id": "9f2c...", "role": "barber", "verificationStatus": "not_started",
  "onboardingComplete": false, "createdAt": "2026-08-05T04:11:22Z" }

// 200 — already existed, unchanged
{ "id": "9f2c...", "role": "barber", "verificationStatus": "verified",
  "onboardingComplete": true, "createdAt": "2026-07-02T09:14:00Z" }

// 422 — role not in the allowed set
{ "error": "validation_failed", "fields": { "role": "Must be client or barber" } }

// 403 — attempted admin self-assignment
{ "error": "forbidden" }

// 401
{ "error": "unauthenticated" }
```

**Acceptance criteria**

- [ ] Creates `profiles` and the role-specific profile row on the first call after Terms acceptance. Returns 403 for a new account with a pending acceptance.
- [ ] **The user id comes from the verified JWT; a `userId` in the body is ignored** — proven by sending another user's id and observing no effect.
- [ ] **A request with `role: "admin"` is rejected with 403** and creates nothing.
- [ ] A role outside `ENUM-USER-ROLE` returns 422 naming the field.
- [ ] Idempotent: the second call returns the existing profile and creates nothing.
- [ ] **Concurrent first calls create exactly one profile** — tested with real parallel requests, not sequential ones.
- [ ] An existing profile's role is never silently changed by a later call with a different role.
- [ ] Audit log written on creation only, not on every sync.
- [ ] `verification_status` starts at `not_started`.
- [ ] Unauthenticated calls return 401.

**Tests** — parallel first-call race producing one row; body-supplied user id ignored; admin self-assignment rejected; role-change attempt on an existing profile rejected; idempotent repeat call.

**Out of scope** — profile completion forms (`P1-T04`, `P1-T06`); Stripe Connect (`P1-T07`); admin role assignment.

**Sync notes** — `P1-T04` and `P1-T06` fill the rows this creates. `P5-T02` and `P5-T03` render them.

---

#### P1-T04 — Client profile onboarding

```yaml
id: P1-T04
title: "Client profile onboarding"
issueType: Story
owner: Andrew
phase: 1
priority: High
jiraKey: TRIMR-34
dependsOn: [P0-T14, P1-T03]
affects: [P1-T05, P2-T08, P5-T02]
knowledgeBase: [ADR-005, RULE-ONBOARD-02, ENUM-VERIFICATION-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-1, mobile]
```

**Context**

`ADR-005` — no identity verification at launch. The friction is not worth it for a client who is trying to book a haircut.

**What this ticket must not do is design it away.** The schema carries `verification_status` from `P0-T10`, and this flow leaves it at `not_started` rather than removing it. Turning Stripe Identity on later must be a flow change, not a migration across every client profile.

**Scope**

Client profile completion in `apps/mobile`: display name, mobile number, and optional avatar. Validated with a shared schema from `packages/validation`.

Mobile number format validated for the launch market and stored normalised, so `P4-T03`'s barber-facing contact display does not have to parse four formats.

The flow is resumable: a client who closes the app mid-onboarding returns to where they left off, which is the state `P0-T13`'s routing already anticipates.

Completion saves the profile basics in `client_profiles`. Full onboarding and the `(client)` journey require both the saved basics and an owned, active service address (`RULE-ONBOARD-02`). When the first address is still missing, the app keeps the client in onboarding and preserves the saved profile. `P1-T05` owns address entry and the completion refresh after address changes.

**Contract example** — `complete-client-profile`

```jsonc
// request
{ "displayName": "Sam Rivera", "mobile": "+61412345678" }
// Optional: attachAvatar: true links the authenticated client's own uploaded photo.

// 200 — profile saved, address still required
{ "id": "9f2c...", "displayName": "Sam Rivera", "mobile": "+61412345678",
  "onboardingComplete": false, "verificationStatus": "not_started" }
// onboardingComplete is true only if an owned, active address already exists.

// 422
{ "error": "validation_failed",
  "fields": { "mobile": "Enter a valid Australian mobile number" } }

// 401
{ "error": "unauthenticated" }
```

**Acceptance criteria**

- [ ] A client can save profile basics. The client journey opens only when an owned, active service address also exists.
- [ ] Required fields are enforced; the client cannot proceed while one is missing.
- [ ] The form uses React Hook Form with a shared Zod schema — the same schema the function validates against.
- [ ] An invalid mobile number is rejected with a field-level message, both client-side and at the API.
- [ ] Mobile numbers are stored normalised.
- [ ] The flow is resumable after the app is closed mid-onboarding.
- [ ] `verification_status` remains `not_started` and the field is not removed (`ADR-005`).
- [ ] Loading and error states exist; a failed submit does not lose entered data.

**Tests** — mobile number validation including boundary formats; resume after interruption; profile save with and without an owned active address; the API rejecting an invalid number that a modified client sent anyway.

**Out of scope** — addresses (`P1-T05`); Stripe Identity; payment methods (`P3-T01`).

**Sync notes** — `P1-T05` continues this flow and updates the server-owned onboarding state when address availability changes. `P2-T08` requires a complete profile and a usable address before a request. `P5-T02` must retain the existing admin-only access boundary for private fields.

---

#### P1-T05 — Client address management

```yaml
id: P1-T05
title: "Client address management"
issueType: Story
owner: Andrew
phase: 1
priority: High
jiraKey: TRIMR-35
dependsOn: [P1-T04]
affects: [P2-T05, P2-T08, P4-T03, P5-T02]
knowledgeBase: [ADR-008, RULE-ADDRESS-01, RULE-ADDRESS-02, RULE-ONBOARD-02, ROLE-CLIENT]
blockedByTbc: [TBC-CLIENT-ADDRESS-POINT-SOURCE, TBC-CLIENT-ADDRESS-REGION]
labels: [quicktrimr, phase-1, mobile, maps, security]
```

**Context**

A client address is where a stranger is sent. It is the most sensitive data QuickTrimr holds, and every downstream ticket that displays it does so under a narrow rule: a barber sees it only for an accepted, active booking (`ROLE-BARBER`).

Addresses need coordinates, because discovery is a PostGIS distance query from the service address (`ADR-008`, `RULE-DISCOVERY-01`). An address without a resolved point cannot be booked against, so geocoding is part of saving, not a later enrichment.

**Archive, never delete.** A booking snapshots its address, but the client's address list must not lose an entry that historical bookings and `P5-T02` still reference.

**Scope**

Address list, add, edit, and archive in `apps/mobile`.

Use the `archived_at` marker introduced by `P1-T04`. Recalculate the server-owned client onboarding state after address changes, and refresh the mobile session so an eligible client enters the client journey after saving their first active address (`RULE-ONBOARD-02`).

Resolve any Australian service address through the independently licensed directory on the server (`RULE-ADDRESS-01`, `RULE-ADDRESS-02`). Autocomplete offers candidates from the directory. Manual entry resolves against the same source before save. Store the resolved `geography(Point, 4326)` on the private row. Both paths keep Google Places out of service-address lookup.

"Use my current location" where the permission is granted, with graceful handling of denial — a client who denies location must still be able to type an address and book.

Fields beyond the address itself: a label ("Home", "Mum's"), unit or apartment number, and access notes. Access notes matter more here than they look: a barber standing outside a locked apartment building calls the client, and that is the moment the product feels broken.

RLS permits reads for the owning client. Writes go through the verified-client server path so callers cannot bypass geocoding, onboarding recalculation or auditing. Scope each write to the verified owner. **No delete policy** — archive is an update.

**Contract example** — `manage-client-addresses`

```jsonc
// request
{ "operation": "create", "address": { "label": "Home", "line1": "12 Smith St", "unit": "4B",
  "suburb": "Richmond", "state": "VIC", "postcode": "3121",
  "accessNotes": "Use the side entrance" } }

// 200
{ "operation": "create", "onboardingComplete": true,
  "address": { "id": "a71f...", "label": "Home", "line1": "12 Smith St", "unit": "4B",
  "suburb": "Richmond", "state": "VIC", "postcode": "3121", "accessNotes": "Use the side entrance",
  "archivedAt": null, "createdAt": "2026-08-05T04:11:22Z" } }

// 422 — the server cannot resolve this Australian address
{ "error": "validation_failed",
  "fields": { "line1": "We could not match this address" } }

// 409 — editing an archived address
{ "error": "address_archived" }

// 401
{ "error": "unauthenticated" }
```

**Acceptance criteria**

- [ ] A client can add, edit, archive and list addresses.
- [ ] A client with saved profile basics enters the client journey after saving an active service address. Archiving the last active address clears full onboarding completion.
- [ ] Every saved address has resolved coordinates; an address that cannot be geocoded is rejected with a field-level message rather than saved unusable.
- [ ] Australian address autocomplete and manual entry both resolve against the independently licensed directory.
- [ ] “Use current location” suggests addresses for confirmation. Denying location permission still allows a manual save and yields an address eligible for booking where barber coverage exists.
- [ ] Archiving removes the address from active pickers and preserves the row and existing booking references.
- [ ] Editing an archived address returns `409 address_archived`, not a 500.
- [ ] Archive is idempotent.
- [ ] **Client A cannot read, update or archive client B's address** — verified by calling as A with B's id, expecting denial rather than a leaked row.
- [ ] **No client can delete an address row** — no delete policy exists.
- [ ] Address lookup runs only through the verified-client Edge Function. The directory is inaccessible directly to mobile roles and service-address lookup uses no Maps key.
- [ ] List, add and edit each have loading, error and empty states; the empty state prompts a first address.

**Tests** — cross-client denial on all four verbs; archive idempotency; archived addresses absent from the picker; geocode failure rejected; permission-denied path reaching a successful manual save.

**Out of scope** — booking (`P2-T08`); barber-facing address display (`P4-T03`); map rendering (`P2-T07`).

**Sync notes** — `P2-T08` snapshots these fields onto a request, `P4-T03` reveals them to a barber under a narrow rule, `P5-T02` renders them to admin. Changing the stored shape reaches all three.

---

#### P1-T06 — Barber profile and service area

```yaml
id: P1-T06
title: "Barber profile and service area"
issueType: Story
owner: Andrew
phase: 1
priority: High
jiraKey: TRIMR-36
dependsOn: [P0-D06, P0-T14, P1-T03, P1-T05]
affects: [P1-T11, P1-T12, P2-T01, P2-T04, P5-T03]
knowledgeBase: [ADR-008, RULE-ONBOARD-03, RULE-ONBOARD-05, RULE-DISCOVERY-03, RULE-DISCOVERY-05, RULE-BARBER-SERVICE-AREA-01, RULE-BARBER-PHOTO-01, CFG-BARBER-SERVICE-RADIUS-KM, CFG-BARBER-PHOTO-LIMITS, RULE-BARBER-GALLERY-01, CFG-BARBER-GALLERY-MAX-PHOTOS]
blockedByTbc: [TBC-BARBER-SERVICE-AREA-POINT-SOURCE, TBC-BARBER-SERVICE-RADIUS, TBC-BARBER-PHOTO-LIMITS]
labels: [quicktrimr, phase-1, mobile]
```

**Context**

The barber's public identity and their Scheduled-booking reach. `RULE-DISCOVERY-03` uses the configured service area for Scheduled discovery, distinct from the live session location Available Now uses (`RULE-DISCOVERY-02`) — two different geographies for two different flows, and conflating them is the most likely bug in Phase 2.

`RULE-ONBOARD-05` splits public from private fields. The split is defined here, and `P1-T12` and `P2-T04` both depend on it being right: a private field that leaks into the public projection is exposed to every client who searches.

**Scope**

Barber profile completion in `apps/mobile`: display name, bio, profile photo, years of experience, and service area with travel radius.

Photo upload to private Supabase Storage with the server-enforced JPEG and signed URL limits in `CFG-BARBER-PHOTO-LIMITS`.

Barbers can add and remove up to `CFG-BARBER-GALLERY-MAX-PHOTOS` work photos in their own Gallery under `RULE-BARBER-GALLERY-01`.

Service area as a private `geography(Point, 4326)` centre plus a radius, using a selected G-NAF address from the shared `P1-T05` directory or barber-confirmed foreground GPS (`RULE-BARBER-SERVICE-AREA-01`).

A feature migration creates an RLS-protected `public_areas` table, and an idempotent loader imports
the current Australian Bureau of Statistics Suburbs and Localities (SAL) boundary dataset into
PostGIS with its source, licence attribution, checksum and dataset vintage. Each area stores its
public code, label, boundary and a representative map point computed with `ST_PointOnSurface`,
rather than from barber positions. On profile save, the server resolves the private service-area
point to one SAL and stores that public-area reference. Only the ABS dataset supplies the public area projection.

**An explicit public/private field split**, documented and enforced by the view or policy from `P0-T11`. Public: display name, bio, signed photo, experience, approximate area, and future ratings. Owner-only settings include the service-area centre and radius. Contact details, Stripe identifiers, storage paths and verification internals stay private.

Apply the inclusive 1–50 km Scheduled radius bounds in `CFG-BARBER-SERVICE-RADIUS-KM`, allowing fractions.

**Contract example** — `complete-barber-profile`

```jsonc
// request
{ "displayName": "Marcus T", "bio": "10 years, fades and beard work.",
  "yearsExperience": 10, "serviceAreaLat": -37.8136, "serviceAreaLng": 144.9631,
  "serviceRadiusKm": 12 }

// 200 — the authenticated barber's save result, including their radius
{ "id": "3b90...", "displayName": "Marcus T", "bio": "10 years, fades and beard work.",
  "yearsExperience": 10, "photoUrl": null, "serviceRadiusKm": 12,
  "approximateArea": { "id": "sal:2026:example", "label": "Richmond",
    "mapPoint": { "lat": -37.82, "lng": 145.00 } },
  "onboardingComplete": false, "publishable": false }

// 422 — radius outside bounds
{ "error": "validation_failed",
  "fields": { "serviceRadiusKm": "Must be between 1 and 50" } }

// 401
{ "error": "unauthenticated" }
```

**Acceptance criteria**

- [ ] A barber can complete their profile, upload a photo, and set a service area with a radius.
- [ ] The service area is stored as a PostGIS point with a radius, distinct from any Available Now session location.
- [ ] The private service-area point resolves server-side to one versioned ABS SAL; the public projection returns only that area's code, label and representative map point, never the private point.
- [ ] The SAL source, dataset vintage and required attribution are recorded; no Google Places content is persisted as the public area projection.
- [ ] `public_areas` has RLS enabled; mobile roles cannot directly read or write its reference rows, and discovery accesses the projection only through its authorised server path.
- [ ] The travel radius is bounded; values outside the bounds are rejected with a field-level message.
- [ ] Photo upload enforces a size and dimension limit and is served through a signed URL, not a public bucket.
- [ ] **Public and private barber fields are separated**, and the public projection is documented.
- [ ] **A client querying barber data receives public fields only** — asserted on the raw response body, field by field, not on what the screen renders.
- [ ] Barber A cannot read or write barber B's profile.
- [ ] The form uses React Hook Form with a shared schema.
- [ ] Loading and error states exist; a failed photo upload does not lose the rest of the form.

**Tests** — the public projection asserted field by field for absence of private fields; SAL resolution at both sides of a boundary; shared representative point for two barbers in the same SAL; direct mobile-role reads and writes to `public_areas` denied at the API; cross-barber denial; radius bounds at and either side of the limits; oversized photo rejected.

**Out of scope** — Stripe Connect (`P1-T07`, `P1-T08`); services and pricing (`P1-T11`); Available Now sessions (`P2-T01`); publishing to discovery, which requires Connect (`RULE-ONBOARD-04`).

**Sync notes** — `P1-T12` and `P2-T04` both consume the public projection defined here. Adding a field means deciding which side of the split it is on, and getting that wrong exposes it to every client.

---

#### P1-T07 — Stripe Connect onboarding function

```yaml
id: P1-T07
title: "Stripe Connect onboarding function"
issueType: Task
owner: Andrew
phase: 1
priority: Highest
jiraKey: TRIMR-37
dependsOn: [P0-D05, P0-T03, P0-T18, P1-T03]
affects: [P1-T08, P1-T09, P3-T11, P5-T03]
knowledgeBase: [ADR-002, ADR-013, RULE-ONBOARD-04, RULE-PAY-10, RULE-EARN-07, ENUM-VERIFICATION-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-1, backend, stripe, security]
```

**Context**

A barber cannot be paid without a Connect account, and `RULE-ONBOARD-04` says they cannot receive a paid booking until it satisfies charges-enabled and payouts-enabled. This function creates the account and the hosted onboarding link.

**Idempotency matters here in a way it usually does not.** Creating a second Connect account for a barber who already has one means their payouts route to an account nobody is watching, and Stripe will happily create as many as you ask for. The account id must be stored and checked before every create.

**Scope**

`create-stripe-connect-onboarding-link` Edge Function.

Authenticated barber only. Client and admin roles rejected.

If the barber has no `stripe_account_id`, create the Connect account of the type chosen in `P0-T18` and **store the id before returning**. If they have one, reuse it.

Persist the create intent before calling Stripe. Retry an ambiguous create against the same sandbox and operation key within Stripe's replay window. An unresolved intent outside the replay window requires reconciliation before any new account creation. Keep the Stripe association and create intent in server-only storage.

Apply and verify `P0-T18`'s payout-control and fee configuration for each account (`RULE-EARN-07`), including reused accounts; no default automatic schedule or on-demand control may bypass the approved run. This configures the account, not the Phase 3 payout worker. Bank details remain in Stripe's secure correction flow, never a QuickTrimr log or client-supplied payout destination.

Create an account link with the return and refresh URLs from `P0-T18`, and return the URL. Account links are short-lived, so this is called each time onboarding is opened or resumed — which is exactly why account creation must not repeat.

The Stripe secret key is read server-side only (`RULE-PAY-10`). Stripe identifiers are stored but not returned to the mobile app beyond what the flow needs.

Audit log on account creation and on each link issue (`ADR-013`).

**Contract example** — `create-stripe-connect-onboarding-link`

```jsonc
// request
{}

// 200 — first call, account created
{ "onboardingUrl": "https://connect.stripe.com/setup/s/...",
  "expiresAt": "2026-08-05T04:16:22Z", "accountStatus": "not_started" }

// 200 — resumed, existing account reused
{ "onboardingUrl": "https://connect.stripe.com/setup/s/...",
  "expiresAt": "2026-08-05T05:02:10Z", "accountStatus": "pending" }

// 403 — caller is not a barber
{ "error": "forbidden" }

// 409 — onboarding already complete
{ "error": "onboarding_complete" }

// 502 — Stripe unavailable; no partial account association or link is returned
{ "error": "stripe_unavailable" }

// 502 — required Connect configuration was rejected
{ "error": "stripe_configuration_unsupported" }

// 409 — earlier create needs reconciliation
{ "error": "stripe_account_reconciliation_required" }
```

**Acceptance criteria**

- [ ] An authenticated barber receives a working hosted onboarding URL.
- [ ] New and reused accounts match the verified `RULE-EARN-07` payout-control and fee configuration, demonstrated in Stripe test mode; unsupported configuration is surfaced, never silently accepted.
- [ ] **A second call reuses the existing Connect account** — proven by asserting one account id in Stripe after repeated calls.
- [ ] The account id is persisted before the function returns, so a crash after creation does not orphan an account.
- [ ] **Concurrent first calls create exactly one Connect account** — tested with real parallel requests.
- [ ] A client or admin caller is rejected with 403.
- [ ] The Stripe secret key never appears in a response or a log.
- [ ] A Stripe outage returns `502 stripe_unavailable`. A failed create leaves no linked account or creation audit. An ambiguous create retains its idempotency intent for recovery. If a later call to Stripe fails, the already-recorded account remains reusable.
- [ ] Audit logs are written for account creation and link issue.
- [ ] Errors are typed and reveal no Stripe internals to the caller.

**Tests** — parallel first-call race producing one Stripe account; repeated calls asserted against the Stripe test dashboard; role rejection for client and admin; Stripe failure path leaving no orphan record.

**Out of scope** — the onboarding UI (`P1-T08`); status refresh and webhooks (`P1-T09`); payouts (`P3-T11`).

**Sync notes** — `P1-T08` opens the URL this returns; `P1-T09` refreshes the status of the account it creates.

---

#### P1-T08 — Barber Stripe Connect onboarding UI

```yaml
id: P1-T08
title: "Barber Stripe Connect onboarding UI"
issueType: Story
owner: Andrew
phase: 1
priority: High
jiraKey: TRIMR-38
dependsOn: [P1-T06, P1-T07, P1-T09]
affects: [P1-T11, P3-T05]
knowledgeBase: [RULE-ONBOARD-03, RULE-ONBOARD-04, RULE-CONNECT-STATUS-01, RULE-COPY-01, ENUM-VERIFICATION-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-1, mobile, stripe]
```

**Context**

Hosted onboarding leaves the app and comes back, and the return is where this usually breaks: Stripe redirects to the return URL **regardless of whether onboarding actually completed**, so a barber who abandons halfway returns to a screen that must not claim success.

`RULE-ONBOARD-04` means an incomplete barber cannot receive paid bookings, so this screen has to say that plainly. A barber who thinks they are live and receives nothing for a week concludes the platform has no clients.

**Scope**

A dedicated Identity & payouts step in barber onboarding after the saved profile and service steps. Show current status from `ENUM-VERIFICATION-STATUS` and a start-or-resume action. Stripe hosts identity document and bank details collection. Finish setup through a server check of the saved profile and Scheduled area, an active priced service, and verified Connect eligibility (`RULE-ONBOARD-03`). Incomplete onboarding resumes from its saved progress.

Open the hosted URL from `P1-T07` in a browser session, handle the return and refresh URLs, and **re-fetch status from the server on return** rather than assuming completion.

Status states rendered distinctly: `not_started`, `pending`, `verified`, `failed`, `requires_review`. Each says what the barber should do next.

A persistent, non-dismissible indication while onboarding is incomplete that the barber cannot receive paid bookings (`RULE-COPY-01`).

Handle: abandonment mid-flow, an expired account link, a Stripe outage, and a returning barber who is already verified.

**Acceptance criteria**

- [ ] The barber sees Identity & payouts as a step in onboarding, can start Stripe there, and can resume after leaving.
- [ ] Only the verified barber can finish their own setup, and only after the server confirms their profile, service and Connect prerequisites.
- [ ] **Returning from Stripe re-fetches status from the server**; the app never infers success from the redirect alone.
- [ ] Every `ENUM-VERIFICATION-STATUS` value renders a distinct state with a clear next action.
- [ ] While onboarding is incomplete, the barber is told **plainly** they cannot receive paid bookings (`RULE-ONBOARD-04`).
- [ ] An expired account link is handled by requesting a fresh one, not by showing an error.
- [ ] A Stripe outage shows a safe retry state.
- [ ] A verified barber sees a completed state and no start action.
- [ ] Loading and error states exist throughout.

**Tests** — return-without-completion showing pending, not verified; expired link recovery; each status rendering; the incomplete-state warning present whenever status is not `verified`.

**Out of scope** — the link function (`P1-T07`); status refresh backend (`P1-T09`); earnings display (`P3-T05`); admin verification override.

**Sync notes** — `P3-T05` shows the same account's payout state. Both surfaces must agree about what "verified" means, or a barber reads two different answers.

---

#### P1-T09 — Stripe Connect status refresh and webhook foundation

```yaml
id: P1-T09
title: "Stripe Connect status refresh and webhook foundation"
issueType: Task
owner: Andrew
phase: 1
priority: High
jiraKey: TRIMR-39
dependsOn: [P0-T18, P1-T07]
affects: [P1-T08, P2-T04, P3-T03, P3-T11, P5-T03]
knowledgeBase: [ADR-013, RULE-ONBOARD-04, RULE-CONNECT-STATUS-01, RULE-PAY-07, RULE-PAY-10, ENUM-VERIFICATION-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-1, backend, stripe, security]
```

**Context**

Connect status changes without the barber doing anything: Stripe re-verifies, requests documents, or restricts an account days after onboarding. Polling on app open is not enough — a barber restricted overnight would keep receiving bookings QuickTrimr cannot pay out.

This ticket establishes the **webhook pattern** the whole payment phase inherits: signature verification, idempotent handling of duplicate deliveries, and a stored event id. `P3-T03` extends the same handler rather than writing a second one.

**Scope**

`refresh-stripe-connect-status` Edge Function: fetch the account, map `charges_enabled`, `payouts_enabled`, `details_submitted` and requirements to `ENUM-VERIFICATION-STATUS`, and persist.

Apply Andrew's approved `RULE-CONNECT-STATUS-01` mapping. Preserve both `RULE-ONBOARD-04` eligibility gates when adapting the existing Accounts v2 integration. Receive the signed v2 account, merchant/recipient capability, requirement and closure notifications as well as legacy `account.updated`; retrieve current state rather than applying an older snapshot. Persist event deduplication and the status/audit change together. Serialize account refreshes without holding a database transaction across provider I/O.

A webhook endpoint handling `account.updated`, establishing:

- **Signature verification against the webhook secret** before any parsing (`RULE-PAY-07`). An unverified body is not data.
- Event id persistence, so a duplicate delivery is a no-op — Stripe retries, and it will deliver twice.
- Safe logging: event type and id, never the full payload (`ADR-013`).
- A fast acknowledgement, with work done in a way that does not risk a Stripe timeout and retry storm.

Status changes write audit logs, and a transition **into** a restricted state is the one worth alerting on.

**Contract example** — webhook handling

```jsonc
// valid signed account.updated → 200
{ "received": true }

// duplicate delivery of the same event id → 200, no state change
{ "received": true, "duplicate": true }

// invalid or missing signature → 400, nothing parsed, nothing written
{ "error": "invalid_signature" }
```

**Acceptance criteria**

- [ ] Status refresh maps Stripe account flags to `ENUM-VERIFICATION-STATUS` and persists the result.
- [ ] **A request with an invalid or missing signature is rejected with 400 and writes nothing.**
- [ ] **A duplicate event id produces exactly one effect** — replaying the same event twice leaves identical state.
- [ ] Event ids are persisted for deduplication.
- [ ] A barber whose account becomes restricted stops satisfying `RULE-ONBOARD-04` and is excluded from discovery.
- [ ] Audit logs are written for status changes.
- [ ] No full Stripe payload, secret, or account token is logged.
- [ ] The endpoint acknowledges quickly enough to avoid Stripe retry timeouts.

**Tests** — signature rejection with a tampered body; the same event delivered twice producing one effect; a restriction event removing the barber from a discovery query; audit log written on transition.

**Out of scope** — payment webhooks (`P3-T03`), which extend this handler; payouts (`P3-T11`); admin status views (`P5-T03`).

**Sync notes** — `P3-T03` builds on this handler's verification and deduplication. `P2-T04` filters on the status this maintains, so a mapping error here silently changes who is discoverable.

---

#### P1-T10 — Service category management

```yaml
id: P1-T10
title: "Service category management"
issueType: Task
owner: Andrew
phase: 1
priority: High
jiraKey: TRIMR-40
dependsOn: [P0-D01, P0-T10, P0-T11]
affects: [P1-T11, P1-T12, P2-T04, P5-T11]
knowledgeBase: [ADR-013, RULE-SERVICE-01, RULE-SERVICE-03, RULE-SERVICE-05, RULE-ADMIN-01, RULE-SERVICE-06]
blockedByTbc: [TBC-SERVICE-PRICE-BOUND-CHANGES]
labels: [quicktrimr, phase-1, backend, admin]
```

**Context**

Categories are global, admin-managed data (`RULE-SERVICE-01`) — the spine both barber pricing and client discovery hang from.

**Archive, never delete** (`RULE-SERVICE-03`). A deleted category orphans every `barber_services` row and every historical booking that referenced it. Archiving hides it from new selections while keeping history readable.

Depends on `P0-D01` for the launch set and the price bounds (`RULE-SERVICE-05`) — do not invent them.

**Scope**

Edge Functions: `create-service-category`, `update-service-category`, `archive-service-category`, and a list query.

Admin role required for all three mutations, verified server-side (`RULE-ADMIN-01`). Barbers and clients read the active list; neither can mutate it.

Category fields: slug, display name, description, display order, min and max allowed barber price in integer cents (`RULE-SERVICE-05`), and `archived_at`.

Slug immutable after creation — it is what `barber_services` and historical bookings reference.

RLS: active categories readable by any authenticated user; writes restricted to admin. **No delete policy.**

Audit log for every admin mutation (`ADR-013`).

`RULE-SERVICE-06`: reject a bounds update with `409 category_price_conflict` if an active barber service would fall outside the new inclusive range. Ignore archived services and preserve all booking snapshots. Add the `barber_services.archived_at` marker needed by this check; P1-T11 reuses it for its own archive operation. Serialize category changes with linked service writes through database integrity guards. This adds no barber-pricing mutation or UI.

Active list contract: an authenticated PostgREST query to `service_categories` with `archived_at=is.null`, ordered by display order and slug. Archived categories remain readable through existing owner-linked services/bookings; they do not appear in new selections.

**Contract example** — `update-service-category`

```jsonc
// request
{ "id": "c14a...", "displayName": "Skin Fade", "displayOrder": 2,
  "minPriceCents": 2500, "maxPriceCents": 12000 }

// 200
{ "id": "c14a...", "slug": "skin_fade", "displayName": "Skin Fade",
  "displayOrder": 2, "minPriceCents": 2500, "maxPriceCents": 12000,
  "archivedAt": null }

// 422 — bounds inverted
{ "error": "validation_failed",
  "fields": { "maxPriceCents": "Must be greater than minPriceCents" } }

// 403 — caller is not an admin
{ "error": "forbidden" }

// 409 — attempting to change an immutable slug
{ "error": "slug_immutable" }

// 409 — would exclude an existing active barber price
{ "error": "category_price_conflict",
  "fields": { "maxPriceCents": "Would exclude an active barber price" } }
```

**Acceptance criteria**

- [ ] An admin can create, update and archive a category.
- [ ] Categories match `RULE-SERVICE-05` — slugs, display order and price bounds.
- [ ] **A barber or client calling any mutation receives 403** — verified by calling the endpoint directly, not by checking the UI.
- [ ] Any authenticated user can read the active list.
- [ ] Archiving removes a category from new barber selections; existing `barber_services` rows and bookings still resolve it.
- [ ] Archive is idempotent.
- [ ] **No client can delete a category row** — no delete policy exists.
- [ ] A slug cannot be changed after creation.
- [ ] `maxPriceCents` must exceed `minPriceCents`; inverted bounds are rejected.
- [ ] Every admin mutation writes an audit log with the previous and new values.
- [ ] A narrowed range that excludes an active barber price is rejected atomically; exact boundary prices are accepted.
- [ ] Archived barber services do not block a bounds change, and existing booking amounts remain unchanged.
- [ ] Concurrent category and service-price changes cannot leave an active price outside its category bounds.

**Tests** — role denial at the API for barber and client on all three mutations; archive idempotency; archived category absent from selection but resolvable historically; slug immutability; inverted price bounds rejected; active-price conflicts at either boundary; archived-service exclusion; unchanged booking snapshots; real parallel category/service-price writes.

**Out of scope** — the admin UI (`P5-T11`); barber pricing (`P1-T11`).

**Sync notes** — `P1-T11` prices against these bounds, `P1-T12` and `P2-T04` display and filter on them. `RULE-SERVICE-06` resolves `TBC-SERVICE-PRICE-BOUND-CHANGES`: narrowing is rejected until active prices fit. `P1-T11` reuses the archival marker and category integrity guard. `P5-T11` counts affected active services and explains the rejection; archived services are excluded. `P1-T12`, `P2-T04` and `P2-T08` continue to use active catalogue data and unchanged booking snapshots.

---

#### P1-T11 — Barber services and pricing

```yaml
id: P1-T11
title: "Barber services and pricing"
issueType: Story
owner: Andrew
phase: 1
priority: High
jiraKey: TRIMR-41
dependsOn: [P0-D01, P1-T06, P1-T10]
affects: [P1-T12, P2-T04, P2-T08, P5-T03]
knowledgeBase: [ADR-009, ADR-013, RULE-SERVICE-02, RULE-SERVICE-04, RULE-SERVICE-05, RULE-ONBOARD-04, RULE-SERVICE-06, RULE-BARBER-SERVICE-PHOTO-01]
blockedByTbc: []
labels: [quicktrimr, phase-1, mobile, database]
```

**Context**

Where the barber sets what a client pays. `RULE-SERVICE-04` is the rule that matters and the one most easily broken: **changing a price must never change an existing booking.** The booking's snapshot governs (`ADR-009`), so this ticket must not update anything downstream when a price changes.

Prices are integer cents. A price entry field is the single most likely place a float enters the system, and `$45.50` typed into a decimal input that reaches Stripe as `45.5` is a real defect.

**Scope**

A screen in the barber journey listing active categories with a toggle and a price field per category.

An active saved service can show one replaceable photo managed from the barber's Profile tab. The upload verifies service ownership and normalizes the image before storage (`RULE-BARBER-SERVICE-PHOTO-01`).

`upsert-barber-service` and `archive-barber-service` Edge Functions. A barber may only write their own rows.

Upsert is keyed by the verified barber and category, retaining the same service ID across price changes, archival and reactivation. `enabled` is derived from `archived_at`; an upsert with `enabled: false` archives the service. The dedicated archive operation takes `serviceId`, is idempotent, and returns `404 not_found` for an unknown or foreign service without disclosing ownership. All actual mutations append safe previous/new audit values (`ADR-013`). Raw table writes are not a mobile mutation path.

The mobile screen is reachable during barber setup and from the barber journey. It reads bounded pages of active categories joined to the caller's own service rows under RLS. No category is preselected and no price is defaulted.

Prices validated against the category's `minPriceCents` and `maxPriceCents` (`RULE-SERVICE-05`), server-side as well as in the form. A barber who bypasses the form must still be bounded.

Price entry in dollars and cents, converted to integer cents at the boundary and never held as a float.

Disabling a service sets the `archived_at` marker delivered by P1-T10 rather than deleting it, so historical bookings still resolve. Preserve P1-T10's category-row locking and integrity guard when upserting or reactivating services (`RULE-SERVICE-06`).

The screen states that a price change does not affect existing bookings (`RULE-SERVICE-04`) — a barber who raises prices and expects tomorrow's confirmed booking to follow will otherwise raise it as a bug.

**Contract example** — `upsert-barber-service`

```jsonc
// request
{ "serviceCategoryId": "c14a...", "priceCents": 4500, "enabled": true }

// 200
{ "id": "77de...", "serviceCategoryId": "c14a...", "priceCents": 4500,
  "enabled": true, "archivedAt": null }

// 422 — outside the category's bounds
{ "error": "validation_failed",
  "fields": { "priceCents": "Must be between 2500 and 12000" } }

// 422 — non-integer amount
{ "error": "validation_failed",
  "fields": { "priceCents": "Must be a whole number of cents" } }

// 404 — category archived or unknown
{ "error": "category_unavailable" }
```

**Acceptance criteria**

- [ ] A barber can enable a service, set a price, change a price, and disable a service.
- [ ] Prices are stored as integer cents; **no float appears in the path from input to database.**
- [ ] A price outside the category bounds is rejected with a field-level message, **at the API as well as in the form**.
- [ ] A non-integer cent value is rejected.
- [ ] **Changing a price does not alter any existing booking** — verified against a booking created before the change.
- [ ] Disabling archives rather than deletes; historical bookings still resolve the service.
- [ ] Barber A cannot read or write barber B's services.
- [ ] An archived category cannot have a new price set against it.
- [ ] The screen states that price changes do not affect existing bookings.
- [ ] Loading, error and empty states exist; the empty state explains that services must be priced before the barber is discoverable.

**Tests** — price bounds at and either side of both limits; a crafted out-of-bounds request rejected server-side; a decimal rejected; an existing booking's amount unchanged after a price change; cross-barber denial.

**Out of scope** — the client-facing profile (`P1-T12`); booking price snapshots (`P2-T08`); discovery (`P2-T04`).

**Sync notes** — `P2-T08` snapshots the price this sets. The snapshot is what makes `RULE-SERVICE-04` true, so a change to how price is stored reaches request creation directly.

---

#### P1-T12 — Client-facing barber profile

```yaml
id: P1-T12
title: "Client-facing barber profile"
issueType: Story
owner: Andrew
phase: 1
priority: Medium
jiraKey: TRIMR-42
dependsOn: [P0-D01, P1-T10, P1-T11]
affects: [P2-T06, P2-T09, P4-T15]
knowledgeBase: [RULE-ONBOARD-05, RULE-ONBOARD-04, RULE-DISCOVERY-04, RULE-DISCOVERY-05, RULE-BARBER-PHOTO-01, CFG-BARBER-PHOTO-LIMITS, RULE-REVIEW-04, RULE-BARBER-SERVICE-PHOTO-01, RULE-BARBER-GALLERY-01, RULE-DISCOVERY-08]
blockedByTbc: []
labels: [quicktrimr, phase-1, mobile]
```

**Context**

What a client sees before deciding to send a request, and therefore the surface where a private field leaking is most costly — it is visible to every client who browses, not just one who books.

The rating aggregate appears here but reviews do not exist until Phase 4, so this ticket renders a placeholder that is honest about having no reviews rather than showing "5.0" for a barber nobody has rated.

**Scope**

A barber profile screen in the client journey: photo, display name, bio, years of experience, services with prices, approximate area, and rating aggregate.

An active service in the public menu can include an expiring signed photo. A missing photo leaves its service and price visible (`RULE-BARBER-SERVICE-PHOTO-01`). The client selects an active service in the profile before continuing into the booking flow (`RULE-DISCOVERY-08`).

Eligible public profiles show the barber’s Gallery with signed photos (`RULE-BARBER-GALLERY-01`). Tapping a thumbnail opens that photo full-screen, and clients can swipe through the gallery.

Data comes from the **public projection** defined in `P1-T06` (`RULE-ONBOARD-05`). This screen must not have a query path to private fields.

Location uses the versioned ABS SAL label and shared representative area point decided by `P0-D06` (`RULE-DISCOVERY-05`), never the barber's private centre, radius or exact distance.

`get-public-barber-profile` is a client-only read of the server-only `P1-T06` projection. Recheck the stored client role and the target's current Connect eligibility server-side; unknown, incomplete or ineligible profiles return `profile: null`. An eligible profile can have no active services, which renders an explicit empty state without making it discoverable. Services include only active barber prices joined to active categories, in catalogue order, with bounded keyset pages. No discovery, availability or request eligibility is granted here. Ratings remain `null` / zero until the Phase 4 aggregate exists.

**Contract example** — `get-public-barber-profile`

```jsonc
// request; servicesAfter is an optional cursor returned by the preceding page
{ "barberId": "44444444-4444-4444-8444-444444444444" }
// 200; photoUrl is null or an expiring signed photo link, not a storage-path field
{ "profile": { "barberId": "44444444-4444-4444-8444-444444444444",
  "displayName": "Marcus Example", "bio": "Mobile barber serving the local area.",
  "yearsExperience": 10, "photoUrl": null,
  "approximateArea": { "id": "sal:2021:example", "label": "Richmond",
    "mapPoint": { "lat": -37.82, "lng": 145.00 } },
  "rating": null, "ratingCount": 0,
  "services": [{ "id": "11111111-1111-4111-8111-111111111111",
    "serviceCategoryId": "55555555-5555-4555-8555-555555555555",
    "displayName": "Skin Fade", "description": "A skin fade.", "priceCents": 4550 }],
  "nextServicesCursor": null } }
// optional selected-category read added by P2-T06; no price is accepted in navigation/input
{ "barberId": "44444444-4444-4444-8444-444444444444",
  "serviceCategoryId": "55555555-5555-4555-8555-555555555555" }
// 200.profile has the same public fields above plus selectedService, independently of servicesAfter:
// "selectedService": { "id": "11111111-1111-4111-8111-111111111111",
//   "serviceCategoryId": "55555555-5555-4555-8555-555555555555",
//   "displayName": "Skin Fade", "description": "A skin fade.", "priceCents": 4550 }
// selectedService is null if the category or barber's service is archived/unlisted;
// it is omitted when serviceCategoryId is omitted. Live edits return the current price.
// 200 — missing, incomplete or no longer Connect-eligible
{ "profile": null }
// 401 / 403 / 422: shared safe error envelope; field errors identify malformed input
{ "error": "validation_failed", "fields": { "barberId": "Invalid UUID" } }
```

An empty rating state for a barber with no reviews that does not imply a score.

Works against mock fixtures from `P0-T08` so it can be built before search exists.

**Acceptance criteria**

- [ ] A client can open a barber profile and see photo, name, bio, experience, services with prices, and approximate area.
- [ ] **The response body contains no private barber field** — asserted field by field on the raw response, not on the rendered screen.
- [ ] No exact barber location is exposed (`RULE-DISCOVERY-04`).
- [ ] A barber with no reviews shows an honest empty rating state, not a default score.
- [ ] Prices shown are the barber's current prices, formatted from integer cents.
- [ ] Loading, error and empty states exist; a barber with no active services renders sensibly.
- [ ] The screen runs against mock fixtures without a live backend.

**Tests** — raw response asserted for absence of every private field; empty-review rendering; a barber with no active services rendering without a crash.

**Out of scope** — search and discovery (`P2-T04`, `P2-T06`); sending a request (`P2-T09`); review listing (`P4-T15`).

**Sync notes** — `P2-T06` renders a summary card from the same projection. Share its public identity/area/photo/rating schema with the profile contract. Preserve its selected service ID when opening the profile; read the current service price from the server, never a route amount. P2-T06 adds optional `serviceCategoryId` to this read: return an optional nullable `selectedService` using the same active public-service projection independently of the bounded service page. Omission preserves the existing response; null means the selected service is no longer active. `P2-T04` must reuse the server-only `P1-T06` projection and apply its own geography/availability/active-service gates. `P2-T09` still creates snapshots and rechecks request eligibility. `P4-T15` replaces the honest empty rating with the server aggregate and review listing. Generated traceability updates are left to the post-merge automation (`RULE-DEV-CI`).

---
## Phase 2 — Available Now, Discovery & Booking Requests

**Goal:** a client can find a barber and send a request; exactly one acceptance can win it.

**Ownership:** Andrew owns all 15 Phase 2 tickets and its Jira epic under `RULE-DEV-PHASE2-OWNERSHIP`. Readiness and delivery requirements are unchanged.

**No money in this phase.** `P2-T12` accepts a request and stops short of Stripe; `P2-T15` expires one and stops short of cancelling an authorisation. `P3-T06` wires payment into both. That split is deliberate — the previous backlog had acceptance capturing payment, which made Phase 2 depend on Phase 3 and the phase gates a fiction.

**Gate:** a client sends a request, a barber sees it, exactly one acceptance wins under concurrent attempts, and unanswered requests expire on their own.

---

#### P2-T01 — Available Now session model and queries

```yaml
id: P2-T01
title: "Available Now session model and queries"
issueType: Task
owner: Andrew
phase: 2
priority: Highest
jiraKey: TRIMR-44
dependsOn: [P0-D04, P0-D06, P0-T06, P0-T10, P1-T06]
affects: [P2-T02, P2-T03, P2-T04, P2-T08, P2-T12, P3-T12]
knowledgeBase: [ADR-008, RULE-AVAIL-01, RULE-AVAIL-02, RULE-AVAIL-08, CFG-AVAIL-SESSION-RADIUS-KM, CFG-AVAIL-SESSION-MAX-HOURS, RULE-DISCOVERY-05, RULE-RELY-06, ENUM-AVAIL-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-2, backend, database, maps]
```

**Context**

The session is what makes a barber findable right now. `RULE-AVAIL-01` allows exactly one active session per barber, and that has to be enforced by a database constraint rather than application logic — two devices, or one device with a retry, will both try to start a session.

The session location is **not** the barber's service area (`P1-T06`). `RULE-DISCOVERY-02` uses this live location; `RULE-DISCOVERY-03` uses the configured area. Conflating them is the most likely bug in this phase.

**Scope**

Edge Functions `start-available-now-session`, `update-available-now-session`, `stop-available-now-session`.

A shared server-side read-side eligibility helper for `RULE-RELY-06`, reused by discovery, request creation and acceptance: read effective server-owned restrictions and evaluate deadlines against server time. Suspension or an active cooldown prevents Available Now activation; stopping a session remains allowed. Never accept a client-supplied standing/deadline or invent a new session status. Phase 2 tests use seeded restriction state; live offence production, recovery and integration are owned by `P3-T12`, not a Phase 3 dependency added to this ticket.

Session row: barber id, private `geography(Point, 4326)` location, server-resolved public-area reference from `P1-T06`, location source (`gps` or `manual`), radius, available-until timestamp, status (`ENUM-AVAIL-STATUS`), and timestamps. Starting or updating a session resolves the private point against the versioned SAL polygons server-side; the client cannot choose or override the public area.

The partial unique index from `P0-T10` enforces one `active` session per barber. Per `RULE-AVAIL-01`, starting a session closes any previous active session atomically; it does not reject merely because a session is already active. Preserve the index as the final concurrency guard.

A discovery query helper that returns sessions which are `active`, not past their available-until, and within radius of a client point — using a PostGIS distance operator against the GiST index, never a full scan.

Apply Andrew's approved `RULE-AVAIL-08`: radius 1–50 km inclusive with fractions allowed, and `serverNow < availableUntil <= serverNow + 12 hours` on every start/update. Read the bounds from `CFG-AVAIL-SESSION-RADIUS-KM` and `CFG-AVAIL-SESSION-MAX-HOURS`. `TBC-AVAIL-SESSION-BOUNDS` is resolved in place. The Scheduled service-radius bounds and Available Now request-expiry value do not define session bounds.

RLS: a barber reads and writes only their own sessions; the discovery path reads through the search function, not directly.

**Contract example** — `start-available-now-session`

```jsonc
// request
{ "lat": -37.8136, "lng": 144.9631, "locationSource": "gps",
  "radiusKm": 8, "availableUntil": "2026-08-05T09:00:00Z" }

// 200
{ "id": "5c22...", "status": "active", "radiusKm": 8,
  "availableUntil": "2026-08-05T09:00:00Z", "locationSource": "gps",
  "approximateArea": { "id": "sal:2021:example", "label": "Melbourne" } }

// A new start closes the previous active session atomically (RULE-AVAIL-01).
// The successful response describes the newly current session.

// 422 — available-until in the past
{ "error": "validation_failed",
  "fields": { "availableUntil": "Must be in the future" } }

// 403 — barber does not satisfy RULE-ONBOARD-04
{ "error": "onboarding_incomplete" }

// 409 — RULE-RELY-06 prevents Available Now activation
{ "error": "barber_unavailable" }
```

**Acceptance criteria**

- [ ] A barber can start, update and stop a session.
- [ ] **A second active session cannot exist for a barber** — enforced by the database index and proven under real parallel start calls.
- [ ] The session location is stored separately from the barber's service area and the two are never read interchangeably.
- [ ] The session point resolves server-side to a public area and the client cannot supply or override that area.
- [ ] Discovery excludes sessions that are expired, `busy`, `manually_disabled`, `auto_disabled` or `cancelled`.
- [ ] The discovery query uses a PostGIS index — verified by an `EXPLAIN` showing an index scan, not a sequential scan.
- [ ] Radius and available-until are bounded; out-of-bounds values are rejected with field-level errors.
- [ ] A barber not satisfying `RULE-ONBOARD-04` cannot start a session.
- [ ] Direct start/update activation calls reject a suspended barber or active cooldown with `409 barber_unavailable`; a stop is still permitted. Evaluate server-owned deadlines, never client state, without restarting cooldowns.
- [ ] Session activation uses the shared server-side eligibility helper; seeded tests cover every reliability level and just before/at/after a cooldown deadline. `P2-T04`, `P2-T08` and `P2-T12` must reuse this same helper when their entry points are delivered; this ticket does not implement those later slices.
- [ ] Barber A cannot read or write barber B's session.

**Tests** — parallel start calls producing one active session; server-side public-area resolution including a boundary case; crafted public-area input ignored or rejected; `EXPLAIN` asserting index usage; each excluded status absent from discovery; bounds at and either side of the limits; onboarding-incomplete rejection.

**Out of scope** — the toggle UI (`P2-T02`); auto-disable (`P2-T03`); the search function (`P2-T04`).

**Sync notes** — `P2-T04` queries these sessions and `P2-T12` transitions one to `busy`. Changing the status semantics changes who is discoverable. `P2-T04`, `P2-T08` and `P2-T12` consume the shared eligibility helper defined here; their own tests prove that integration. `P2-T02` consumes the approved `RULE-AVAIL-08` session bounds (`TBC-AVAIL-SESSION-BOUNDS` is resolved). Starting-session replacement is already decided by `RULE-AVAIL-01`; the shared contract metadata reflects atomic replacement. The private query helper is a bounded candidate stream, not the final client ranking or pagination contract. Future restriction writers and activation/request/acceptance transactions lock the profile parent before reliability/session children; do not introduce a child-first writer. A start closes an old active session as `cancelled`; stop is idempotent for `manually_disabled`, rejects other non-active states, and never cancels a booking. Updating an ended session cannot reactivate it. `RULE-AVAIL-05` remains an acceptance invariant in `P2-T12`, not a guessed active-booking status set in this slice.

---

#### P2-T02 — Barber Available Now toggle

```yaml
id: P2-T02
title: "Barber Available Now toggle"
issueType: Story
owner: Andrew
phase: 2
priority: Highest
jiraKey: TRIMR-45
dependsOn: [P0-T14, P2-T01]
affects: [P1-T05, P1-T06, P2-T11]
knowledgeBase: [RULE-AVAIL-01, RULE-AVAIL-02, RULE-AVAIL-03, RULE-AVAIL-08, CFG-AVAIL-SESSION-RADIUS-KM, CFG-AVAIL-SESSION-MAX-HOURS, RULE-ONBOARD-04, RULE-RELY-06, RULE-COPY-01, ENUM-AVAIL-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-2, mobile, maps]
```

**Context**

The barber's "I'm working" switch. It reads as one toggle but carries four inputs — location, location source, radius and available-until — and the barber is usually standing in the street when they use it.

Location permission denial must not block it. `RULE-AVAIL-02` allows a manual location precisely so a barber who declines GPS can still work.

**Scope**

A toggle in the barber journey with GPS or manual location, a radius control, and separate date and time fields for the session end. Reuse the Scheduled booking picker; use the Available Now server window to bound the calendar and validate the end time.

The screen's read contract is `GET start-available-now-session`, with no caller-selected user/session ID: verified barber identity returns the latest own session, server time, live config bounds, Connect eligibility and current server-owned reliability/recovery projection. This UI slice owns that authenticated read adapter; the existing P2-T01 write/state rules remain unchanged. The read never runs offence/recovery processing or fabricates recovery dates when none is stored. P3-T12 supplies the optional server-owned recovery timing. Test this read side with seeded states.

This slice also corrects the shared address lookup's generic-plan regression, preserving the existing bounded projection and parameterized input; P1-T05/P1-T06 callers retain the same contract.

Manual selection reuses the independently licensed address-directory search from P1-T06. Start/update may supply `directoryId` with `locationSource: manual`; the server resolves its point and public area. Existing coordinate input remains supported. An update may supply `keepLocation: true` instead, to preserve the own session point without exposing it in a response. These are mutually exclusive input variants.

Handle permission denied, permission restricted, and location unavailable — each falling back to manual entry rather than an error.

Show the active session state: how long remains, current radius, and how the location was set.

Show the barber's current reliability standing and recovery information from the server, including a cooldown end or human-review/reinstatement requirement. A cooldown/suspension is a separate eligibility restriction, not a new session status or missed-request auto-disable reason. A display countdown cannot lift a restriction; refresh server state.

When a session auto-disables (`RULE-AVAIL-03`), the barber is told **why** — time elapsed, missed requests, or a job accepted. A toggle that silently flips off reads as a bug and gets reported as one.

Copy must not promise QuickTrimr notifies the barber of every nearby client (`RULE-COPY-01`).

**Read contract example** — `GET start-available-now-session` (barber JWT, no query parameters)

```jsonc
// 200 — no session yet; recovery timing is absent until its producer writes it
{ "serverNow": "2026-11-20T08:00:00Z",
  "config": { "minRadiusKm": 1, "maxRadiusKm": 50, "maxHours": 12 },
  "onboardingEligible": true,
  "reliability": { "level": "good_standing", "cooldownUntil": null,
    "recoveryEligibleAt": null, "reviewRequired": false,
    "requiresHumanReinstatement": false, "availableNowAllowed": true },
  "session": null }
// 403 — a stored non-barber role cannot read this projection
{ "error": "forbidden" }
// POST start/update location alternatives (same radius/end-time and existing responses)
{ "directoryId": "GAACTTEST001", "locationSource": "manual", "radiusKm": 8,
  "availableUntil": "2026-11-20T09:00:00Z" }
{ "sessionId": "5c22...", "keepLocation": true, "radiusKm": 8,
  "availableUntil": "2026-11-20T09:00:00Z" }
```

**Acceptance criteria**

- [ ] A barber can toggle Available Now on and off.
- [ ] GPS location works, and **denying the permission still allows a manual location and a working session.**
- [ ] Radius and available-until are settable within the bounds from `P2-T01`, with bounds shown before submission.
- [ ] The active session state shows remaining time, radius and location source.
- [ ] **An auto-disabled session shows the reason**, distinguishing time elapsed, missed requests, and job accepted.
- [ ] Every `ENUM-AVAIL-STATUS` value renders a defined state.
- [ ] The toggle is disabled with an explanation when the barber does not satisfy `RULE-ONBOARD-04`.
- [ ] `RULE-RELY-06` standing and recovery remain visible outside a cancellation flow; cooldown/suspension explains why activation is unavailable, and a stale-screen `409 barber_unavailable` refreshes server state. Test normal, cooldown, restricted-but-bookable and suspended states.
- [ ] Loading and error states exist; a failed start does not leave the toggle showing on.

**Tests** — permission-denied path reaching an active session via manual location; each auto-disable reason rendering distinctly; the toggle reflecting server state after a failed start.

**Out of scope** — changing the session state/activation rules delivered by `P2-T01`; auto-disable logic (`P2-T03`); the request inbox (`P2-T11`).

**Sync notes** — P2-T11 can reuse this screen/state query. P3-T12 writes server-owned recovery timing under the existing parent-first lock order; a null timing is shown as unavailable, never guessed from login or updated-at. Read refreshes never reset a cooldown. P2-T03 status/reason transitions are tested here as seeded read states; this ticket does not implement their producers. The reasons this screen displays are set by `P2-T03`. A new auto-disable reason needs a case here or it renders as unknown.

---

#### P2-T03 — Available Now auto-disable rules

```yaml
id: P2-T03
title: "Available Now auto-disable rules"
issueType: Task
owner: Andrew
phase: 2
priority: High
jiraKey: TRIMR-46
dependsOn: [P0-D04, P0-D07, P2-T01]
affects: [P2-T02, P2-T08, P2-T12, P2-T13, P2-T15, P3-T12]
knowledgeBase: [ADR-011, ADR-013, RULE-AVAIL-03, RULE-AVAIL-05, RULE-RELY-06, ENUM-AVAIL-STATUS, CFG-MISSED-REQUEST-THRESHOLD, CFG-AVAIL-WORKER-OPERATIONS, CFG-AVAIL-WORKER-TEST-PROJECT, CFG-AVAIL-WORKER-MONITOR, CFG-AVAIL-WORKER-ALERT-EMAIL, RULE-OPS-AVAIL-WORKER-TEST, RULE-OPS-PROVIDER-OWNERSHIP]
blockedByTbc: []
labels: [quicktrimr, phase-2, backend]
```

**Context**

`RULE-AVAIL-03` gives four auto-disable triggers, and three of them are timers or counters that must run server-side (`ADR-011`). A barber whose phone is in their pocket must still stop appearing in searches when their available-until passes.

**`P0-D04` resolved the interaction:** missed requests auto-disable the session here but **never count as reliability offences** (`RULE-RELY-06`). A barber who steps away from their phone twice is not also penalised as if they abandoned an accepted booking.

**Scope**

Four triggers, each setting a distinct status and reason:

| Trigger | Result |
|---|---|
| Available-until passes | `expired` |
| `CFG-MISSED-REQUEST-THRESHOLD` consecutive misses | `auto_disabled`, reason `missed_requests` |
| Barber accepts an Available Now booking | `busy` (`RULE-AVAIL-05`) |
| Barber toggles off | `manually_disabled` |

The expiry trigger uses Supabase `pg_cron` with a bounded indexed due-session sweep (`ADR-011`),
not one recurring job per session. Persist the available-until deadline; re-check current state
atomically and behave idempotently. This slice owns its versioned schedule setup, server-only
handler permissions, safe run evidence, independent stale-heartbeat/overdue-session alerts and
recovery of missed ticks/interrupted claims. Reuse shared patterns; do not build or defer to an
unowned generic workflow engine. Record operational settings and prove peak-load expiry timing.

A consecutive-miss counter that **resets on a response** — accept or decline. Counting non-consecutive misses over a session would disable a busy barber who answered nine of eleven requests.

**Readiness clarification (2026-11-20):** Andrew approved the development settings in `CFG-AVAIL-WORKER-OPERATIONS`: 10-second sweep, batches of 500, one scheduled sweep at a time, minute health checks, failed-run/stale-heartbeat/overdue alerts and 30-day operational run retention. Prove 1,000 simultaneous expiries alongside 100,000 historical sessions, with every effect at/after its deadline and less than 60 seconds late. Preserve immutable audit/history. Andrew selected the dedicated customer-owned hosted test deployment and external monitoring under `RULE-OPS-AVAIL-WORKER-TEST`, including the narrowly scoped feature-branch deployment exception. Both readiness TBCs are now resolved: the empty Supabase target, CLI/server API access and customer Sentry ownership/access are verified. Use the pinned test/monitor identities and the separately approved worker-alert email in the cited CFG values. The Sentry base plan is Developer; do not depend on its temporary Business trial. Account creation is not deployed-feature evidence. Phase 0 laboratory results do not discharge this feature's hosted tests. Existing product deadlines, the approved two-consecutive-miss threshold and the four resulting statuses remain unchanged.

Audit log for each transition, with the reason (`ADR-013`).

**Internal contract examples** — migration-owned private functions, never client RPCs:

```sql
-- Request creation (P2-T08) records the server-selected source session on the
-- request as available_now_session_id under the barber profile parent lock.
-- No client session id or outcome is accepted.

-- After the owning handler applies its conditional terminal request transition,
-- call inside that SAME transaction (a later rollback also rolls this back):
select private.record_available_now_request_outcome(request_id, 'expired'); -- P2-T15 unanswered expiry only
select private.record_available_now_request_outcome(request_id, 'declined'); -- P2-T13 barber response only
select private.record_available_now_request_outcome(request_id, 'accepted'); -- P2-T12 acceptance
-- The stored request status must match; Scheduled requests do not affect this
-- counter. One immutable request receipt deduplicates retries. Miss/decline
-- effects belong to the source session; ended sessions are never reactivated.
-- Acceptance makes the barber's current active session busy, including when
-- the request's source session was replaced. No active session means no
-- availability status to disable; booking acceptance remains P2-T12's work.
-- Bulk closure of other requests under RULE-AVAIL-07 is neither an unanswered
-- miss nor a barber response, and does not invoke this outcome hook.
```

The existing protected `auto-disable-unresponsive-barber` API remains reference-only:
`{"sessionId":"<uuid>"}` returns `{"sessionId":"<uuid>","applied":true,"status":"auto_disabled"}`
only when current stored misses meet config; stale/duplicate input returns
`applied:false` with the current status. Neither the API nor the private producer
hooks implement request creation, acceptance, decline or request expiry themselves.

**Acceptance criteria**

- [ ] A session past its available-until becomes `expired` without any barber action.
- [ ] `CFG-MISSED-REQUEST-THRESHOLD` consecutive misses sets `auto_disabled` with reason `missed_requests`.
- [ ] **Responding to a request resets the consecutive-miss counter** — a barber who declines one and misses one is not disabled at a threshold of two.
- [ ] Accepting an Available Now booking sets the session `busy`.
- [ ] A manual toggle-off sets `manually_disabled`.
- [ ] **Every trigger is idempotent** — firing twice leaves identical state.
- [ ] The expiry job re-checks state at execution; a session stopped manually before the job fires is not overwritten.
- [ ] Missed and declined requests produce no reliability offence (`RULE-RELY-06`); test repeated expiry/delivery and the unchanged two-consecutive-miss auto-disable rule.
- [ ] Threshold values are read from config; no literal appears in the logic.
- [ ] Each transition writes an audit log with its reason.
- [ ] The pg_cron sweep and its independent monitoring work in the dedicated hosted test environment (`RULE-OPS-AVAIL-WORKER-TEST`); missing ticks/interrupted claims recover without overwriting stopped or busy sessions. Measure the approved `CFG-AVAIL-WORKER-OPERATIONS` envelope: 1,000 simultaneous deadlines alongside 100,000 historical sessions, every effect at/after its deadline and less than 60 seconds late; prove the configured failed-run/stale-heartbeat/overdue alerts and operational retention without pruning immutable history (`ADR-011`).

**Tests** — expiry firing once and again as a no-op; consecutive-miss counter reset on decline; a manually stopped session not resurrected or overwritten by a later expiry job; config value change altering behaviour without a code change; repeated parallel sweep/transition calls; stopped cron and interrupted-claim recovery; server-only API denial; independent heartbeat/overdue alerts and peak-load timing.

**Out of scope** — the reliability engine (`P3-T12`); the toggle UI (`P2-T02`); acceptance (`P2-T12`).

**Sync notes** — `P2-T02` already displays these statuses/reasons. `P2-T08` persists the server-selected source session under the profile parent lock. `P2-T12`, `P2-T13` and `P2-T15` invoke the private outcome hook inside their own conditional terminal-request transaction; acceptance makes the current active session busy, decline resets source-session misses, and unanswered expiry counts one source-session miss. Bulk closure under `RULE-AVAIL-07` invokes none of these outcomes. Their handlers are not implemented here. `P3-T12` continues to exclude misses/declines from offences and retains its own operational verification under ADR-011. Generated sections remain managed on main.

---

#### P2-T04 — Nearby barber search

```yaml
id: P2-T04
title: "Nearby barber search"
issueType: Task
owner: Andrew
phase: 2
priority: Highest
jiraKey: TRIMR-47
dependsOn: [P0-D01, P0-D04, P0-D06, P1-T09, P1-T11, P2-T01]
affects: [P2-T05, P2-T06, P2-T07, P2-T09]
knowledgeBase: [ADR-008, RULE-DISCOVERY-01, RULE-DISCOVERY-02, RULE-DISCOVERY-03, RULE-DISCOVERY-04, RULE-DISCOVERY-05, RULE-ONBOARD-04, RULE-SERVICE-05, RULE-RELY-06, CFG-RELIABILITY-SEARCH-PENALTY, RULE-SERVICE-06, RULE-DISCOVERY-06, CFG-DISCOVERY-RADIUS-KM, CFG-DISCOVERY-PAGE-SIZE, CFG-DISCOVERY-DISTANCE-BANDS, RULE-DISCOVERY-08]
blockedByTbc: []
labels: [quicktrimr, phase-2, backend, maps, security]
```

**Context**

The query the whole client journey starts from, and the one place where **two different geographies** must not be confused: Available Now searches the live session location (`RULE-DISCOVERY-02`), Scheduled searches the configured service area (`RULE-DISCOVERY-03`).

It is also the highest-volume privacy surface in QuickTrimr. Every client who searches receives barber data, so a private field in this response is exposed broadly rather than to one booking counterparty. `RULE-DISCOVERY-05` from `P0-D06` decides the location precision this may return — which is why this ticket cannot start before that decision.

**Scope**

`search-available-now-barbers` and the Scheduled equivalent, or one function branching on booking type.

Filters: booking type, service category, client point, radius, and eligibility. Eligibility excludes barbers who fail `RULE-ONBOARD-04`, have no active price for the category, or are `suspended`. An active reliability cooldown excludes Available Now only. Use the shared read-side eligibility helper from `P2-T01`. `restricted` alone is **demotion, not exclusion** (`RULE-RELY-06`).

Join the service-only `private.connect_eligible_barbers` projection from `P1-T09` for the Stripe gate. It requires the stored verification state and both provider capability gates; a public profile or completed profile form alone cannot grant eligibility.

PostGIS distance query against the GiST index (`ADR-008`). Results bounded and paginated — never "fetch all and sort".

Response carries the **public projection only** (`RULE-ONBOARD-05`), at the precision `RULE-DISCOVERY-05` allows, with the price for the requested category, a distance band, and the server-resolved approximate area. The exact distance remains server-side for filtering and ordering. The area label and representative map point come from the versioned public SAL data established by `P1-T06`, not from Google or from a barber coordinate.

Ordering documented and deliberate: per `CFG-RELIABILITY-SEARCH-PENALTY`, otherwise eligible restricted barbers follow non-restricted barbers in both booking types, before normal deterministic distance/price/rating ordering within each group. Apply that ordering in the bounded database query before pagination, never re-sort a fetched page or expose private offence history in public results.

**Readiness clarification (2026-11-20):** Andrew approved Option A in `RULE-DISCOVERY-06`: independent client radius 1–50 km inclusive/fractional; integer pages 1–50 with omitted-limit default 20; restricted-last, distance ascending, price ascending, rating descending (unrated last), rating count descending, barber ID ascending. Read bounds and the existing distance bands from the cited config. Live pages recheck eligibility; stable traversal is guaranteed for unchanged data, and refresh restarts after live changes. No snapshot lifetime is invented. Encrypt/authenticate any cursor carrying private sort keys; bind it to the verified client and search inputs. Scheduled uses the same endpoint with `bookingType: "scheduled"` and the existing `scheduledFor` timestamp field, returns `availableUntil: null`, and searches configured coverage rather than a live session. It does not claim calendar/slot availability. Current public profiles remain unrated (`rating: null`, `ratingCount: 0`) until Phase 4 owns review storage/aggregation; do not invent review scores here. All six dependencies are Done; the TBC is resolved in place. Filter/list/map/booking-draft consumers must use this policy and preserve cursor opacity.

**Discover homepage** — Apply `RULE-DISCOVERY-08` to `search-available-now-barbers/browse`. Resolve the verified client's saved address on the server, filter by barber name or offered service, and return separate Top rated and Near you sections with signed profile photos. Apply the optional Now or Later choice in both rankings. Show results in lists.

**Contract example** — `search-available-now-barbers`

```jsonc
// request
{ "bookingType": "available_now", "serviceCategoryId": "c14a...",
  "lat": -37.8226, "lng": 144.9980, "radiusKm": 10, "limit": 20, "cursor": null }

// 200 — note: distance band, not coordinates (RULE-DISCOVERY-05)
{ "results": [
    { "barberId": "3b90...", "displayName": "Marcus T", "photoUrl": "https://...",
      "priceCents": 4500, "distanceBand": "2-5km",
      "approximateArea": { "id": "sal:2021:example", "label": "Richmond",
        "mapPoint": { "lat": -37.82, "lng": 145.00 } },
      "rating": 4.8, "ratingCount": 37,
      "availableUntil": "2026-08-05T09:00:00Z" }
  ],
  "nextCursor": "v1.<opaque-nonce>.<authenticated-ciphertext>" }

// 200 — no matches is a success, not an error
{ "results": [], "nextCursor": null }

// 422
{ "error": "validation_failed",
  "fields": { "radiusKm": "Must be between 1 and 50" } }
```

**Acceptance criteria**

- [ ] Available Now search returns barbers by **live session location**; Scheduled search returns them by **configured service area**. The two are never interchanged.
- [ ] Results are filtered by service category and exclude barbers with no active price for it.
- [ ] **A barber failing `RULE-ONBOARD-04` never appears** — verified with a seeded Connect-restricted barber (distinct from the reliability level `restricted`).
- [ ] Expired, busy and disabled sessions are excluded from Available Now results.
- [ ] Suspended barbers are excluded from both booking types; active cooldowns exclude Available Now only. Restricted barbers outside a cooldown remain discoverable and bookable, after non-restricted barbers across page boundaries, without leaking reliability history.
- [ ] Every result returns exactly one of `under-2km`, `2-5km`, `5-10km`, or `10km+`, with boundary behaviour matching `RULE-DISCOVERY-05`.
- [ ] **The response contains no private barber field, exact distance, barber coordinate, or location more precise than `RULE-DISCOVERY-05` allows** — asserted field by field on the raw body. The only coordinate returned is the shared public-area map point.
- [ ] Results are paginated and bounded; there is no unbounded response.
- [ ] The query uses a PostGIS index — `EXPLAIN` shows an index scan.
- [ ] Ordering follows RULE-DISCOVERY-06 and is deterministic across ties/reliability groups, so unchanged data has no repeated/skipped barber; live changes require a fresh traversal.
- [ ] An empty result is a 200 with an empty array, not an error.
- [ ] The Google server key is not involved; this is a database query.

**Tests** — raw response asserted for absence of private fields, exact distance and barber coordinates; distance-band boundaries at 2 km, 5 km and 10 km on both sides; two barbers in one SAL returning the same area map point; Connect-ineligible and suspended barbers excluded; restricted barber demoted but present; cooldown just before/at/after its deadline in both booking types; `EXPLAIN` index assertion; pagination stability across reliability groups and tied ordering values; Available Now versus Scheduled returning different sets and approximate areas for a barber whose session location and service area differ.

**Out of scope** — filter UI (`P2-T05`); result rendering (`P2-T06`, `P2-T07`); ETA (`P4-T05`).

**Sync notes** — three screens consume this response shape. Changing the precision or the projection after they ship changes all three, which is why `P0-D06` gates this ticket.

---

#### P2-T05 — Client discovery filters

```yaml
id: P2-T05
title: "Client discovery filters"
issueType: Story
owner: Andrew
phase: 2
priority: High
jiraKey: TRIMR-48
dependsOn: [P0-D08, P0-T15, P1-T05, P2-T04]
affects: [P2-T06, P2-T07, P2-T09]
knowledgeBase: [ADR-003, RULE-DISCOVERY-01, RULE-SCHED-04, ENUM-BOOKING-TYPE, CFG-SCHED-MIN-LEAD-MIN, CFG-SCHED-MAX-HORIZON-DAYS, RULE-DISCOVERY-06, CFG-DISCOVERY-RADIUS-KM, CFG-DISCOVERY-PAGE-SIZE]
blockedByTbc: []
labels: [quicktrimr, phase-2, mobile]
```

**Context**

Where the client chooses Available Now or Scheduled, a service, and a location. These selections are **draft state**, not server state (`ADR-003`) — they live in the Zustand booking-draft store from `P0-T15` and become a request in `P2-T09`.

The mode choice changes what everything else means: Scheduled needs a date and time, Available Now does not, and the two searches query different geographies.

**Scope**

A filter surface: booking mode, service category, service address or current location, and radius.

Scheduled mode adds a date and time picker bounded by `RULE-SCHED-04`. It loads the public minimum-lead and maximum-horizon values through a read-only server endpoint or projection backed by platform config; the mobile bundle does not hard-code them and does not receive unrelated or sensitive configuration. Those server values remain TanStack Query data rather than being mirrored into the draft store. A time inside the minimum explains that Scheduled bookings need four hours' notice and points the client to Available Now. Pre-acceptance copy calls the time **requested**, never available or booked, because QuickTrimr has no barber calendar at launch.

Address selection reuses the picker from `P1-T05`. Do not build a second one.

Filters persist in the draft store across navigation, so a client who opens a barber profile and comes back has not lost their selection.

Invalid combinations are prevented rather than submitted: no service selected, no address, or a past time.

**Implementation contract clarification (2026-11-21)** — `get-discovery-filters` is a verified-client read. Optional `addressId` resolves only that client's active saved address to a label and point; foreign, unknown, archived and unresolved legacy addresses return the same field-level error. Configuration and the returned point remain TanStack Query data. The existing P1-T05 address list/form is the picker: current location suggests addresses for confirmation and saving, then discovery keeps the saved ID. The draft adds only the user's radius and requested timestamp alongside its existing IDs/mode, never config, address rows, prices or result records. Search changes clear a previously selected barber and restart the live query with no cursor.

```jsonc
// POST get-discovery-filters; omit addressId before choosing an address
{ "addressId": "66666666-6666-4666-8666-666666666666" }
// 200; only scheduling/discovery policy and the owner's selected address point
{ "serverNow": "2026-11-21T00:00:00Z",
  "scheduling": { "minimumLeadMinutes": 240, "maximumHorizonDays": 30 },
  "map": { "refreshIntervalMs": 2000 },
  "radiusKm": { "min": 1, "max": 50 },
  "address": { "id": "66666666-6666-4666-8666-666666666666", "label": "Home",
    "point": { "lat": -37.82, "lng": 145.00 } } }
// 422; identical for missing, archived and another client's address
{ "error": "validation_failed", "fields": { "addressId": "Choose an active saved address." } }
```

**Acceptance criteria**

- [ ] A client can choose booking mode, service category, address or current location, and radius.
- [ ] Scheduled mode shows date and time; Available Now does not.
- [ ] The Scheduled picker reads both bounds from server-backed config, enforces them, presents too-soon guidance to Available Now, and never claims an unaccepted time is available or booked.
- [ ] Filters live in the Zustand draft store and survive navigation away and back.
- [ ] **No server data is mirrored into the draft store** (`ADR-003`).
- [ ] Invalid combinations cannot be submitted, with the reason shown.
- [ ] The address picker from `P1-T05` is reused, not reimplemented.
- [ ] Changing a filter invalidates the search query and refetches.
- [ ] Loading, error and empty states exist.

**Tests** — server-provided minimum-lead and maximum-horizon boundaries at, just inside and just outside; too-soon guidance; requested-time copy before acceptance; no hard-coded fallback when config loading fails; draft persistence across navigation; invalid combinations blocked; query invalidation firing on each filter change.

**Out of scope** — the search function (`P2-T04`); results (`P2-T06`, `P2-T07`); submission (`P2-T09`).

**Sync notes** — Consume P2-T04’s approved live, opaque-cursor pagination and stable ordering for unchanged data under `RULE-DISCOVERY-06`; refresh starts a new traversal after live changes. The draft retains `selectedBookingType`, `selectedServiceCategoryId`, `selectedAddressId`, `selectedBarberId`, `radiusKm` and `scheduledFor`; it stores no server records. Discovery consumers use the common query-key factory and restart without a cursor after filters change. The draft shape defined here is what `P2-T09` submits. Adding a filter means adding it to the request contract too.

---

#### P2-T06 — Barber results list

```yaml
id: P2-T06
title: "Barber results list"
issueType: Story
owner: Andrew
phase: 2
priority: High
jiraKey: TRIMR-49
dependsOn: [P0-T15, P1-T12, P2-T04, P2-T05]
affects: [P2-T09]
knowledgeBase: [RULE-DISCOVERY-04, RULE-DISCOVERY-05, RULE-ONBOARD-05, RULE-DISCOVERY-06]
blockedByTbc: []
labels: [quicktrimr, phase-2, mobile]
```

**Context**

The list a client picks from. The empty state carries more weight than the populated one: "no barbers available right now" is the single most likely first experience for an early-stage marketplace, and it must suggest what to do — widen the radius, try Scheduled, pick another service — rather than showing a blank screen.

**Scope**

A list of result cards: photo, name, price for the selected service, approximate area, distance band at the allowed precision, rating, and availability.

Pagination via the cursor from `P2-T04`, loading further pages on scroll.

Tapping a card opens the `P1-T12` profile, carrying only the selected service category ID. Both screens read the current server price for that category; prices match while data is unchanged. A live price change appears on profile fetch or refresh, never from a route amount. An optional selected-category lookup returns that public service independently of the profile service page, so a selection beyond the first page is immediately visible. An archived selection is explicitly unavailable.

An empty state offering concrete next actions. Distinguish "no barbers matched" from "search failed" — they need different responses from the client.

Refetch on filter change, and pull-to-refresh for the Available Now case, where availability changes minute to minute.

**Acceptance criteria**

- [ ] Results render with photo, name, price for the selected service, approximate area, distance band and rating.
- [ ] Distance and area are shown at the `RULE-DISCOVERY-05` precision; no exact distance or barber location is rendered.
- [ ] Pagination loads further pages without duplicating or skipping a barber.
- [ ] Tapping a card opens the profile with the selected service preserved (including beyond its first service page) and the same price while data is unchanged; live price changes use the current server value and archived selections show unavailable.
- [ ] **The empty state offers next actions** and is distinct from the error state.
- [ ] Pull-to-refresh works; changing a filter refetches.
- [ ] No unnecessary re-render on scroll — the list is virtualised.
- [ ] Loading, error and empty states exist.

**Tests** — pagination stability across unchanged-data pages and a fresh traversal after refresh/filter changes; empty and error states rendering distinctly; card/profile price consistency, selection beyond the first service page, live price changes and archived selections.

**Out of scope** — map view (`P2-T07`); submission (`P2-T09`).

**Sync notes** — Consume P2-T04’s approved live, opaque-cursor pagination and stable ordering for unchanged data under `RULE-DISCOVERY-06`; refresh starts a new traversal after live changes. This card and `P1-T12` render the same projection. They must read the same fields or one will show a price the other does not.

---

#### P2-T07 — Client map view

```yaml
id: P2-T07
title: "Client map view"
issueType: Story
owner: Andrew
phase: 2
priority: Medium
jiraKey: TRIMR-50
dependsOn: [P0-D06, P0-T20, P2-T04, P2-T05, P2-T06]
affects: []
knowledgeBase: [ADR-004, ADR-008, RULE-OPS-GOOGLE-DEV-DEFERRAL, RULE-DISCOVERY-04, RULE-DISCOVERY-05, RULE-DISCOVERY-06, RULE-DISCOVERY-07, CFG-DISCOVERY-MAP-REFRESH-MS]
blockedByTbc: [TBC-DISCOVERY-MAP-POLICY]
labels: [quicktrimr, phase-2, mobile, maps, security]
```

**Retired on 2026-12-04** — Andrew removed the map from client barber discovery. This ticket records the original implementation under `RULE-DISCOVERY-07`.

**Context**

A map of nearby barbers, and the surface where `RULE-DISCOVERY-05` is most easily violated — a marker is a coordinate, and a coordinate is exactly the thing the rule limits.

`RULE-DISCOVERY-05` deliberately forbids per-barber markers. A marker is a coordinate, and a
randomly jittered marker still exposes a barber-shaped point that can be probed across searches.
The map communicates supply by approximate area instead.

**Scope**

Google Maps renders the client's service location and one shared cluster for each approximate area
returned by `P2-T04`. The cluster uses the public SAL representative point and shows the number of
loaded matching barbers, explicitly labelled **loaded matches** rather than a total. It is not calculated from barber positions, and no individual barber marker or
jitter is used.

Selecting an area cluster opens the matching `P2-T06` barber cards for that area.

**Readiness clarification (2026-11-22)** — Andrew approved Option A in
`RULE-DISCOVERY-07`. Group the loaded, deduplicated pages by server-returned SAL ID;
load more only on user request using the existing opaque cursor. Selecting an area
shows only its loaded cards, in server order. Camera movement keeps the selected
service-address point and radius. Refresh starts are separated by the server-backed
`CFG-DISCOVERY-MAP-REFRESH-MS` (2,000 ms), after completed user gestures, with one
coalesced trailing refresh. Programmatic camera fitting does not trigger a search.
`P2-T06` is an explicit, closed dependency because this ticket reuses its cards.
The map requires no fresh GPS permission; the selected saved address is its centre
and fallback when permission is denied. The existing `get-discovery-filters`
response adds public `map: { refreshIntervalMs: 2000 }`; this remains Query data.
The search response and its opaque cursor remain unchanged. Example map projection
from two loaded records in one SAL: `{ areaId: "sal:2021:example", label: "Richmond",
mapPoint: { lat: -37.82, lng: 145.00 }, loadedCount: 2 }`. Its point comes exclusively
from those records' identical public SAL points, never barber coordinates.

Refetch throttled on pan and zoom. An unthrottled map fires a search on every frame of a drag, which is a cost problem and a rate-limit problem.

Handle a denied location permission by centring on the selected service address instead.

Uses the matching platform-restricted **client** Google key verified in `P0-T20`. The server key is not involved.

**Acceptance criteria**

- [ ] The map renders the client's service location and one cluster per approximate area containing loaded matching barbers; counts say loaded matches and user-requested pagination updates them without duplicate counting.
- [ ] **No individual barber marker is rendered.** Every cluster uses the shared public SAL representative point from `P2-T04`, never a point derived from barber positions.
- [ ] No jitter is generated or accepted anywhere in the map data path.
- [ ] Selecting a cluster opens the matching barber cards for that area.
- [ ] Pan and zoom refresh only after user gestures complete, with the configured minimum start interval and one coalesced trailing refresh; a drag/programmatic fit does not fire a search per frame or change the service-address search origin.
- [ ] Background map refresh is quiet: existing map/matches remain visible without refresh spinners; initial loading, pagination progress and errors remain explicit.
- [ ] A denied location permission centres on the selected address rather than failing.
- [ ] Only the bundle-restricted client key is used; no server key appears in the bundle.
- [ ] Loading, error and empty states exist, including a map with no results.

**Tests** — two barbers in one SAL produce one cluster at the shared public point; raw map data contains no barber coordinate or jitter; loaded-page counts deduplicate IDs and load no unseen pages automatically; selecting a cluster shows only its matching cards; request counts during continuous/completed gestures and exactly before/at the configured throttle boundary; coalesced trailing refresh, cleanup/cancellation and programmatic-fit suppression; permission-denied saved-address fallback; real Google Maps in the correctly restricted native builds.

**Out of scope** — live tracking, which `ADR-004` forbids; on-the-way ETA (`P4-T06`); submission (`P2-T09`).

**Sync notes** — Consume P2-T04’s approved live, opaque-cursor pagination and stable ordering for unchanged data under `RULE-DISCOVERY-06`; refresh starts a new traversal after live changes. This and `P2-T06` consume the same search response. A precision change in `P2-T04` changes what this may render.

---

#### P2-T08 — Create booking request

```yaml
id: P2-T08
title: "Create booking request"
issueType: Task
owner: Andrew
phase: 2
priority: Highest
jiraKey: TRIMR-51
dependsOn: [P0-D01, P0-D02, P0-D03, P0-D04, P0-D08, P0-T07, P0-T10, P1-T04, P1-T05, P1-T11, P2-T01, P2-T03]
affects: [P2-T09, P2-T10, P2-T12, P2-T13, P2-T15, P3-T01, P3-T06, P4-T01]
knowledgeBase: [ADR-006, ADR-009, ADR-013, RULE-REQUEST-01, RULE-REQUEST-02, RULE-REQUEST-03, RULE-REQUEST-04, RULE-AVAIL-04, RULE-SCHED-01, RULE-SCHED-03, RULE-SCHED-04, RULE-PAY-11, RULE-CANCEL-07, RULE-SERVICE-05, RULE-RELY-06, ENUM-REQUEST-STATUS, ENUM-BOOKING-TYPE, CFG-AVAIL-EXPIRY-MIN, CFG-SCHED-EXPIRY-HOURS, CFG-SCHED-MIN-LEAD-MIN, CFG-SCHED-MAX-HORIZON-DAYS, CFG-COMMISSION-PCT, CFG-CANCEL-REFUND-PCT, CFG-INCONVENIENCE-FEE, CFG-LATE-CANCEL-WINDOW-HOURS, RULE-SERVICE-06, RULE-ADDRESS-02, RULE-DISCOVERY-02, RULE-DISCOVERY-03, RULE-ONBOARD-04, ADR-008]
blockedByTbc: []
labels: [quicktrimr, phase-2, backend, database]
```

**Context**

The centre of the product. Everything downstream reads what this writes.

**The snapshots are the reason this ticket is careful** (`ADR-009`, `RULE-REQUEST-02`). The service price and the commission percentage are captured **here**, before any payment call, and never looked up again. That is what makes `RULE-SERVICE-04` true — a barber changing prices tomorrow cannot alter this booking — and it is why the commission decision (`P0-D02`) gates this ticket.

**This ticket deliberately does not call Stripe.** `ADR-006` authorises payment at request time, and `P3-T01` builds that; `P3-T06` wires it in. Keeping Stripe out of Phase 2 is what stops this phase depending on the next one.

**Scope**

`create-booking-request` Edge Function.

Validate: authenticated client with a complete profile, an owned and unarchived address, an eligible barber (`RULE-ONBOARD-04`), an active barber service for the category, and a price within `RULE-SERVICE-05` bounds.

Re-check coverage against the owned saved address under `RULE-ADDRESS-02`: Available Now uses the current active, unelapsed source session location/radius; Scheduled uses the configured service-area centre/radius (`RULE-DISCOVERY-02`, `RULE-DISCOVERY-03`). Use PostGIS on the server, never a body point or stale search result. Coverage failure returns `409 barber_unavailable`.

Use the shared read-side eligibility helper from `P2-T01` to enforce `RULE-RELY-06` on direct requests: suspension blocks both types; a current cooldown blocks Available Now only; restricted outside a cooldown remains bookable. Re-check server-owned state rather than trusting a stale search result. Reuse `409 barber_unavailable` without disclosing private reliability history to the client.

Booking-type rules — Available Now: reject if the client already holds an active pending Available Now request (`RULE-AVAIL-04`). Scheduled: reject a duplicate intent (`RULE-SCHED-03`) and enforce the lead time and horizon from `RULE-SCHED-04`.

For Available Now, record the current server-selected session in `available_now_session_id`
under the profile parent lock, using P2-T03's source-session contract. Never accept this
reference from the client. Later missed/response receipts must not affect a replacement
session by mistaking a delayed old request for new work.

Write the request plus its snapshots: service price cents, commission percentage (`RULE-PAY-11`), derived gross, commission and barber net, the address, and the barber's details at request time. Read the percentage from `CFG-COMMISSION-PCT`; round commission down and give the barber the remainder. Do not deduct payment-processing fees from barber net or add a client card surcharge.

Snapshot the booking-type-specific cancellation terms and Scheduled window from config (`RULE-CANCEL-07`) at the same point. Later config edits cannot change this booking's refund, inconvenience allocation or cancellation deadline. These are server-owned snapshots, not client-supplied policy values.

Set the expiry: `CFG-AVAIL-EXPIRY-MIN` or `CFG-SCHED-EXPIRY-HOURS` from config, never a literal.

Double-submit protection on a deterministic, server-derived key (`RULE-REQUEST-03`) — a double tap creates one request.

Audit log (`ADR-013`).

**Contract example** — `create-booking-request`

```jsonc
// request — no amounts. The server derives every one of them.
{ "bookingType": "available_now", "barberId": "3b90...",
  "serviceCategoryId": "c14a...", "clientAddressId": "a71f...",
  "notes": "Buzzer 4B" }

// 200
{ "id": "d5e1...", "status": "pending", "bookingType": "available_now",
  "servicePriceCents": 4500, "commissionPct": 20,
  "grossCents": 4500, "commissionCents": 900, "barberNetCents": 3600,
  "expiresAt": "2026-08-05T04:16:22Z", "createdAt": "2026-08-05T04:11:22Z" }

// 409 — RULE-AVAIL-04
{ "error": "active_request_exists" }

// 409 — RULE-SCHED-03
{ "error": "duplicate_request_intent" }

// 409 — barber ineligible
{ "error": "barber_unavailable" }

// 422 — outside RULE-SCHED-04 bounds; example uses current config values
{ "error": "validation_failed",
  "fields": { "scheduledFor": "Must be between 4 hours and 30 days from now" } }

// 401
{ "error": "unauthenticated" }
```

**Acceptance criteria**

- [ ] A valid Available Now and a valid Scheduled request are each created with correct snapshots.
- [ ] **Every monetary value is server-derived** — a request body containing an amount, commission or net is ignored, proven by sending one.
- [ ] Price and commission snapshots are written before any other work and are integer cents.
- [ ] Cancellation terms and Scheduled window are snapshotted server-side at request time; tests change current config and prove the existing booking's terms remain unchanged.
- [ ] A second active pending Available Now request for the same client returns `409 active_request_exists` (`RULE-AVAIL-04`).
- [ ] A duplicate Scheduled intent returns `409 duplicate_request_intent` (`RULE-SCHED-03`).
- [ ] A Scheduled time inside the lead time or beyond the horizon is rejected per `RULE-SCHED-04`.
- [ ] Scheduled validation applies only the global bounds at launch; it does not invent a barber calendar, working hours, service duration or overlap check.
- [ ] A barber failing `RULE-ONBOARD-04`, or with no active price for the category, returns `409 barber_unavailable`.
- [ ] Direct requests enforce `RULE-RELY-06` even after an earlier successful search; test both types, every level, cooldown boundaries, and forged client standing/deadline fields. Denial creates no request or payment side effect.
- [ ] An address belonging to another client, or archived, is rejected. Both types re-check their own current coverage source against that saved address; out-of-coverage and unavailable sessions return `409 barber_unavailable`.
- [ ] Expiry is set from config; **no literal 5 or 2 appears in the code.**
- [ ] **A double-submit creates exactly one request** — tested with real parallel calls.
- [ ] An audit log is written.
- [ ] No Stripe call is made by this function.

**Tests** — parallel double-submit producing one request; a body-supplied amount ignored; `RULE-AVAIL-04` and `RULE-SCHED-03` conflicts; minimum-lead and maximum-horizon boundaries at, just inside and just outside; cross-client address rejected; ineligible barber rejected; snapshot values asserted exactly.

**Out of scope** — payment authorisation (`P3-T01`, wired by `P3-T06`); the submission UI (`P2-T09`); notifications (`P6-T02`); acceptance (`P2-T12`).

**Sync notes** — eight tickets read what this writes. The response contract remains unchanged. `public.booking_requests` stores the category/service references, requested Scheduled time, server expiry and source session. Immutable `private.booking_request_snapshots`, keyed by `request_id`, stores typed integer-cent money and cancellation policy plus private address/location, client contact, notes, barber public details and service-name snapshots. These are never granted to the existing pre-acceptance barber row policy. Future owning handlers must access the private snapshot through authorized server functions and preserve the accepted-active disclosure rule; use the request reference when copying/reading booking history, never re-read current pricing/config or grant the private table to mobile. No booking or payment row exists before acceptance in this slice, so creation appends a safe `booking_request.created` audit, not a fictitious booking-history row. Server-derived intent hashes normalize Scheduled instants; the client profile lock serializes pending checks/inserts across target barbers. Matching active submissions return the existing documented 409 conflict; elapsed deadlines do not block new requests, while `P2-T15` retains terminal transitions and outcome receipts. `docs/contracts/booking-request-creation.md` records the field/lock contract for all eight consumers. Coverage wording/citations were synchronized to existing upstream rules; no new policy or decision was introduced. Generated sections remain managed on main.

---

#### P2-T09 — Client booking request submission

```yaml
id: P2-T09
title: "Client booking request submission"
issueType: Story
owner: Andrew
phase: 2
priority: Highest
jiraKey: TRIMR-52
dependsOn: [P0-D08, P0-T14, P1-T12, P2-T05, P2-T08]
affects: [P3-T08, P4-T01]
knowledgeBase: [ADR-006, RULE-REQUEST-03, RULE-REQUEST-04, RULE-AVAIL-06, RULE-SCHED-02, RULE-SCHED-04, RULE-CANCEL-07, RULE-COPY-01, ENUM-REQUEST-STATUS, CFG-AVAIL-EXPIRY-MIN, CFG-SCHED-EXPIRY-HOURS, CFG-SCHED-MIN-LEAD-MIN, CFG-SCHED-MAX-HORIZON-DAYS, RULE-DISCOVERY-06]
blockedByTbc: []
labels: [quicktrimr, phase-2, mobile]
```

**Context**

The confirmation screen and the waiting state after it.

Two things must be honest here. First, `RULE-REQUEST-04` — a request cannot be edited, so the review screen is the last chance to change anything and must say so. Second, `ADR-006` means the client's card is authorised at this moment, not charged; `RULE-COPY-01` forbids describing a hold as a payment, and a client who sees a pending amount on their statement and was told they were "charged" will dispute it.

**Scope**

A review screen showing barber, service, price, address, requested time for Scheduled, and the current payment behaviour. In this Phase 2 slice, submitting sends a request without a card hold or charge. Explain that when card payments are enabled, QuickTrimr will hold the amount at submission and charge only after acceptance. P3-T06 switches the disclosure when it inserts the actual authorization step (`ADR-006`, `RULE-COPY-01`). Because time passes and config can change after selection in `P2-T05`, revalidate the draft against the current server-provided bounds before submission and surface the backend's field error without replacing it with a hard-coded limit.

Submit, with the button disabled while in flight. `RULE-REQUEST-03` protects the server; this protects the client from seeing two requests.

A pending state with a live countdown to expiry (`RULE-AVAIL-06`, `RULE-SCHED-02`). The countdown is **display only** — the server expires the request (`ADR-011`), and the screen re-checks rather than deciding.

Terminal states rendered honestly: accepted, declined, expired, cancelled — each with a next action. The client can reopen their latest request from discovery. The Available Now conflict opens the server-selected active request for that client.

**Contract examples** — read-only authenticated client RPCs, scoped by verified JWT and stored role:

- `get_booking_request_review(p_input)`: accepts the existing booking draft input, returns `{barberName, serviceName, priceCents, address, cancellation: {refundPct, lateWindowHours}, scheduledIssue, reviewToken}`. A stale Scheduled time returns its server-calculated field message as `scheduledIssue`; the draft is retained. Address details are the client's own saved address.
- `get_client_booking_request(p_request_id, p_active_available_now)`: return `{id, bookingType, status, expiresAt, serverNow}` or null. The server looks up the caller's specified request, latest request when the ID is omitted, or the current active Available Now request when flagged. Foreign and missing IDs are indistinguishable.
- `create-booking-request`: the review screen supplies an optional `reviewToken` on the existing contract. The server compares it against the actual request snapshot in the same transaction. A changed price, address or applicable cancellation term returns `409 review_changed` and rolls back creation. The token is a comparison only; price and terms remain server-derived.

**Acceptance criteria**

- [ ] The review screen shows barber, service, price, address, and time for Scheduled bookings.
- [ ] A Scheduled draft is revalidated against the current server-provided bounds before submission; stale or newly invalid selections retain the draft and show the server's field error.
- [ ] The screen states that this submission sends a request without collecting payment, and explains the future **hold at submission and charge after acceptance** (`RULE-COPY-01`, `ADR-006`).
- [ ] The screen states the request cannot be edited after submission (`RULE-REQUEST-04`).
- [ ] The applicable cancellation terms are disclosed before submission (`RULE-CANCEL-07`), using server-provided terms consistent with the request-time snapshot; match the reviewed price and terms atomically and test both booking types without describing a hold as a refund.
- [ ] The submit button is disabled while in flight; **a double tap produces one request.**
- [ ] The pending state shows a countdown to expiry.
- [ ] **The countdown does not expire the request** — it re-checks server state, and a client whose app was closed sees the correct terminal state on return.
- [ ] Accepted, declined, expired and cancelled each render distinctly with a next action.
- [ ] `409 active_request_exists` is handled with a message pointing at the existing request, not a generic error.
- [ ] Loading and error states exist; a failed submit does not lose the draft.

**Tests** — a selected time aging inside the minimum before submission; a config change invalidating a draft without losing it; requested-time copy before acceptance; double tap producing one request; countdown reaching zero without a client-side status change; each terminal state rendering; the `409` conflict path.

**Out of scope** — request creation (`P2-T08`); payment UI (`P3-T01`); cancellation (`P3-T08`).

**Sync notes** — Consume P2-T04’s approved live, opaque-cursor pagination and stable ordering for unchanged data under `RULE-DISCOVERY-06`; refresh starts a new traversal after live changes. `P3-T06` adds a payment step to this flow. The screen must be written so a payment-method step can be inserted before submission without a redesign.

---

#### P2-T10 — Barber request inbox query

```yaml
id: P2-T10
title: "Barber request inbox query"
issueType: Task
owner: Andrew
phase: 2
priority: High
jiraKey: TRIMR-53
dependsOn: [P0-T11, P2-T08]
affects: [P2-T11, P2-T12, P2-T13]
knowledgeBase: [ROLE-BARBER, RULE-BARBER-INBOX-01, ADR-008, CFG-BARBER-INBOX-PAGE-SIZE, CFG-DISCOVERY-DISTANCE-BANDS, ENUM-REQUEST-STATUS]
blockedByTbc: [TBC-BARBER-INBOX-PREACCEPTANCE]
labels: [quicktrimr, phase-2, backend, security]
```

**Context**

What a barber sees before deciding. The privacy line sits exactly here: a barber deciding whether to accept needs distance, service, price and timing — **not the client's street address or phone number.** Those are revealed on acceptance (`ROLE-BARBER`), and a barber who declines has learned nothing about where the client lives.

Getting this wrong means every barber who receives a request learns an address, including the ones who decline, which is a far larger exposure than the accepted case.

**Scope**

The read-only `list_barber_booking_requests` RPC returns only the authenticated barber's own unexpired pending requests. The server uses the snapshotted service name, price, client display name, suburb and distance band. Scheduled requests include their requested time. Older complete snapshots without a stored band return null for distance. Rating is null until a client rating source exists. Private access notes, contact information and precise location remain gated by `ROLE-BARBER`.

At request creation, derive and store the band in the same transaction from the checked coverage origin and saved destination. Order the read by expiry and request ID. Filter and index by barber and status, use the configured bounded page size, and return only the safe fields needed by the next page.

**Contract example** — `POST /rest/v1/rpc/list_barber_booking_requests`

```jsonc
// request: {} lists the first page; { "p_request_id": "<uuid>" } checks an individual request.
// Subsequent pages pass p_after_expires_at and p_after_request_id from nextCursor.
// Optional p_limit is checked against CFG-BARBER-INBOX-PAGE-SIZE.
// 200
{ "requests": [
    { "id": "d5e1...", "bookingType": "available_now",
      "serviceName": "Skin Fade", "priceCents": 4500,
      "clientDisplayName": "Sam R.", "clientRating": null,
      "distanceBand": "2-5km", "suburb": "Richmond", "scheduledFor": null,
      "expiresAt": "2026-08-05T04:16:22Z", "status": "pending" }
  ], "serverNow": "2026-08-05T04:12:00Z", "nextCursor": null }
// A foreign or missing request returns the same empty requests array and no cursor.
```

**Acceptance criteria**

- [ ] A barber sees own unexpired pending requests with service, snapshotted price, suburb, display name, saved distance band and expiry; Scheduled includes requested time.
- [ ] **The raw response excludes street address, unit, postcode, phone, email, notes, exact coordinates and precise distance**, with null client rating.
- [ ] **Barber A cannot read a request addressed to barber B**, including by direct request ID. Unauthenticated and non-barber callers are denied.
- [ ] Expired, accepted, declined and cancelled requests are excluded, including elapsed pending requests.
- [ ] The query is filtered and indexed; `EXPLAIN` shows an index scan on barber id and status.
- [ ] Ordering by earliest expiry and request ID is stable across bounded pages for unchanged data.
- [ ] A barber with no requests receives an empty array and null cursor.

**Tests** — assert raw projection and role/ownership denial; stable band after location and price changes; both types and historical null distance; active window boundaries; expiry ordering, continuation and limits; index scan plan.

**Out of scope** — the inbox UI (`P2-T11`); accept and decline (`P2-T12`, `P2-T13`); post-acceptance detail (`P4-T02`).

**Sync notes** — `P2-T11` consumes this paged projection, with no numeric distance or synthetic rating. `P2-T12` and `P2-T13` receive the existing request ID and own their state and eligibility checks. `P4-T02` owns accepted-active details. The P2-T08 create response is unchanged; the private snapshot gains the approved band.

---

#### P2-T11 — Barber request inbox UI

```yaml
id: P2-T11
title: "Barber request inbox UI"
issueType: Story
owner: Andrew
phase: 2
priority: High
jiraKey: TRIMR-54
dependsOn: [P0-T14, P2-T02, P2-T10]
affects: [P2-T12, P2-T14]
knowledgeBase: [RULE-AVAIL-05, RULE-AVAIL-06, RULE-AVAIL-09, RULE-SCHED-02, ENUM-REQUEST-STATUS, RULE-BARBER-INBOX-01]
blockedByTbc: [TBC-AVAIL-ACTIVE-JOB-STATUS]
labels: [quicktrimr, phase-2, mobile]
```

**Context**

A barber decides in seconds, often mid-haircut. The screen has to make the decision information immediate and the expiry unmissable.

`RULE-AVAIL-05` — one active Available Now job — must be visible **before** the barber taps accept, not discovered as a `409` afterwards. A barber who taps accept and is refused has been told the platform is broken.

**Scope**

A list of pending requests with a card per request: service, price, distance band when recorded, suburb, client display name, rating when available, scheduled time where relevant, and a prominent countdown.

Available Now and Scheduled visually distinct — they have different urgencies and different expiry scales.

When the barber holds the job slot under `RULE-AVAIL-09`, other Available Now requests show the reason they cannot be accepted. Use the owner-only `get_barber_request_inbox_page` RPC. It delegates to the `P2-T10` page query and adds a `hasActiveAvailableNowJob` boolean from `private.has_active_available_now_job(barber_id)`. It accepts the same continuation fields (`p_after_expires_at` and `p_after_request_id`), omitted together on the first page. The response remains `{ requests, serverNow, nextCursor }` with the added boolean. It returns no booking details.

Refresh from the first page on screen focus and app foreground. `P6-T02` owns wiring push delivery to refresh the inbox.

Empty state distinguishing "you're not Available Now" — with a link to the toggle — from "you're available and there's nothing yet".

**Acceptance criteria**

- [ ] Pending Available Now and Scheduled requests are listed and visually distinguished.
- [ ] Each card shows service, price, suburb, client display name, and the distance band and rating when available.
- [ ] A countdown to expiry is prominent on each card.
- [ ] **When the server reports that a barber holds the Available Now job slot, other Available Now requests show as unacceptable with the reason** (`RULE-AVAIL-05`, `RULE-AVAIL-09`). Scheduled requests remain unaffected by this slot.
- [ ] An expired request cannot be actioned and updates in place.
- [ ] The list refreshes on focus.
- [ ] The empty state distinguishes "not available" from "available, nothing yet", and the former links to the toggle.
- [ ] Loading and error states exist.
- [ ] No client address or contact detail is rendered.

**Tests** — approval status matrix and owner-only boolean on the raw API response; the occupied slot disabling other Available Now cards with a reason; expiry updating in place; both empty states rendering distinctly; no client address or contact detail in the API response or rendered tree.

**Out of scope** — accept and decline actions (`P2-T14`); replacing the paged request query (`P2-T10`); push delivery (`P6-T02`).

**Sync notes** — Page through the approved P2-T10 projection using its continuation cursor. Refresh starts with the first page. Omit unavailable band and rating. The `P2-T02` session state distinguishes the empty states. `P2-T12` reuses the private job-slot query under its acceptance lock. `P2-T14` adds actions and treats the server as authoritative.

---

#### P2-T12 — Accept booking request

```yaml
id: P2-T12
title: "Accept booking request"
issueType: Task
owner: Andrew
phase: 2
priority: Highest
jiraKey: TRIMR-55
dependsOn: [P0-D04, P0-T07, P2-T01, P2-T03, P2-T08, P2-T10, P2-T11]
affects: [P2-T14, P3-T02, P3-T06, P4-T01, P4-T02, P6-T02]
knowledgeBase: [ADR-009, ADR-010, ADR-013, RULE-REQUEST-05, RULE-AVAIL-05, RULE-AVAIL-07, RULE-AVAIL-09, RULE-RELY-06, ENUM-REQUEST-STATUS, ENUM-BOOKING-STATUS]
blockedByTbc: [TBC-AVAIL-ACTIVE-JOB-STATUS, TBC-AVAIL-ACCEPTANCE-BULK-CLOSURE]
labels: [quicktrimr, phase-2, backend, security]
```

**Context**

**The hardest concurrency problem in the backlog.** `RULE-REQUEST-05` says the first valid acceptance wins, and `RULE-AVAIL-05` says a barber holds one active Available Now job. Both are decided under contention: two devices, a retry, or a barber tapping twice.

**This ticket stops short of Stripe, deliberately.** The old backlog's equivalent captured payment here, which made Phase 2 depend on Phase 3. Acceptance moves the booking to `accepted_pending_payment` (`ENUM-BOOKING-STATUS`) — a status that exists precisely for this gap — and `P3-T06` wires capture in. Until then a booking sits in that status, which is correct and visible.

**Scope**

`accept-booking-request` Edge Function.

Validate: authenticated barber, request addressed to them, status still `pending`, and not past expiry. Expiry is checked against the **server clock**, never a client-supplied time.

Re-check current server-owned restrictions under `RULE-RELY-06` with the shared eligibility helper from `P2-T01` inside the acceptance transaction. Suspension blocks both types; cooldown blocks Available Now only; restricted outside cooldown is permitted. Coordinate with concurrent restriction writers so a stale preflight check cannot accept after a restriction takes effect. Never trust body-supplied standing or cooldown times.

Concurrency: a conditional update that transitions `pending → accepted` only if it is still `pending`, and for an Available Now request use `private.has_active_available_now_job(barber_id)` from `P2-T11` to check the slot under `RULE-AVAIL-09`. Serialize that check on the barber profile lock before creating the booking, in the same transaction as the conditional request update. Keep external calls outside these locks (`RULE-PAY-09`).

On success, create one booking at `accepted_pending_payment` and its service line using the immutable `P2-T08` request snapshot (`ADR-009`). Write the initial `booking_status_history` entry (`ADR-010`). For Available Now, invoke `private.record_available_now_request_outcome(request_id, 'accepted')` from `P2-T03` inside that transaction to make the current active session `busy`. Close the barber's other pending Available Now requests as `expired` at or after their deadline or `declined` before it (`RULE-AVAIL-07`). Bulk closure does not invoke a miss/response outcome hook. Scheduled acceptance leaves other requests and the Available Now session alone.

Append an audit entry for the acceptance and each request closed because of it (`ADR-013`). The affected clients read their own terminal requests through the existing client status projection.

**Contract example** — `accept-booking-request`

```jsonc
// request
{ "requestId": "d5e1..." }

// 200
{ "requestId": "d5e1...", "bookingId": "9a02...",
  "requestStatus": "accepted", "bookingStatus": "accepted_pending_payment" }

// 409 — someone or something got there first
{ "error": "request_not_pending" }

// 409 — RULE-AVAIL-05
{ "error": "active_job_exists" }

// 409 — RULE-RELY-06 now prevents accepting this booking type
{ "error": "barber_unavailable" }

// 403 — request not addressed to this barber
{ "error": "forbidden" }
```

**Acceptance criteria**

- [ ] A valid acceptance creates a booking at `accepted_pending_payment`, copies the request's saved money to the booking and its service line, and marks the request `accepted`.
- [ ] **Under real parallel acceptance attempts on one request, exactly one succeeds** and the rest receive `409 request_not_pending`. Tested with genuine concurrency and repeated runs, not sequential calls.
- [ ] **A barber holding an active Available Now job cannot accept a second** — tested under parallel attempts on two different requests.
- [ ] An expired request cannot be accepted; expiry is evaluated on the server clock.
- [ ] Current reliability restrictions are checked atomically with acceptance; `409 barber_unavailable` creates no booking/history/capture success. Test both booking types, cooldown boundaries and real parallel restriction-versus-acceptance attempts with a consistent transaction ordering.
- [ ] A request addressed to another barber returns 403.
- [ ] `booking_status_history` records the transition with actor and reason.
- [ ] The Available Now session transitions to `busy` through `P2-T03`, not by writing the status directly.
- [ ] Available Now acceptance closes other pending Available Now requests as `expired` or `declined` at their deadline boundary (`RULE-AVAIL-07`) without outcome receipts. Their clients see the terminal states. Scheduled acceptance leaves the queue open.
- [ ] **No Stripe call is made** and no lock is held across an external call.
- [ ] An audit log is written.

**Tests** — N parallel accepts on one request, repeated, asserting exactly one winner every run; parallel accepts on two requests by one barber, asserting one active job; expiry boundary at, just inside and just outside; cross-barber 403; assertion that no Stripe call occurs.

**Out of scope** — payment capture (`P3-T02`, wired by `P3-T06`); the accept UI (`P2-T14`); notifications (`P6-T02`).

**Sync notes** — `P3-T06` extends this into capture and releases authorisations for requests closed by another acceptance. Bulk-closure audit entries identify the accepted request and the closed request for reconciliation. The `accepted_pending_payment` status is the seam between these tickets, and admin (`P5-T04`) must be able to see a booking stuck in it. `P6-T02` delivers notifications for the closed requests.

---

#### P2-T13 — Decline booking request

```yaml
id: P2-T13
title: "Decline booking request"
issueType: Task
owner: Andrew
phase: 2
priority: High
jiraKey: TRIMR-56
dependsOn: [P2-T03, P2-T08, P2-T10, P2-T12]
affects: [P2-T14, P2-T15, P3-T06]
knowledgeBase: [ADR-013, RULE-REQUEST-05, RULE-REQUEST-06, RULE-REQUEST-07, RULE-AVAIL-03, ENUM-REQUEST-STATUS]
blockedByTbc: [TBC-REQUEST-DECLINE-REASON]
labels: [quicktrimr, phase-2, backend]
```

**Context**

The counterpart to acceptance, and simpler because nothing is created — but it still resets the consecutive-miss counter (`RULE-AVAIL-03`), which is the difference between a barber who declines politely and one who ignores requests.

Like `P2-T12`, it stops short of Stripe. `RULE-REQUEST-06` cancels the authorisation on decline, and `P3-T06` wires that in.

**Scope**

`decline-booking-request` Edge Function.

Validate authenticated barber, request addressed to them, still `pending`, not expired.

Transition `pending → declined` conditionally under the same lock order as `P2-T12`. The earlier valid transition determines the outcome. The other action returns `409 request_not_pending`.

Reset the consecutive-miss counter via `P2-T03` — a decline is a response, not a miss.

Use `private.record_available_now_request_outcome(request_id,'declined')` in the same
transaction as the conditional request transition. The source-session receipt makes
duplicate delivery idempotent. Do not call it for requests bulk-closed by another acceptance.

The optional reason is `too_far`, `unavailable`, `service_unavailable` or `other` under `RULE-REQUEST-07`. A supplied code is recorded in the internal decline audit. Unsupported values receive a `reason` field error. Clients see the declined status.

Audit log.

**Contract example** — `decline-booking-request`

```jsonc
// request
{ "requestId": "d5e1...", "reason": "too_far" }

// 200
{ "requestId": "d5e1...", "status": "declined" }

// 409 — already resolved
{ "error": "request_not_pending" }

// 403
{ "error": "forbidden" }
```

**Acceptance criteria**

- [ ] A barber can decline a pending request addressed to them.
- [ ] **The first valid transition wins an accept–decline race.** If acceptance wins, the request stays `accepted` with one booking and decline returns `409`. If decline wins, the request stays `declined`, there is no booking, and acceptance returns `409`.
- [ ] An expired or already-resolved request returns `409 request_not_pending` in the shared error envelope; read permitted current state separately rather than adding a status property to the error.
- [ ] A request addressed to another barber returns 403.
- [ ] **Declining resets the consecutive-miss counter** (`RULE-AVAIL-03`).
- [ ] Each allowed reason code is recorded when supplied, omission succeeds, and unsupported values return a field-level `422`. Clients cannot read the audit code.
- [ ] The client sees the declined state on their pending screen.
- [ ] An audit log is written.
- [ ] No Stripe call is made.

**Tests** — real simultaneous accept and decline in both lock orders, repeated; duplicate declines; miss-counter reset on the original Available Now session; Scheduled and bulk closures preserve their distinct outcomes; cross-barber 403; deadline and reason validation; raw client status and audit denial.

**Out of scope** — authorisation cancellation (`P3-T06`); the decline UI (`P2-T14`); reliability consequences, which decline does not incur.

**Sync notes** — `P3-T06` adds authorisation cancellation to this path. Use `P2-T12`'s barber-profile-first lock order before locking or updating the request. `P2-T14` may omit the reason when calling this endpoint.

---

#### P2-T14 — Barber accept and decline UI

```yaml
id: P2-T14
title: "Barber accept and decline UI"
issueType: Story
owner: Andrew
phase: 2
priority: High
jiraKey: TRIMR-57
dependsOn: [P2-T11, P2-T12, P2-T13]
affects: [P4-T02]
knowledgeBase: [ROLE-BARBER, RULE-REQUEST-05, RULE-REQUEST-07, RULE-AVAIL-05, RULE-RELY-06, RULE-COPY-01, ENUM-REQUEST-STATUS, ENUM-BOOKING-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-2, mobile]
```

**Context**

Two buttons over a genuinely concurrent backend. A request can expire or be resolved from another session while a barber is deciding. Report the server's conflict without guessing which event occurred.

**Scope**

Accept and decline actions on the `P2-T11` cards, with a confirmation on accept — accepting commits the barber to travelling to an address.

Buttons disabled while in flight, and both disabled once either is tapped.

Every backend outcome mapped to a specific message: `409 request_not_pending` reads as "this request is no longer available", `409 active_job_exists` as "finish your current job first".

For `409 barber_unavailable`, refresh the barber's own standing and show the applicable cooldown or suspension explanation from server truth (`RULE-RELY-06`). Do not claim that restricted always means banned, or offer a client timer as a way to lift the restriction. Decline remains available when otherwise valid.

Refresh the inbox after either successful action. Use the acceptance response's booking ID to open the barber's booking status. Read the ID and status from the existing owner-scoped booking policy (`ROLE-BARBER`). The booking details and their privacy checks remain in `P4-T02`.

Copy must not imply the client has been charged (`RULE-COPY-01`) — at this point nothing has been captured.

**Acceptance criteria**

- [ ] A barber can accept and decline from the inbox.
- [ ] Accept requires a confirmation.
- [ ] Buttons are disabled while in flight; **a double tap produces one call.**
- [ ] `409 request_not_pending` and `409 active_job_exists` each render a specific, non-technical message.
- [ ] `409 barber_unavailable` renders the current reliability explanation and refreshes standing; test cooldown, suspended and stale-screen outcomes without disabling an otherwise valid decline.
- [ ] An expired request cannot be actioned and updates in place.
- [ ] The list refreshes after either action and the accepted booking is reachable.
- [ ] No copy implies the client has been charged.
- [ ] Loading and error states exist.

**Tests** — double tap producing one call; each `409` mapping to its message; expiry during the decision rendering correctly.

**Out of scope** — the functions (`P2-T12`, `P2-T13`); booking detail (`P4-T02`).

**Sync notes** — `P2-T13` permits omitting the optional reason. `P3-T06` introduces a capture-failure outcome that this screen must also render. `P4-T02` extends the barber booking route from the status handoff to the authorized details.

---

#### P2-T15 — Booking request expiry

```yaml
id: P2-T15
title: "Booking request expiry"
issueType: Task
owner: Andrew
phase: 2
priority: High
jiraKey: TRIMR-58
dependsOn: [P0-D07, P2-T03, P2-T08]
affects: [P3-T06, P4-T01]
knowledgeBase: [ADR-011, ADR-013, RULE-AVAIL-06, RULE-SCHED-02, RULE-REQUEST-05, RULE-REQUEST-06, RULE-AVAIL-03, ENUM-REQUEST-STATUS, CFG-AVAIL-EXPIRY-MIN, CFG-SCHED-EXPIRY-HOURS, CFG-REQUEST-EXPIRY-WORKER-OPERATIONS, RULE-OPS-REQUEST-EXPIRY-VERIFICATION]
blockedByTbc: []
labels: [quicktrimr, phase-2, backend]
```

**Context**

`RULE-AVAIL-06` and `RULE-SCHED-02` expire unanswered requests. Without this, a client's authorisation is held indefinitely against a request nobody will answer.

**No client-side timers** (`ADR-011`). The countdown in `P2-T09` is display; this is the mechanism. A client who force-quits the app must still have their request expire and their hold released.

It stops short of releasing the hold — `RULE-REQUEST-06` cancels the authorisation, and `P3-T06` wires that in.

**Scope**

Expiry through Supabase `pg_cron` bounded indexed due-request sweeps (`ADR-011`), using
persisted deadlines from `CFG-AVAIL-EXPIRY-MIN` and `CFG-SCHED-EXPIRY-HOURS`. Own the
versioned schedule, protected handler, safe run evidence and operational configuration in this
slice. Prove sub-minute scheduling lateness under a stated peak workload without changing the
business expiry deadline; no recurring cron row per request or mobile-supplied clock.
Use the approved worker settings in `CFG-REQUEST-EXPIRY-WORKER-OPERATIONS` and
verify under `RULE-OPS-REQUEST-EXPIRY-VERIFICATION`.

Transition `pending → expired` **conditionally**, so a request accepted a second before the job fires is not overwritten. The schedule is a hint; the database is the truth (`ADR-011`).

Idempotent: firing twice leaves identical state.

Increment the consecutive-miss counter via `P2-T03` — an expiry is a miss.

For unanswered Available Now expiry, use
`private.record_available_now_request_outcome(request_id,'expired')` in the same
transaction. Scheduled expiry and bulk closure under RULE-AVAIL-07 do not produce
Available Now misses; a replay consumes the same source-session receipt.

**A reconciliation sweep** that catches requests past expiry which the primary sweep missed,
including missing work records and interrupted claims. Recover from authoritative request state,
not only existing job rows, and monitor oldest overdue requests plus an independent scheduler
heartbeat. Reuse the original operation identity. `P3-T06` integrates durable authorisation
release; this ticket must expose the recoverable expiry outcome without making a Stripe call.

Audit log per expiry.

**Contract example** — `expire-booking-request`, using the existing shared server-only contract:

```jsonc
// request
{ "requestId": "d5e1..." }

// 200 — due and pending
{ "requestId": "d5e1...", "applied": true, "status": "expired" }

// 200 — later delivery after a committed acceptance
{ "requestId": "d5e1...", "applied": false, "status": "accepted" }

// 403 — caller lacks server authorization
{ "error": "forbidden" }
```

**Acceptance criteria**

- [ ] An unanswered Available Now request expires at `CFG-AVAIL-EXPIRY-MIN`; a Scheduled one at `CFG-SCHED-EXPIRY-HOURS`.
- [ ] Values come from config; **no literal appears in the logic.**
- [ ] **A request accepted just before the job fires is not overwritten** — the conditional update is proven with a deliberate race.
- [ ] **Firing the same expiry twice leaves identical state.**
- [ ] Expiry increments the consecutive-miss counter (`RULE-AVAIL-03`).
- [ ] **A reconciliation sweep catches a deliberately dropped schedule** — demonstrated, not asserted.
- [ ] The client sees the expired state without having the app open at expiry time.
- [ ] An audit log is written per expiry.
- [ ] No Stripe call is made.

**Tests** — expiry boundary at, just inside and just outside; committed acceptance survives a
stale expiry; repeated real parallel accept/expiry races assert one legal committed outcome,
never unconditional acceptance priority or a new grace period; duplicate fire and miss-counter
idempotency; deliberately skipped primary work and missing work records recovered by
reconciliation; stopped-cron/interrupted-claim recovery; config change altering timing without
a code change; peak-load latency, independent heartbeat/overdue alerts and worker API denial.

**Out of scope** — authorisation cancellation (`P3-T06`); auto-completion, a different workflow (`P4-T11`).

**Sync notes** — this is one of seven scheduled-work consumers of `ADR-011`, not a separate
engine. Follow `P2-T12`'s barber-profile-first lock order for expiry transitions. The race-test correction follows the existing conditional transition and
`RULE-REQUEST-05`; it does not permit acceptance of expired requests. `P3-T06` adds durable,
idempotent authorisation release and provider reconciliation to this path.

---
## Phase 3 — Payments, Earnings, Cancellations & Payouts

**Ownership:** Andrew owns all 12 Phase 3 tickets under `RULE-DEV-PHASE3-OWNERSHIP`. [Phase 3 Jira epic (TRIMR-59)](https://tetrias-tech.atlassian.net/browse/TRIMR-59).

**Goal:** an accepted request captures money, creates an earning, can be refunded under the cancellation rules, and can be batched for payout.

**This is the phase where mistakes cost money and some of them are irreversible.** A Stripe transfer to a barber's bank cannot be recalled. Every ticket here is idempotent on a server-derived key, and no ticket holds a database lock across a Stripe call.

**Gate:** a request is authorised at creation, captured on acceptance, produces a balanced earning, survives a duplicate call without double-charging, and can be refunded to a number that reconciles with what Stripe actually took.

---

#### P3-T01 — Payment authorisation

```yaml
id: P3-T01
title: "Payment authorisation"
issueType: Task
owner: Andrew
phase: 3
priority: Highest
jiraKey: TRIMR-60
dependsOn: [P0-D02, P0-T18, P2-T08]
affects: [P3-T02, P3-T03, P3-T06, P3-T07]
knowledgeBase: [ADR-006, ADR-009, ADR-013, RULE-PAY-01, RULE-PAY-02, RULE-PAY-04, RULE-PAY-06, RULE-PAY-08, RULE-PAY-09, RULE-PAY-10, RULE-PAY-11, RULE-PAY-12, RULE-PAY-14, ENUM-PAYMENT-STATUS, CFG-COMMISSION-PCT]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, stripe, security]
```

**Context**

`ADR-006` — the client's card is authorised when they submit, so the barber never accepts a job whose payment then fails.

**The amount comes from the booking request's snapshot** (`RULE-PAY-01`, `P2-T08`), never from the request body and never from a live price lookup. A client who modifies the app cannot choose what they pay, and a barber who changes prices between request and acceptance cannot change it either.

`P0-D02` gates this because the commission basis and Stripe fee absorption determine what is actually authorised and how it later splits.

**Scope**

`create-payment-authorisation` Edge Function.

Read the amount from the booking request snapshot. Create a **manual-capture** PaymentIntent for that amount bound to the client's request. `RULE-PAY-11` forbids a client card-processing surcharge: do not inflate the amount with an estimated Stripe fee.

A `payments` row keyed to the request, statuses through `ENUM-PAYMENT-STATUS`, all amounts integer cents (`ADR-009`).

Collect the card for this request using Stripe’s mobile SDK. Use the owning client’s request-bound PaymentIntent for 3D Secure and retries, verify the hold with Stripe, and reconcile late or unusable holds under `RULE-PAY-14`. QuickTrimr never handles card numbers.

**A deterministic, server-derived idempotency key** — derived from the request id, never client-supplied (`RULE-PAY-04`). A client-chosen key can be varied and defeats the guard entirely.

Handle: card declined, authentication required, insufficient funds, and Stripe unavailable — each a distinct, safe error.

Record the authorisation's expiry, which `P0-T18` established and `P0-D08` bounded, so a Scheduled booking cannot be confirmed against a dead hold.

Audit log. Never log a card number, a full payload, or a secret (`RULE-PAY-10`).

**Contract example** — `create-payment-authorisation`

```jsonc
// prepare — return the owning client's SDK credential for the single request-bound intent
{ "bookingRequestId": "d5e1...", "operation": "prepare" }

// 200 — ready for the SDK, or resume its authentication via the same intent
{ "paymentId": "p820...", "status": "requires_authorisation",
  "clientSecret": "<Stripe intent client secret>", "authenticationRequired": false }

// verify — provider state is retrieved using the stored intent
{ "bookingRequestId": "d5e1...", "operation": "verify" }

// 200
{ "paymentId": "p820...", "status": "authorised", "amountCents": 4500,
  "authorisationExpiresAt": "2026-08-12T04:11:22Z" }

// 402 — declined
{ "error": "card_declined" }

// 402 — insufficient funds is a distinct safe error
{ "error": "insufficient_funds" }

// 402 — SCA
{ "error": "authentication_required" }

// 409 — the request cannot be authorised or the verified hold cannot cover it
{ "error": "request_not_pending" }
{ "error": "authorisation_window_unavailable" }

// 502
{ "error": "stripe_unavailable" }
```

**Acceptance criteria**

- [ ] A PaymentIntent is created with **manual capture**, for the amount on the request snapshot.
- [ ] **An amount in the request body is ignored** — proven by sending a different one and asserting the authorised amount matches the snapshot.
- [ ] Amounts are integer cents throughout; no float appears in the path.
- [ ] **The idempotency key is derived from the request id server-side** — a client-supplied key is ignored.
- [ ] **A duplicate call authorises once** — proven against the Stripe test dashboard showing one PaymentIntent.
- [ ] Card declined, authentication required, insufficient funds and Stripe unavailable each return distinct, safe errors.
- [ ] The authorisation expiry is recorded on the payment row.
- [ ] **No card number, full Stripe payload or secret is logged**, verified by inspecting logs after a run.
- [ ] A failed authorisation leaves the request in a defined state the client can retry from.
- [ ] An audit log is written.

**Tests** — duplicate call asserted against the Stripe dashboard as one intent; body amount ignored; each failure path returning its own error; the recorded expiry matching Stripe; a log scan asserting no card data.

**Out of scope** — capture (`P3-T02`); wiring into request creation (`P3-T06`); refunds (`P3-T07`).

**Sync notes** — `P3-T02` captures what this authorises and `P3-T07` refunds it. The request-keyed `payments` row and Stripe intent identity feed capture (`P3-T02`), verified events (`P3-T03`) and refunds (`P3-T07`). `P3-T06` embeds the SDK flow, gates unpaid requests from the barber and reconciles holds on request lifecycle transitions.

---

#### P3-T02 — Payment capture

```yaml
id: P3-T02
title: "Payment capture"
issueType: Task
owner: Andrew
phase: 3
priority: Highest
jiraKey: TRIMR-61
dependsOn: [P0-D02, P2-T12, P3-T01]
affects: [P3-T04, P3-T06, P5-T04, P5-T09, P6-T02]
knowledgeBase: [ADR-006, ADR-009, ADR-010, ADR-011, ADR-013, RULE-PAY-03, RULE-PAY-04, RULE-PAY-05, RULE-PAY-06, RULE-PAY-09, RULE-PAY-11, RULE-PAY-12, RULE-PAY-13, RULE-PAY-15, RULE-NOTIF-02, RULE-COPY-01, ENUM-PAYMENT-STATUS, ENUM-BOOKING-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, stripe, security]
```

**Context**

The moment money actually moves. `RULE-PAY-04` — capture is idempotent, a duplicate call charges once — is the single most important assertion in this backlog, because the failure is a real client charged twice for one haircut.

`RULE-PAY-05` is the second: **a failed capture must never leave a booking confirmed with no money.** The `accepted_pending_payment` status exists for exactly this window, and a booking that sticks there is a real operational state admin must be able to see and act on.

`RULE-PAY-09` — no database lock across the Stripe call. Holding a booking row locked while Stripe is slow will exhaust connections under any real load.

**Scope**

`capture-authorised-payment` Edge Function.

Validate the payment is `authorised`, its booking is `accepted_pending_payment`, and the authorisation has not expired.

Capture with a **deterministic, server-derived idempotency key** based on the payment id.

On success: `payments` to `captured`, booking to `paid_confirmed`, `booking_status_history` written (`ADR-010`).

On failure: `payments` to `capture_failed`, booking **stays** `accepted_pending_payment`, and both parties are told. A defined, recoverable state — never a silent confirmation.

On an **expired authorisation**, a distinct error, because the recovery is different: the client must re-authorise, not retry.

Sequence so that no lock is held across the Stripe call: persist a pending operation and release, call Stripe, then apply the result conditionally. Reconcile uncertain responses against Stripe before retrying the same operation. Keep the approved QuickTrimr sandbox boundary.

Stripe is the source of truth (`RULE-PAY-06`). The webhook in `P3-T03` reconciles anything this path misses. `RULE-PAY-11`'s processing fee is a QuickTrimr cost, not a barber-net deduction; reconcile against actual Stripe-reported processing fees, never the KB's illustrative fee.

**Contract example** — `capture-authorised-payment`

```jsonc
// request
{ "paymentId": "p820..." }

// 200
{ "paymentId": "p820...", "status": "captured", "capturedCents": 4500,
  "bookingStatus": "paid_confirmed" }

// 200 — already captured, idempotent no-op
{ "paymentId": "p820...", "status": "captured", "capturedCents": 4500,
  "bookingStatus": "paid_confirmed", "idempotent": true }

// 402 — capture failed; booking deliberately stays accepted_pending_payment
{ "error": "capture_failed" }

// 409 — authorisation expired; client must re-authorise
{ "error": "authorisation_expired" }
```

**Acceptance criteria**

- [ ] A valid capture moves the payment to `captured` and the booking to `paid_confirmed`, writing status history.
- [ ] **A duplicate capture call charges once** — proven against the Stripe test dashboard showing a single charge, not one per call.
- [ ] **Parallel capture calls on one payment produce exactly one charge** — real concurrency, repeated runs.
- [ ] The idempotency key is derived server-side from the payment id.
- [ ] **A failed capture leaves the booking at `accepted_pending_payment`** and the payment at `capture_failed` — never a confirmed booking with no money. Proven by a simulated provider capture error (`RULE-PAY-13`), not an authorisation decline, refund failure or dispute.
- [ ] An expired authorisation returns `409 authorisation_expired`, distinct from a decline.
- [ ] **No database lock is held across the Stripe call** — demonstrated by the code path and by a load test that does not exhaust connections.
- [ ] Both parties can see a durable in-app notice for success and confirmed failure on their existing status screens. Other users cannot read the event; concurrent duplicate responses write it once (`RULE-PAY-15`).
- [ ] Amounts are integer cents and match the authorised amount.
- [ ] An audit log is written for success and for failure.

**Tests** — duplicate and parallel capture asserted against the Stripe dashboard as one charge; capture failure by simulating the provider capture error at the Stripe boundary (`RULE-PAY-13` — no Stripe test card authorises then fails at capture), asserting the payment reaches `capture_failed`, the booking status stays `accepted_pending_payment`, both parties are notified and an audit log is written; expired authorisation path; a concurrency load test asserting no lock is held across the external call.

**Out of scope** — wiring capture into acceptance (`P3-T06`); the webhook (`P3-T03`); earnings (`P3-T04`).

**Sync notes** — `P3-T06` calls this from the acceptance path. `P3-T04` creates the earning from a successful capture. `P5-T04` must surface bookings stuck at `accepted_pending_payment`, because that is where a capture failure leaves them. `P6-T02` reuses the persisted capture outcome event for push delivery.

---

#### P3-T03 — Stripe webhook router

```yaml
id: P3-T03
title: "Stripe webhook router"
issueType: Task
owner: Andrew
phase: 3
priority: Highest
jiraKey: TRIMR-62
dependsOn: [P0-D05, P0-T18, P1-T09, P3-T01, P3-T02]
affects: [P3-T04, P3-T07, P3-T10, P3-T11, P5-T09]
knowledgeBase: [ADR-011, ADR-013, RULE-PAY-06, RULE-PAY-07, RULE-PAY-10, RULE-PAY-16, RULE-EARN-05, RULE-EARN-06, RULE-EARN-07, ENUM-PAYMENT-STATUS, CFG-STRIPE-WEBHOOK-WORKER]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, stripe, security]
```

**Context**

`RULE-PAY-06` — Stripe is the source of truth. The webhook is how QuickTrimr learns about anything that happens outside a request it made: an asynchronous capture result, a dispute, a payout failure, a refund settling.

This **extends the handler from `P1-T09`** rather than creating a second endpoint. That handler already established signature verification and event deduplication; adding a second endpoint means two places to get verification wrong.

**Every webhook is delivered more than once.** Stripe retries on any non-2xx and sometimes on a 2xx it did not see. Deduplication is not defensive coding here, it is the specified behaviour.

**Scope**

Extend the `P1-T09` handler to route payment events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `charge.refunded`, `charge.dispute.created`, and the Connect payout events `P3-T11` needs.

For connected-account bank payouts, route `payout.created`, `payout.updated`, `payout.paid` and `payout.failed` with verified account context and the persisted payout-to-item mapping. Reconcile cancellation from the provider's current payout state as well. Transfer success is not bank payment. `P3-T11` integrates the payout projection/reconciliation handlers here; unknown IDs or account mismatches must never credit an earning. Duplicate/out-of-order events, including a bank failure after `paid`, reconcile current provider state without overwriting immutable audit history.

Signature verification before any parsing (`RULE-PAY-07`). An unverified body is not data and is not logged as though it were.

Deduplicate on the Stripe event id, persisted. A replayed event is a no-op.

**Handlers are idempotent and order-independent.** Stripe does not guarantee ordering, so a `succeeded` arriving after a locally applied capture must reconcile rather than double-apply.

Fast acknowledgement, with slow work deferred — a handler that exceeds Stripe's timeout triggers a retry storm.

Save only the verified event identity, type and resource references before acknowledging financial events. Reconcile current Stripe state under `RULE-PAY-16`. Use the bounded worker, retry and benchmark settings in `CFG-STRIPE-WEBHOOK-WORKER`.

Unrecognised event types acknowledged and logged, never errored: a 500 on an event QuickTrimr does not care about causes Stripe to retry it indefinitely.

Safe logging: event type and id only (`RULE-PAY-10`).

**Contract example** — reuse the signed request and acknowledgement examples in `P1-T09`. A valid payment event receives `200 { "received": true }` once its receipt is durable. A replay of that event receives `200 { "received": true, "duplicate": true }`. A missing or invalid signature receives `400 { "error": "invalid_signature" }`.

**Acceptance criteria**

- [ ] Payment, refund, dispute and payout events are routed to handlers.
- [ ] Connected-account payout routing preserves verified account/payout identity, rejects mismatched mappings, and supports late bank failure plus duplicate/out-of-order reconciliation; it never treats a transfer event as bank payment.
- [ ] **An invalid or missing signature returns 400, parses nothing, and writes nothing.**
- [ ] **A replayed event id produces exactly one effect** — verified by delivering the same event three times and asserting identical state.
- [ ] Handlers are order-independent — a `succeeded` arriving after a local capture reconciles instead of double-applying.
- [ ] An unrecognised event type is acknowledged with 200 and logged, not errored.
- [ ] The warmed endpoint meets the approved p99 acknowledgement target under 100 simultaneous signed deliveries while reconciliation is paused.
- [ ] No full payload, card detail or secret is logged.
- [ ] Events that change state write audit logs.
- [ ] Handler failures are logged with enough detail to replay, without leaking data.

**Tests** — tampered signature rejected; same event delivered three times producing one effect; out-of-order delivery reconciling; unknown event type acknowledged; a timing assertion on acknowledgement latency; connected-account identity/mapping mismatches rejected. `P3-T11` supplies live transfer-versus-payout and paid-then-failed integration cases, not a second endpoint.

**Out of scope** — Connect account events (`P1-T09`); refund initiation (`P3-T07`); payout processing (`P3-T11`).

**Sync notes** — `P3-T04` and `P3-T10` preserve financial review holds. `P3-T07` binds approved refund operations to Stripe refund IDs for reconciliation. `P3-T11` populates the account-scoped payout mapping and checks holds before moving funds. `P5-T09` surfaces provider review records. Adding an event type means adding an idempotent handler, never a new Stripe endpoint.

---

#### P3-T04 — Barber earnings

```yaml
id: P3-T04
title: "Barber earnings"
issueType: Task
owner: Andrew
phase: 3
priority: High
jiraKey: TRIMR-63
dependsOn: [P0-D02, P0-D03, P0-T10, P3-T02, P3-T03]
affects: [P3-T05, P3-T07, P3-T10, P4-T09, P4-T11, P5-T09]
knowledgeBase: [ADR-009, ADR-013, RULE-EARN-01, RULE-EARN-02, RULE-EARN-03, RULE-CANCEL-07, RULE-PAY-08, RULE-PAY-11, RULE-PAY-16, ENUM-EARNING-STATUS, CFG-COMMISSION-PCT]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, database]
```

**Context**

What the barber is owed, held separate from what the client paid. `KB §11` keeps `payments` and `barber_earnings` as different tables because commission separates those amounts. Stripe payment-processing fees reduce **QuickTrimr's share**, not the barber's entitlement (`RULE-PAY-11`); merging these numbers loses the ability to reconcile them.

`RULE-EARN-01` — one earning per booking, enforced by the unique constraint from `P0-T10`. A duplicate earning is a barber paid twice, which is the irreversible direction.

The earning starts `pending`. Service completion releases it; the approved cancellation exception releases only the adjusted inconvenience amount after cancellation and refund success (`RULE-EARN-02`, `RULE-CANCEL-07`). An open dispute blocks either path (`RULE-EARN-03`).

**Scope**

`create-barber-earning`, called on successful capture.

Amounts derived from the **booking's snapshots** (`ADR-009`) and the commission rule from `P0-D02`: gross, commission, barber net, all integer cents.

At initial capture, service gross minus commission equals original barber net exactly. Commission is rounded down using the booking's snapshotted percentage, never today's config. Subsequent refunds/cancellations preserve those snapshots but reconcile the adjusted amounts: captured gross equals refunded amount plus adjusted barber entitlement plus retained commission. QuickTrimr's post-processing position is retained commission minus the actual retained processing fee; never deduct that fee from barber net (`RULE-PAY-11`, `RULE-CANCEL-07`).

Idempotent on booking id — a repeated call returns the existing earning.

`release-barber-earning` moving `pending → available` only after a server-verified eligible outcome: completion (`P4-T09`, `P4-T11`), the cancellation/refund-success exception (`P3-T07`, `RULE-CANCEL-07`), or an already-specified eligible admin dispute resolution (`P5-T07`). Refuse while a dispute is open. The cancellation caller must supply no trusted client assertion: verify persisted cancellation/refund state and the adjusted earning; never release the original service net as well. `P3-T07` owns the cancellation integration, not this ticket.

Audit log on creation and release. Persist the server time of the transition to `available` for the payout cut-off in `P3-T10`.

**Contract example** — `create-barber-earning`

```jsonc
// 200 — created
{ "earningId": "e44b...", "bookingId": "9a02...", "status": "pending",
  "grossCents": 4500, "commissionCents": 900, "barberNetCents": 3600,
  "commissionPctSnapshot": 20 }

// 200 — already exists, idempotent
{ "earningId": "e44b...", "status": "pending", "idempotent": true }

// 409 — release attempted while a dispute is open
{ "error": "dispute_open" }
```

**Acceptance criteria**

- [ ] An earning is created on successful capture, at `pending`, from the booking snapshots.
- [ ] **At initial capture, gross minus commission equals original barber net exactly**; after a refund/cancellation, captured gross equals refunded amount plus adjusted barber entitlement plus retained commission. Assert both identities in integer cents without mutating the original snapshots.
- [ ] The commission percentage used is the **booking's snapshot**, not the current config value.
- [ ] Stripe fee treatment follows `RULE-PAY-11` and is applied, not improvised.
- [ ] **A second earning cannot be created for a booking** — enforced by the unique constraint and proven under parallel calls.
- [ ] A repeated create returns the existing earning without a second row.
- [ ] `release-barber-earning` verifies the eligible server-owned outcome per `RULE-EARN-02`; for cancellation it rejects pending/failed refunds and releases only the adjusted inconvenience amount, never the original service net as well.
- [ ] **A release attempt while a dispute is open returns `409 dispute_open`** and leaves the earning `pending` (`RULE-EARN-03`).
- [ ] All amounts are integer cents; no float appears anywhere.
- [ ] Audit logs are written on creation and every status change.

**Tests** — arithmetic reconciliation across several prices including ones that do not divide evenly, asserting the `P0-D02` rounding direction; parallel create producing one earning; release blocked by an open dispute; a snapshot-versus-current-config test proving the snapshot wins after the config changes; cancellation release rejected until refund success, with no fake completion or second entitlement.

**Out of scope** — the earnings screen (`P3-T05`); payout batching (`P3-T10`); completion triggers (`P4-T09`, `P4-T11`).

**Sync notes** — the tickets in `affects` read or adjust this row. `P3-T07` records the approved cancellation on the provider refund mapping and persists its adjusted earning before calling release. Completion and dispute writers lock the booking before changing release evidence. `P3-T10` uses the server-recorded `available_at` and retains the `RULE-PAY-16` payout hold. Preserve request-time snapshots separately from adjustments, and keep `P0-D02` service rounding distinct from `P0-D03` cancellation rounding.

---

#### P3-T05 — Barber earnings and balance screen

```yaml
id: P3-T05
title: "Barber earnings and balance screen"
issueType: Story
owner: Andrew
phase: 3
priority: Medium
jiraKey: TRIMR-64
dependsOn: [P0-D05, P0-T14, P1-T08, P3-T04, P3-T11]
affects: []
knowledgeBase: [RULE-EARN-02, RULE-EARN-04, RULE-EARN-05, RULE-EARN-07, RULE-CANCEL-07, RULE-COPY-01, ENUM-EARNING-STATUS, CFG-BARBER-EARNINGS-PAGE-SIZE]
blockedByTbc: []
labels: [quicktrimr, phase-3, mobile]
```

**Context**

**`RULE-EARN-04` is the whole point of this screen.** "Available" is a QuickTrimr balance, not money in a bank account, and the gap between them is the most likely support complaint on the platform. A barber who reads "available: $340" and checks their bank on Tuesday concludes QuickTrimr has not paid them.

`RULE-COPY-01` binds the copy here. This screen distinguishes when processing is scheduled from the estimated bank-arrival date, without promising arrival before Stripe confirms it. `P0-D05` defines the policy; `P3-T11` provides the live payout projection.

**Scope**

An earnings screen in the barber journey: pending, available, queued for payout, and paid-out totals, plus a list of recent earnings with per-booking detail.

Totals cover earnings in each current status across all time. Earnings history includes reversed entries and pages newest first using `CFG-BARBER-EARNINGS-PAGE-SIZE`.

**Explicit copy** distinguishing a QuickTrimr balance from a bank balance, and the **next scheduled processing date**, labelled with Australia/Sydney timezone, from `RULE-EARN-07`. Show Stripe's estimated bank-arrival date only when known and label it as an estimate. Show payout status, retry eligibility, action-required holds and corrective guidance; a blocked item must not promise payment next Monday. Transfer success alone never renders as bank-paid. Standard Connect/payout fees do not reduce the displayed barber entitlement.

Each earning links to its booking, showing gross, commission and net — a barber who cannot see the commission on a specific job will ask, and the answer should be on the screen.

For the `RULE-EARN-02` cancellation exception, identify the amount as an inconvenience earning on a cancelled booking, not a completed service. Show its adjusted entitlement and zero retained commission; test this alongside pending/available states without claiming bank payment.

Money rendered from integer cents through one formatter.

A barber with no earnings gets an empty state explaining when the first one appears.

RLS: a barber sees only their own earnings.

**Contract example** — `POST /rest/v1/rpc/get_barber_earnings` with a barber session and `{}`. The first page includes the existing own-barber payout projection. An older page sends both `p_before_created_at` and `p_before_id` from `nextCursor` and returns `summary: null`. Only the caller's earnings are available. Other roles receive a permission error.

```json
{
  "summary": {
    "totals": { "pending": 3600, "available": 0, "queued_for_payout": 0, "paid_out": 0 },
    "payout": {
      "timezone": "Australia/Sydney",
      "nextProcessingAt": "2026-12-06T23:00:00Z",
      "items": [],
      "holds": [],
      "nextItemCursor": null,
      "nextHoldCursor": null
    }
  },
  "earnings": [{
    "id": "cf847c67-56fc-4a6b-98f8-183d2f83bb45",
    "bookingId": "9bf4d3d5-103a-43c5-8008-067720585aa5",
    "createdAt": "2026-11-30T02:00:00Z",
    "status": "pending",
    "grossCents": 4500,
    "commissionCents": 900,
    "barberNetCents": 3600,
    "inconvenience": false
  }],
  "nextCursor": null
}
```

**Acceptance criteria**

- [ ] The barber sees pending, available, queued and paid-out totals, and a recent earnings list.
- [ ] **The screen states plainly that "available" is a QuickTrimr balance, not money in the bank** (`RULE-EARN-04`, `RULE-COPY-01`).
- [ ] **The next scheduled processing date and timezone are shown**, separately from Stripe's estimated bank-arrival date when known (`RULE-EARN-07`). Unknown estimates, bank-holiday delays, action-required holds and late bank failures render truthfully, without hiding the queued entitlement or promising payment on the next run.
- [ ] Each earning shows gross, commission and net for its booking.
- [ ] Amounts are formatted from integer cents by a single formatter; no ad-hoc formatting.
- [ ] **Barber A cannot see barber B's earnings** — verified at the API.
- [ ] Every `ENUM-EARNING-STATUS` value renders, including `reversed`.
- [ ] Loading, error and empty states exist; the empty state explains when the first earning appears.
- [ ] No copy implies money has reached the barber's bank when it has not.

**Tests** — cross-barber denial at the API; every earning status rendering; all-time totals matching the sums across history pages; copy assertions for the balance disclaimer, timezone, processing versus estimated arrival, unknown estimate and blocked/retry state; a successful transfer with a pending bank payout never shows paid-out; late bank failure corrects the display; standard Connect/payout fees never reduce barber net.

**Out of scope** — payout batching (`P3-T10`, `P3-T11`); manual withdrawal, which does not exist; admin views (`P5-T09`).

**Sync notes** — this and `P1-T08` both describe the barber's money state. They must agree, or a barber reads two different answers about whether they are being paid.

---

#### P3-T06 — Wire payments into the request lifecycle

```yaml
id: P3-T06
title: "Wire payments into the request lifecycle"
issueType: Task
owner: Andrew
phase: 3
priority: Highest
jiraKey: TRIMR-65
dependsOn: [P2-T08, P2-T09, P2-T12, P2-T13, P2-T15, P3-T01, P3-T02]
affects: [P4-T01, P4-T02, P5-T04]
knowledgeBase: [ADR-006, ADR-010, RULE-AVAIL-07, RULE-PAY-02, RULE-PAY-03, RULE-PAY-05, RULE-PAY-14, RULE-PAY-15, RULE-PAY-17, RULE-REQUEST-06, ENUM-BOOKING-STATUS, ENUM-PAYMENT-STATUS, CFG-ACCEPTED-PAYMENT-RECOVERY-WINDOW]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, stripe]
```

**Context**

Phase 2 built the request lifecycle with a deliberate hole where Stripe goes. This ticket fills it, in one place, for all four touchpoints.

**This ticket exists because the alternative is worse.** The previous backlog had acceptance capturing payment inside `P2-E04-T01`, which made Phase 2 depend on Phase 3 and meant the concurrency work and the payment work landed in one ticket nobody could review. Splitting them means `P2-T12`'s concurrency was proven before money was involved, and this ticket changes one thing at a time.

**Scope**

Four wirings:

| Point | Wiring |
|---|---|
| `P2-T08` request created | Call `P3-T01` to authorise (`RULE-PAY-02`) |
| `P2-T12` accepted | Call `P3-T02` to capture; `paid_confirmed` on success (`RULE-PAY-03`) |
| `P2-T13` declined | Cancel the authorisation (`RULE-REQUEST-06`) |
| `P2-T15` expired | Cancel the authorisation (`RULE-REQUEST-06`) |

Request creation is **not confirmed until authorisation succeeds**. A request created with a failed authorisation must not sit pending against a barber who will accept a job that cannot be paid.

Acceptance retains its concurrency guarantees from `P2-T12` and still holds **no lock across the Stripe call** (`RULE-PAY-09`).

Capture failure keeps the booking at `accepted_pending_payment` (`RULE-PAY-05`), notifies both parties, and offers the owning client recovery on the same booking and price. Apply the deadline, provider reconciliation, one permitted replacement and guarded unpaid closure in `RULE-PAY-17`.

Authorisation cancellation on decline and expiry is idempotent — an already-cancelled authorisation is not an error. Include the `RULE-AVAIL-07` requests closed in bulk by `P2-T12`, even when the accept request is retried or the caller disconnects after commit.

`P2-T09` gains a payment-method step before submission, and `P2-T14` gains a capture-failure outcome.

**Acceptance criteria**

- [ ] Creating a request authorises payment; a failed authorisation means no pending request is left against the barber.
- [ ] Accepting captures payment and moves the booking to `paid_confirmed` on success.
- [ ] **Acceptance still yields exactly one winner under parallel attempts** — `P2-T12`'s concurrency tests still pass with capture wired in.
- [ ] **No lock is held across the Stripe call** in the acceptance path.
- [ ] A capture failure leaves the booking at `accepted_pending_payment`, notifies both parties, and offers a recovery path.
- [ ] Declining cancels the authorisation; expiring cancels the authorisation.
- [ ] **Cancelling an already-cancelled authorisation is a no-op, not an error.**
- [ ] **No client is left with a held authorisation on a request that reached a terminal state** — asserted across accept, decline, expire and cancel.
- [ ] `P2-T09` collects a payment method before submission; `P2-T14` renders the capture-failure outcome.
- [ ] Status history is written at each transition.

**Tests** — an end-to-end assertion that every terminal request state releases or captures the hold, with no authorisation left outstanding; `P2-T12`'s concurrency suite re-run with capture wired; capture failure leaving the documented state; double authorisation-cancel as a no-op.

**Out of scope** — refunds (`P3-T07`); earnings creation, which `P3-T04` triggers from capture.

**Sync notes** — this ticket changes the behaviour of five Phase 2 tickets. Retest the original eligibility and concurrency guarantees with verified authorisations. `P4-T01`, `P4-T02` and `P5-T04` must distinguish accepted payment recovery, confirmed capture and unpaid closure. `P3-T03` must reconcile the current intent and retain prior identities safely. `P3-T07` continues to own refunds of captured funds.

---

#### P3-T07 — Cancellation and refund rules

```yaml
id: P3-T07
title: "Cancellation and refund rules"
issueType: Task
owner: Andrew
phase: 3
priority: Highest
jiraKey: TRIMR-66
dependsOn: [P0-D02, P0-D03, P0-D04, P3-T02, P3-T03, P3-T04, P3-T06]
affects: [P3-T08, P3-T09, P3-T12, P5-T07, P5-T09]
knowledgeBase: [ADR-009, ADR-013, RULE-CANCEL-01, RULE-CANCEL-02, RULE-CANCEL-03, RULE-CANCEL-04, RULE-CANCEL-05, RULE-CANCEL-07, RULE-CANCEL-08, RULE-CANCEL-09, RULE-PAY-11, RULE-PAY-16, RULE-EARN-01, RULE-EARN-02, RULE-EARN-03, RULE-RELY-06, ENUM-BOOKING-STATUS, ENUM-PAYMENT-STATUS, CFG-LATE-CANCEL-WINDOW-HOURS, CFG-CANCEL-REFUND-PCT, CFG-INCONVENIENCE-FEE]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, stripe, security]
```

**Context**

The most arithmetically delicate ticket in the backlog. Four distinct cases, each with a different refund, and every one has to reconcile against what Stripe actually captured — including the fee Stripe does not return on a refund.

`P0-D03` supplies the approved booking-type-specific cancellation allocation and earning-release exception; `P0-D02` supplies platform processing-fee absorption. Cancellation is not the normal proportional-commission service-refund calculation.

**Every calculation belongs in `packages/domain`**, pure and unit-testable (`KB §7`). Refund maths tested only through an Edge Function against live Stripe is refund maths nobody will change with confidence.

**Scope**

`cancel-booking` and `cancel-booking-request`, branching on who cancels, booking type, and timing against `CFG-LATE-CANCEL-WINDOW-HOURS`.

Under `RULE-CANCEL-08` only the client can cancel their pending request. Either participant can cancel an eligible paid booking before completion begins. Accepted unpaid bookings stay in the existing payment recovery flow.

Four cases (`RULE-CANCEL-01`–`RULE-CANCEL-04`):

| Case | Outcome |
|---|---|
| Client, before acceptance | Authorisation cancelled, nothing captured, no penalty |
| Either party, Scheduled, outside the window | Full refund, no penalty |
| Client, inside the window or Available Now after acceptance | Partial refund plus barber inconvenience payment, per `RULE-CANCEL-07` |
| Barber, inside the window or Available Now after acceptance | Full client refund plus a reliability event |

Pure functions in `packages/domain` taking the booking snapshot, the actor, the time and relevant server-derived fee inputs, returning the refund, the barber amount and the QuickTrimr position — all integer cents. Use the request-time cancellation terms (`RULE-CANCEL-07`): currently 75% late Scheduled / 50% accepted Available Now, client refund rounded up and the entire remainder allocated to the barber. Reverse all original cancellation commission. Refund plus barber amount plus QuickTrimr's post-processing position plus retained Stripe processing fee must equal what was captured; QuickTrimr's position is negative when Stripe retains a fee. Never refund an uncaptured hold or apply today's config retrospectively.

Refunds are idempotent on a server-derived key. A double-tapped cancel refunds once.

Under `RULE-CANCEL-09` the server commits booking cancellation before contacting Stripe. Persist the obligation and report its refund status independently. Reconcile pending or uncertain outcomes against the original operation. A confirmed failure stays on hold for operator review and needs separate authorisation for a replacement.

Earnings adjusted: `reversed` on a full refund, otherwise adjust the existing earning to the inconvenience amount and make it available through `P3-T04` only after cancellation/refund success and with no open dispute (`RULE-EARN-02`). Mark the approved cancellation's Stripe refund mapping with `is_cancellation`. Pending or failed refunds cannot release the earning. Preserve the cancelled booking status and original snapshots; never create a second service entitlement or fake completion. A retry cannot apply either refund or earning adjustment twice.

Barber cancellation raises a reliability event via `P3-T12` only where `RULE-CANCEL-04` applies; an outside-window Scheduled cancellation remains penalty-free (`RULE-CANCEL-02`).

Use `RULE-RELY-06` offence eligibility and the booking's snapshotted late window. Deduplicate by booking so retries/refund callbacks cannot add another offence or restart cooldown. A cancelled booking is the event source, not a client claim or a duplicate payment notification. Reliability changes must not alter the approved refund or earning allocation.

Audit log with the calculated amounts and the rule applied.

**Contract example** — `cancel-booking`

The following amounts implement `RULE-CANCEL-07` for a 4500-cent captured service. `platformRetainedCents` is retained commission **before processing fees**, which is zero on cancellation, not QuickTrimr's post-processing position. With an illustrative retained fee of 107 cents that position is -107; never treat zero commission as zero processing cost. The booking type and all amounts come from server-owned state, not the request.

```jsonc
// request
{ "bookingId": "9a02...", "reason": "client_unavailable" }

// 200 — client cancels accepted Available Now booking
{ "bookingId": "9a02...", "status": "cancelled",
  "refundCents": 2250, "barberInconvenienceCents": 2250,
  "platformRetainedCents": 0, "capturedCents": 4500,
  "ruleApplied": "RULE-CANCEL-03", "refundStatus": "succeeded" }

// 200 — client cancels Scheduled booking at or within the 12-hour window
{ "bookingId": "9a02...", "status": "cancelled",
  "refundCents": 3375, "barberInconvenienceCents": 1125,
  "platformRetainedCents": 0, "capturedCents": 4500,
  "ruleApplied": "RULE-CANCEL-03", "refundStatus": "pending" }

// 200 — barber cancels inside the Scheduled window
{ "bookingId": "9a02...", "status": "cancelled",
  "refundCents": 4500, "barberInconvenienceCents": 0,
  "platformRetainedCents": 0, "capturedCents": 4500,
  "ruleApplied": "RULE-CANCEL-04", "refundStatus": "succeeded" }

// 200 — cancel-booking-request before acceptance. Hold release is reconciled separately.
{ "requestId": "9a02...", "status": "cancelled" }

// 409 — booking already terminal
{ "error": "booking_not_cancellable" }
```

**Acceptance criteria**

- [ ] All four cancellation cases are implemented per `RULE-CANCEL-01`–`RULE-CANCEL-04` and `RULE-CANCEL-07`.
- [ ] **Every calculation lives in `packages/domain` as a pure function** with no I/O, unit-tested without a database or network.
- [ ] **In every case the amounts reconcile against what Stripe captured** — refund plus barber amount plus QuickTrimr position plus unreturned Stripe fee equals the captured total, asserted in integer cents.
- [ ] Timing is evaluated against `CFG-LATE-CANCEL-WINDOW-HOURS` on the server clock, at the exact boundary.
- [ ] **A duplicate cancel refunds once** — proven against the Stripe test dashboard.
- [ ] Cancelling before acceptance cancels the authorisation and captures nothing.
- [ ] A barber cancellation subject to `RULE-CANCEL-04` raises exactly one reliability event; an outside-window Scheduled cancellation raises none.
- [ ] A full refund reverses the earning. A partial cancellation refund leaves only the inconvenience entitlement, available only after cancellation/refund success and with no open dispute; pending/failed refunds cannot release it.
- [ ] A cancellation never marks the booking completed or leaves both a service earning and an inconvenience entitlement payable.
- [ ] An already-terminal booking returns `409 booking_not_cancellable`.
- [ ] Accepted unpaid bookings stay in payment recovery. A recorded paid cancellation stays cancelled while a pending, uncertain or failed refund is tracked separately.
- [ ] Audit logs record the calculated amounts and the rule applied.

**Tests** — pure unit tests for all four cases and both booking types across uneven prices against `RULE-CANCEL-07`; exact Scheduled boundary and one minute either side; current-config changes cannot alter booking snapshots; duplicate cancel asserted as one refund in Stripe; reconciliation including negative QuickTrimr positions; earning remains pending for pending/failed refund or open dispute, releases only the adjusted inconvenience amount after success, and reverses on full refund; retries and stale completion cannot create a second entitlement.

**Out of scope** — cancellation UI (`P3-T08`, `P3-T09`); admin refunds (`P5-T07`); the reliability engine (`P3-T12`).

**Sync notes** — `P3-T08` and `P3-T09` display these numbers **before** the user confirms (`RULE-CANCEL-06`), so they must call the same domain functions rather than reimplementing the maths. They must distinguish booking cancellation from refund status and refresh the consequence if the server's cancellation terms have changed at confirmation. `P3-T12` consumes the deduplicated offence recorded at cancellation. `P5-T07` and `P5-T09` use the original obligation and verified refund outcome for review and separately authorised follow-up.

---

#### P3-T08 — Client cancellation

```yaml
id: P3-T08
title: "Client cancellation"
issueType: Story
owner: Andrew
phase: 3
priority: High
jiraKey: TRIMR-67
dependsOn: [P0-D03, P0-T14, P2-T09, P3-T07]
affects: []
knowledgeBase: [RULE-CANCEL-01, RULE-CANCEL-02, RULE-CANCEL-03, RULE-CANCEL-06, RULE-CANCEL-07, RULE-CANCEL-08, RULE-CANCEL-09, RULE-COPY-01, CFG-LATE-CANCEL-WINDOW-HOURS, CFG-CANCEL-REFUND-PCT]
blockedByTbc: []
labels: [quicktrimr, phase-3, mobile]
```

**Context**

`RULE-CANCEL-06` — the financial consequence is shown **before** confirmation. A client who cancels and then discovers they were refunded half will dispute the charge, and they will be right to.

The screen must call the same `packages/domain` functions as `P3-T07`. A screen that estimates the refund and a backend that calculates it will eventually disagree, and the client will have been shown a promise the system then broke.

**Scope**

Cancel actions on the pending request screen and on a confirmed booking.

Before confirmation, show: the refund amount, any barber payment, and which rule applies — computed by the shared domain function, not estimated. Use the booking's snapshotted cancellation terms, including the Scheduled boundary and refund-up rounding; distinguish hold release, full refund and each partial-refund case (`RULE-CANCEL-07`).

Use the owner-scoped preview of `cancel-booking` to read the saved terms and the server evaluation time. Confirm with the returned review token. If the eligible consequence changes, the server rejects confirmation with `409 review_changed` and the client reviews the refreshed terms. Show booking cancellation separately from pending, successful or failed refund settlement (`RULE-CANCEL-08`, `RULE-CANCEL-09`).

**Contract example** — send `{ "bookingId": "9a02...", "preview": true }` to `cancel-booking`. An eligible response contains `bookingId`, `bookingType`, `evaluatedAtMs`, `scheduledAtMs`, `lateCancellationHours`, `refundPct`, `capturedCents` and `reviewToken`. Confirm with `{ "bookingId": "9a02...", "reviewToken": "<returned token>" }`. The existing paid cancellation receipt supplies the recorded refund. Accepted unpaid or terminal bookings return `409 booking_not_cancellable`.

`ConfirmDialog` from `P0-T14` with the consequence in the body and a destructive variant.

Distinguish the free case (before acceptance, or outside the window) from the penalised case with clearly different framing.

Handle a booking that became non-cancellable while the client was deciding — a barber marking complete mid-decision is a real race.

**Acceptance criteria**

- [ ] A client can cancel an eligible pending request and an eligible confirmed booking.
- [ ] **The refund amount and any barber payment are shown before confirmation** (`RULE-CANCEL-06`).
- [ ] **The displayed amounts come from the same `packages/domain` functions the backend uses** — not a client-side estimate.
- [ ] The free case and the penalised case are framed distinctly.
- [ ] Confirmation is required, with the consequence in the dialog body.
- [ ] `409 booking_not_cancellable` renders a clear message and refreshes the booking.
- [ ] The result shows the actual refund issued, and it matches what was displayed.
- [ ] No copy misdescribes a hold as a charge (`RULE-COPY-01`).
- [ ] Loading and error states exist; a failed cancel does not leave the UI showing cancelled.

**Tests** — displayed amount matching the backend result across all four cases; mid-decision lifecycle or refund-window changes; a fresh confirmation before any cancellation mutation; refund settlement copy during pending, success and failure.

**Out of scope** — the refund, earning and reliability workflow (`P3-T07`); barber cancellation (`P3-T09`). This slice adds the preview, stale-review guard and owner-scoped receipt needed by the client confirmation.

**Sync notes** — shares domain functions with `P3-T07` and `P3-T09`. A change to the maths changes all three at once, which is the intent.

---

#### P3-T09 — Barber cancellation

```yaml
id: P3-T09
title: "Barber cancellation"
issueType: Story
owner: Andrew
phase: 3
priority: High
jiraKey: TRIMR-68
dependsOn: [P0-D03, P0-D04, P0-T14, P3-T07, P3-T12]
affects: []
knowledgeBase: [RULE-CANCEL-02, RULE-CANCEL-04, RULE-CANCEL-06, RULE-CANCEL-07, RULE-CANCEL-08, RULE-CANCEL-09, RULE-CANCEL-10, RULE-RELY-01, RULE-RELY-02, RULE-RELY-03, RULE-RELY-06, RULE-RELY-07, RULE-COPY-01]
blockedByTbc: []
labels: [quicktrimr, phase-3, mobile]
```

**Context**

A barber cancelling an accepted job refunds the client in full and receives nothing. A reliability consequence applies in the late/Available Now cases (`RULE-CANCEL-04`), not a penalty-free outside-window Scheduled cancellation (`RULE-CANCEL-02`). The applicable consequence must be shown **before** confirmation.

`RULE-RELY-02` commits QuickTrimr to recoverability, so the screen should also say how the consequence lifts. A penalty with no stated path back reads as permanent.

**Scope**

A cancel action on a confirmed booking in the barber journey.

Before confirmation, show: the client is refunded in full, the barber receives nothing, and any applicable reliability consequence — the level it moves them to and what that level does (`RULE-RELY-06`). For an outside-window Scheduled cancellation, state that no reliability penalty applies (`RULE-CANCEL-02`).

`ConfirmDialog` with the consequence and a destructive variant.

After confirming, show the new reliability level and, per `P0-D04`, when it improves.

Use `RULE-RELY-06`: fourth-and-later offences still show automatic `restricted` plus eligibility for human suspension review, never promise automatic suspension. Distinguish cooldown end from level recovery; explain that an approved suspension requires human reinstatement. The always-accessible standing display is in `P2-T02`, not only this cancellation flow.

Handle a booking that became non-cancellable mid-decision.

**Acceptance criteria**

- [ ] A barber can cancel an eligible confirmed booking.
- [ ] **The reliability consequence is shown before confirmation** — the resulting level and what it does (`RULE-CANCEL-06`, `RULE-RELY-06`).
- [ ] The screen states the client is refunded in full and the barber receives nothing.
- [ ] Confirmation is required, with the consequence in the dialog body.
- [ ] After cancelling, the new reliability level is shown, along with how it recovers (`RULE-RELY-02`).
- [ ] Exactly one reliability event is raised where `RULE-CANCEL-04` applies; no event is raised for a penalty-free outside-window Scheduled cancellation.
- [ ] `409 booking_not_cancellable` renders clearly and refreshes.
- [ ] Loading and error states exist.

**Tests** — the displayed consequence matching what `P3-T12` actually applies; exactly one reliability event where `RULE-CANCEL-04` applies including under a double tap, and none for the outside-window Scheduled case; the mid-decision race.

**Out of scope** — refund execution and reconciliation (`P3-T07`); standing policy, offence processing and recovery (`P3-T12`); admin reliability management (`P5-T13`).

**Contract example — barber preview and receipt via `cancel-booking`**

Andrew approved this owner-only extension on 2026-11-30 (`RULE-CANCEL-10`). The story owns
preview, transaction review and receipt projection. The server uses the booking snapshot and
existing reliability policy.

```jsonc
// Participating barber requests a read-only preview for an eligible paid booking.
{ "bookingId": "33333333-3333-4333-8333-333333333333", "preview": true }

// 200 — example of a cancellation that would move standing to Limited.
{ "bookingId": "33333333-3333-4333-8333-333333333333",
  "refundCents": 4500, "barberInconvenienceCents": 0,
  "ruleApplied": "RULE-CANCEL-04", "recordsReliabilityOffence": true,
  "reliability": { "level": "limited", "availableNowAllowed": false,
    "cooldownUntil": "2026-11-30T05:00:00Z", "recoveryEligibleAt": "2026-12-30T04:00:00Z",
    "reviewRequired": false, "suspensionReviewEligible": false, "requiresHumanReinstatement": false },
  "reviewToken": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }

// Confirm the preview. Refund amount and standing stay server-owned.
{ "bookingId": "33333333-3333-4333-8333-333333333333",
  "reviewToken": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }

// 200 — recorded cancellation, with settlement still pending.
{ "bookingId": "33333333-3333-4333-8333-333333333333", "status": "cancelled",
  "refundCents": 4500, "refundStatus": "pending", "barberInconvenienceCents": 0,
  "platformRetainedCents": 0, "capturedCents": 4500, "ruleApplied": "RULE-CANCEL-04",
  "recordsReliabilityOffence": true,
  "reliability": { "level": "limited", "availableNowAllowed": false,
    "cooldownUntil": "2026-11-30T05:00:05Z", "recoveryEligibleAt": "2026-12-30T04:00:05Z",
    "reviewRequired": false, "suspensionReviewEligible": false, "requiresHumanReinstatement": false } }

// 409 — the consequence changed or the booking became ineligible.
{ "error": "review_changed" }
{ "error": "booking_not_cancellable" }
```

Preview deadlines are estimates based on the server evaluation time. The server
rechecks the reviewed consequence in the cancellation transaction, using the engine's
existing lock order. The confirmation receipt adds the actual owner-only standing and
whether an offence was recorded to the existing cancellation receipt, while continuing to
report `refundStatus` separately. An outside-window Scheduled preview uses
`RULE-CANCEL-02` and `recordsReliabilityOffence: false`. No raw reliability history is
returned to the mobile app.

**Sync notes** — the consequence shown here is computed by `P3-T12`. If they diverge, the barber is warned of one outcome and given another.

---

#### P3-T10 — Payout batch model and queueing

```yaml
id: P3-T10
title: "Payout batch model and queueing"
issueType: Task
owner: Andrew
phase: 3
priority: Medium
jiraKey: TRIMR-69
dependsOn: [P0-D02, P0-D03, P0-D05, P3-T04, P3-T07]
affects: [P3-T11, P5-T10]
knowledgeBase: [ADR-009, ADR-013, RULE-EARN-02, RULE-EARN-03, RULE-EARN-04, RULE-EARN-05, RULE-EARN-06, RULE-EARN-07, RULE-CANCEL-07, RULE-PAY-16, ENUM-EARNING-STATUS, ENUM-PAYOUT-STATUS, CFG-PAYOUT-SCHEDULE, CFG-PAYOUT-MIN-CENTS]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, database]
```

**Context**

Grouping available earnings into a batch, and the last safe point before money leaves. `RULE-EARN-06` — an earning is never in two open batches and never paid twice — has to be enforced by a database constraint, because a payout is the irreversible operation in this system.

**Scope**

`queue-payout-batch` creating a batch from earnings that are `available` and satisfy `RULE-EARN-07`'s cut-off and minimum from `P0-D05`.

Read the weekly Monday 10:00 Australia/Sydney schedule and one-cent positive-total minimum from config. Persist the scheduled period/cut-off and config used; use the scheduled instant, not worker start time. Only the current server-recorded availability period beginning strictly before that instant qualifies. At/after-boundary earnings wait for the next run. Produce one global batch with per-barber totals; zero totals produce no money call. A delayed job retains the same cut-off, and daylight saving changes the UTC instant, not the local hour.

Earnings move `available → queued_for_payout` in the same transaction that adds them to the batch. A batch item and an earning status that can disagree is a reconciliation problem later.

A **database constraint** preventing an earning from being in two non-terminal batches. Not application logic.

Also protect the durable payout obligation across failed/cancelled batch statuses: retries resume the original item, not a new claim on its earnings. Retain distinct transfer, payout and attempt identities for `P3-T11`, including confirmed late bank failures. A terminal status alone must never make an earning eligible for duplicate allocation.

Batch statuses through `ENUM-PAYOUT-STATUS`, with per-barber totals.

Idempotent batch creation — running the job twice for one period produces one batch.

Only eligible `available` earnings with no open dispute may be queued. Include the adjusted inconvenience earning released after cancellation/refund success (`RULE-EARN-02`, `RULE-CANCEL-07`) even though its booking is cancelled. Do not require fake completion, include reversed full-refund earnings, or queue an amount while its cancellation refund is pending/failed. Existing eligible admin-resolution outcomes remain supported. Apply `RULE-EARN-07`'s normal cut-off and minimum; this exception does not decide payout cadence.

If bank/account eligibility prevents queueing an otherwise available balance, retain that balance without a fake queued/paid state and persist the block reason/action for `P3-T11`'s notification and status projections. An unqueued account hold must not disappear merely because no batch item exists.

Filter out earnings with a `P3-T03` financial review hold under `RULE-PAY-16`. Preserve the database's hold check when earnings are queued and store the earning-to-item links for reconciliation.

Audit log per batch and per item.

**Contract example** — an internal `queue-payout-batch` request is `{}`. A due run can return
`{"batchId":"11111111-1111-4111-8111-111111111111","status":"queued","scheduledCutoff":"2026-11-01T23:00:00Z","itemCount":1,"totalCents":3600}`.
An empty run returns `{"batchId":null,"itemCount":0,"totalCents":0}`. With no due registered run,
the endpoint returns `409 payout_not_due`. The worker registers the period and snapshots config in
the database. A replay of the same period reads its stored receipt, even after processing changes the
batch status. The HTTP body cannot select a time or amount.

**Acceptance criteria**

- [ ] A batch is created from eligible `available` earnings per `RULE-EARN-07`.
- [ ] Earnings move to `queued_for_payout` in the same transaction as batch item creation.
- [ ] **A database constraint prevents an earning being in two non-terminal batches** — proven by attempting it directly in SQL.
- [ ] **Running the batch job twice for one period produces one batch** — real parallel runs.
- [ ] The cut-off and minimum balance follow `RULE-EARN-07` and both config entries; exact equality, one millisecond either side, daylight saving in both directions, delayed execution, one cent and zero are tested. No literal appears in feature logic.
- [ ] A retry/late bank failure cannot create a second allocation of the original obligation even when a batch/item is marked failed or cancelled.
- [ ] An earning attached to a disputed booking is never queued.
- [ ] An otherwise available balance blocked before queueing remains visible with its bank/account reason and next action, without creating a fake queued item or issuing a payment.
- [ ] An eligible cancellation inconvenience earning is queued once without completing the booking; full-refund reversals and pending/failed cancellation refunds are excluded, tested through the `P3-T07` adjustment path.
- [ ] Batch totals equal the sum of their items exactly, in integer cents.
- [ ] Audit logs are written per batch and per item.

**Tests** — direct SQL attempt to double-queue an earning rejected by the constraint; parallel batch runs producing one batch; totals reconciling against items; a disputed booking's earning excluded; strict cut-off/DST/delayed-job/minimum boundaries; failed/cancelled original items cannot be allocated again. Actual scheduling/recovery is integrated by `P3-T11` using `P0-D07`, not a mobile timer.

**Out of scope** — processing and transferring (`P3-T11`); admin views (`P5-T10`).

**Sync notes** — `P3-T11` processes what this queues. The constraint here is the guard that stops a double payout, so it is the thing to preserve if the model changes.

---

#### P3-T11 — Payout batch processing

```yaml
id: P3-T11
title: "Payout batch processing"
issueType: Task
owner: Andrew
phase: 3
priority: Medium
jiraKey: TRIMR-70
dependsOn: [P0-D05, P0-D07, P0-T18, P1-T07, P3-T03, P3-T10]
affects: [P3-T05, P5-T10, P6-T02]
knowledgeBase: [ADR-011, ADR-013, RULE-EARN-02, RULE-EARN-03, RULE-EARN-04, RULE-EARN-05, RULE-EARN-06, RULE-EARN-07, RULE-PAY-04, RULE-PAY-06, RULE-PAY-09, RULE-PAY-16, RULE-ONBOARD-04, RULE-NOTIF-01, RULE-NOTIF-03, RULE-DEV-PAYOUT-FAILURE-EVIDENCE, ENUM-EARNING-STATUS, ENUM-PAYOUT-STATUS, CFG-PAYOUT-SCHEDULE, CFG-PAYOUT-WORKER-OPERATIONS]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, stripe, security]
```

**Context**

**The external money boundary.** A Stripe transfer funds a connected Stripe balance; a separate bank payout sends funds to the barber's bank. Transfer success is not proof of bank payment, and bank funds cannot be assumed recoverable. Tracking both stages is necessary to avoid double funding, false paid-out states and misleading copy.

Everything here is idempotent on a server-derived key, no lock is held across a Stripe call, and a partial failure leaves a state that can be resumed without re-paying anyone who was already paid.

**Scope**

`process-payout-batch` through Supabase `pg_cron` bounded due-work scans (`ADR-011`), per
`RULE-EARN-07`. Own the server-side weekly trigger, recovery of dropped/late runs and integration
with `P3-T10`; use the persisted scheduled cut-off, never a client clock or fixed UTC offset.
Version schedules/permissions, persist and recover interrupted claims/attempts, and inspect
authoritative queued obligations even when a dispatch record is missing. Independent heartbeat,
overdue-batch and held-item monitoring must detect a stopped scheduler. Apply
`CFG-PAYOUT-WORKER-OPERATIONS` and prove the actual protected worker path, including a stopped
scheduler and separate local test alert receiver, not just a direct call to its handler.

Per barber, recheck earning/refund/dispute eligibility and `RULE-ONBOARD-04` before movement. Use `P0-T18`/`P1-T07`'s verified payout controls. Persist a **deterministic idempotency key derived from the batch item id**, operation and durable attempt identity for each external call. Persist/reconcile transfer and bank-payout IDs separately, including crashes between provider success and local persistence. A weekly retry cannot rely on Stripe retaining a key forever; reconcile unknown outcomes first. If already funded, never transfer those funds again when retrying the bank payout. A replacement payout requires confirmed failure/cancellation and reconciled returned funds; reserve/check the obligation under concurrency so two replacements cannot win.

Transfer success and payout creation leave earnings `queued_for_payout`; only Stripe-confirmed bank-payout `paid` moves mapped earnings to `paid_out` and the item to `paid`. Verified late bank failure corrects the projection back to queued/failed with new audit records, never erased history. Recheck current provider state for stale/out-of-order events. QuickTrimr absorbs standard Connect/payout fees; reconcile actual fees separately without reducing snapshotted barber entitlement.

Confirmed temporary failures, including insufficient settled funds, retry the original obligation next weekly run. Invalid bank details/restricted accounts enter an action-required hold, with reason and barber/admin notification; no attempted transfer/payout to an ineligible account. Resume only after verified correction, reconciled funds and the next run. Unknown results stay under reconciliation, not blind retry. Persist held age, next action, retry eligibility and estimated arrival when provided. Alert on holds/uncertainty and expose provider holding deadlines for operational escalation before the limit; no indefinite silent carry or forfeiture.

**Per-item, not per-batch, transactionality.** One barber's failure must not roll back or re-attempt another's completed transfer or payout. No database lock spans either external call. A batch is `paid` only when all items are successfully paid, not merely terminal. Failure/cancellation and later corrections must remain visible.

Integrate the account-scoped asynchronous payout routes in `P3-T03`, retaining the payout-to-item/earning mapping and durable deduplication. Produce durable payout/balance-change notification events for the barber and action-required/uncertainty alerts for admin; `P6-T02` integrates shared delivery without making financial success depend on push success. Expose the live own-barber projection to `P3-T05` and admin-only detail to `P5-T10`, with API-level denial tests and no bank details or secrets. No separate integration ticket.

Use the stored payout and earning links from `P3-T03`. Recheck `RULE-PAY-16` review holds before provider calls, including for earnings already queued when the webhook arrived.

Include `P3-T10`'s unqueued bank/account holds in those alerts and projections, not only attempted payments. After correction, queue still-available earnings under the normal next-run cut-off; only already-queued obligations resume an existing item. Test that an account blocked before its first batch is visible/notified and cannot silently strand an available balance.

Append-only audit log per item/attempt and correction, recording safe transfer/payout references and failure reasons.

**Acceptance criteria**

- [ ] The weekly trigger and recovery process the correct frozen cut-off, including DST/holidays and dropped/late runs, with no duplicate batch or client-side timer.
- [ ] A queued batch is processed per barber through separate funding-transfer and bank-payout stages, subject to eligible earnings, account readiness and settled funds.
- [ ] **The idempotency key is derived from the batch item id**, operation and durable attempt identity server-side; unknown outcomes and retries after key retention expiry reconcile before another money call.
- [ ] **Re-running a partially processed batch does not re-pay an already-paid item** — proven against the Stripe test dashboard.
- [ ] **Parallel runs of the same batch produce one transfer per item** — real concurrency, repeated.
- [ ] Concurrent bank-payout attempts and replacements produce only one successful payment per obligation. A bank-payout failure never repeats a successful funding transfer. Prove crash-after-success recovery, returned funds and replacement with Stripe test mode. Verify the late paid-to-failed case with the combined Stripe events and controlled provider-state simulation in `RULE-DEV-PAYOUT-FAILURE-EVIDENCE`.
- [ ] A barber whose Connect account no longer satisfies `RULE-ONBOARD-04` is skipped, with the item marked and the reason recorded — no transfer is attempted.
- [ ] A failed item does not roll back or re-attempt a succeeded item in the same batch.
- [ ] Failure handling follows `RULE-EARN-07`: next-run temporary retry, action-required hold until verified correction, and reconciliation of unknown outcomes; held funds/age/deadline/next action and barber/admin notification events remain visible.
- [ ] **No database lock is held across a Stripe transfer or bank-payout call.**
- [ ] Earnings become `paid_out` only on their mapped bank payout's confirmed `paid` state; late failures correct projections with append-only evidence. Batch status reaches `paid` only when all items are successfully paid.
- [ ] Standard Connect/payout fees never reduce barber entitlement; actual provider costs are reconciled separately from booking snapshots.
- [ ] Audit logs retain every item/attempt/correction with separate Stripe transfer and payout references, without bank details or secrets.
- [ ] Payout events from `P3-T03` reconcile the recorded state.
- [ ] Live barber/admin projections enforce role and cross-barber denial at the API, and notification failure never changes financial state.

**Tests** — a deliberately interrupted batch resumed, asserted against Stripe as one transfer and one successful bank payout per obligation; repeated parallel runs; crash after either external success; retry beyond idempotency retention; confirmed failed payout replacement without re-funding; paid-then-failed/out-of-order events; restricted/invalid account hold and corrected-next-run release; insufficient settled funds; newly opened dispute/refund hold; mixed paid/failed batch never labelled paid; fee absorption; scheduled DST/holiday/late/dropped-run behavior; API denials; durable notifications and send failure; no lock across either external call.

**Out of scope** — batch creation (`P3-T10`); admin payout views (`P5-T10`); live-mode payouts (`P6-T11`).

**Sync notes** — the last ticket before money leaves QuickTrimr. Any change here is reviewed against the double-payout guarantee first and everything else second.

---

#### P3-T12 — Barber reliability engine

```yaml
id: P3-T12
title: "Barber reliability engine"
issueType: Task
owner: Andrew
phase: 3
priority: High
jiraKey: TRIMR-71
dependsOn: [P0-D04, P0-D07, P0-T10, P2-T01, P2-T02, P2-T04, P3-T07]
affects: [P2-T01, P2-T02, P2-T04, P2-T08, P2-T12, P2-T14, P3-T09, P5-T03, P5-T13]
knowledgeBase: [ADR-011, ADR-013, RULE-RELY-01, RULE-RELY-02, RULE-RELY-03, RULE-RELY-04, RULE-RELY-05, RULE-RELY-06, ENUM-RELIABILITY-LEVEL, CFG-RELIABILITY-WINDOW-DAYS, CFG-RELIABILITY-RESET-DAYS, CFG-RELIABILITY-COOLDOWN-MIN, CFG-RELIABILITY-THRESHOLDS, CFG-RELIABILITY-SEARCH-PENALTY, RULE-RELY-07, CFG-RELIABILITY-RECOVERY-WORKER-OPERATIONS]
blockedByTbc: []
labels: [quicktrimr, phase-3, backend, database]
```

**Context**

The knowledge base describes reliability across five rules and two tables, and **the previous backlog had no ticket that built it** — `P3-E03-T03` said a barber cancellation "creates a reliability event" with nothing owning the engine that consumes one. This ticket is that engine.

It affects someone's income, so `RULE-RELY-02`'s recoverability and `RULE-RELY-05`'s audited admin override are requirements, not niceties. The event log is append-only: a barber disputing a suspension needs the history to be reconstructable.

**Scope**

An append-only `barber_reliability_events` log — offence type, booking, server occurrence timestamp, config evidence and the level before and after. Corrections/excused events are new, reasoned records, never edits. Exactly one qualifying offence per cancelled booking, including duplicate/concurrent event delivery. Misses, declines, client cancellations and early Scheduled cancellations are not offences. No-show allegations are not automatic offences.

`barber_reliability_state` holding the current level and the window it was computed over, recomputed rather than incremented, so a correction to the event log produces a correct level.

Pure level calculation in `packages/domain` (`KB §7`): given events and a window, return the level. Unit-testable with no database, which is what makes `P0-D04`'s thresholds tunable without fear.

A Supabase `pg_cron` bounded indexed recovery sweep (`ADR-011`) implementing `RULE-RELY-06` —
automatic levels improve as offences age out, using the exact open-lower/closed-upper rolling
window. Idempotent, reconcilable and re-checking current state;
no pass may reinstate an admin-suspended barber. Cooldown deadlines are anchored to qualifying offences, never
recovery/login/retry time. Preserve the evidence for prior decisions rather than rewriting
historical levels. Own versioned schedule/permissions and operational settings, interrupted-claim
recovery, and independent heartbeat/overdue-recovery monitoring in this slice. Test a stopped
scheduler and missing work record against authoritative event/state deadlines; read-side
eligibility checks must still enforce the existing rule while a materialized projection catches up.

Consequences applied per level from `RULE-RELY-06`: Available Now cooldown, restricted search demotion in both types and human-approved suspension. Automatic counts at or above the suspension-review threshold still produce `restricted`. Integrate live state/recovery into the shared read-side helper from `P2-T01` and re-run direct session/request/acceptance and search tests; stale stored levels cannot extend a penalty after recovery or bypass a current restriction. Coordinate event/admin writers with acceptance transactions. Existing bookings are not automatically cancelled and earned money is not confiscated.

An audited admin override (`RULE-RELY-05`) with a mandatory reason, written as an event so it appears in the same history.

Thresholds from config (`RULE-RELY-04`) — no literal in the logic.

**Acceptance criteria**

- [ ] Reliability events are recorded append-only; **no update or delete path exists**, enforced by the absent RLS policy.
- [ ] Level calculation is a pure function in `packages/domain`, unit-tested with no database.
- [ ] The level is **recomputed from events**, not incrementally mutated.
- [ ] Every threshold, window and cooldown comes from config; **no literal appears in the logic.**
- [ ] Levels improve as offences age out of the window (`RULE-RELY-02`), on a scheduled pass that is idempotent.
- [ ] The KB's UTC timeline and exact window/cooldown boundaries hold with the app closed; a dropped schedule is reconciled and deadline checks do not depend on job punctuality.
- [ ] Fourth-and-later offences never automatically suspend; approved suspension persists through aging and requires a human reinstatement record.
- [ ] Duplicate/concurrent cancellation events count once and do not extend cooldown; exceptions/corrections preserve original events and trigger correct recomputation.
- [ ] Consequences are applied per level: cooldown, search penalty, accept restriction.
- [ ] `P2-T04` reflects the search penalty.
- [ ] An admin override requires a reason and is written as an event visible in the same history (`RULE-RELY-05`).
- [ ] A barber can see their level and how it recovers.
- [ ] Every level change writes an audit log.

**Tests** — pure unit tests across all `RULE-RELY-06` levels and worked-example rows; each time boundary and both sides; fourth offence awaiting review; suspension surviving automatic reset; corrected/excused event recomputation; real parallel duplicate events and restriction-versus-acceptance; recovery twice as a no-op and dropped-job reconciliation; config-driven thresholds; append-only cross-user read/write denial at the API plus attempted SQL update/delete; both-type search ordering across page boundaries; live session/request/acceptance guard integration; existing bookings and earning amounts unchanged by reliability state alone.

**Out of scope** — building the barber-facing displays (`P2-T02`, `P3-T09`), though their live integration is tested here; admin management UI (`P5-T13`); the Available Now missed-request auto-disable, which is `P2-T03`.

**Sync notes** — `P3-T07` raises events here, `P2-T04` consumes the search penalty, `P5-T13` overrides. Changing the level calculation changes who is discoverable, so `P2-T04`'s results change with it.

---
## Phase 4 — Booking Lifecycle, ETA, Completion, Disputes & Reviews

Andrew owns all 15 Phase 4 tickets under `RULE-DEV-PHASE4-OWNERSHIP`. [Phase 4 Jira epic (TRIMR-72)](https://tetrias-tech.atlassian.net/browse/TRIMR-72).

**Goal:** a confirmed booking runs to completion, auto-completion, or dispute.

**This is where the barber physically arrives.** The client's address is revealed here, under the narrowest rule in the knowledge base, and the ETA surface is the one that must not imply tracking it does not do.

**Gate:** all three completion cases from `RULE-COMPLETE-02`–`RULE-COMPLETE-04` work end to end, including both auto-completion paths, and an open dispute holds the earning.

---

#### P4-T01 — Client booking views

```yaml
id: P4-T01
title: "Client booking views"
issueType: Story
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-73
dependsOn: [P0-T14, P0-T15, P2-T09, P2-T15, P3-T06, P3-T08]
affects: [P4-T06, P4-T10, P4-T15]
knowledgeBase: [ADR-010, RULE-COPY-01, ENUM-BOOKING-STATUS, RULE-CLIENT-BOOKING-VIEWS-01, CFG-CLIENT-BOOKING-PAGE-SIZE, RULE-PAY-17, RULE-CANCEL-08]
blockedByTbc: [TBC-CLIENT-BOOKING-LIST-POLICY]
labels: [quicktrimr, phase-4, mobile]
```

**Context**

Where a client sees what is happening. `ENUM-BOOKING-STATUS` has fifteen values and **every one must render something honest**, including `accepted_pending_payment` — the window `RULE-PAY-05` leaves open when a capture fails, which a client will see if their card is declined at acceptance.

`RULE-COPY-01` applies throughout: an authorised amount is not a charge, and a status must not promise more than the system does.

**Scope**

A combined client request and booking list segmented into Active, Upcoming and Past under
`RULE-CLIENT-BOOKING-VIEWS-01`, and an owned booking detail screen.

Group each mobile segment by device calendar date, using appointment dates for Upcoming and last status change dates for Active and Past. Preserve the server order and pagination.

Detail shows: barber, service, price, address, time, current status, and the actions allowed in that status.

Every `ENUM-BOOKING-STATUS` value maps to a client-facing label and an explanation of what happens next. `accepted_pending_payment` says the payment is being processed and what to do if it fails.

Render the existing cancellation and payment recovery actions when the server reports them
available. The detail route is the entry point for the later completion, dispute and review actions.

TanStack Query with the key factory from `P0-T15`, refetching on focus.

**Acceptance criteria**

- [ ] A client sees only their own bookings, verified at the API.
- [ ] Requests and bookings are grouped, deduplicated, ordered and paged under `RULE-CLIENT-BOOKING-VIEWS-01`.
- [ ] **Every `ENUM-BOOKING-STATUS` value renders a client-facing label and a next-step explanation** — driven from the shared enum tuple so a new status fails the test until handled.
- [ ] `accepted_pending_payment` explains the payment is processing and what happens on failure.
- [ ] Available actions match the status; no action is offered that the backend will reject.
- [ ] Amounts are formatted from integer cents; a held amount is described as held, not charged.
- [ ] The list refetches on focus.
- [ ] Loading, error and empty states exist.

**Tests** — a status-coverage test driven from the shared tuple; cross-client denial at the API; the action set asserted per status.

**Out of scope** — completion actions (`P4-T10`); ETA (`P4-T06`); reviews (`P4-T15`).

**Read contract examples**

`list_client_bookings` takes `{ "p_segment": "upcoming", "p_cursor": null }`.
The first page of one owned segment can return:

```json
{
  "items": [{
    "id": "a47bf128-940e-505f-9ddf-49053ad42b6b",
    "kind": "booking",
    "bookingType": "scheduled",
    "status": "paid_confirmed",
    "scheduledFor": "2026-12-04T01:30:00Z",
    "statusChangedAt": "2026-12-01T02:15:00Z",
    "barberName": "Jamie",
    "serviceName": "Haircut",
    "servicePriceCents": 4500,
    "currency": "AUD"
  }],
  "nextCursor": null
}
```

`get_client_booking` takes `{ "p_booking_id": "a47bf128-940e-505f-9ddf-49053ad42b6b" }`.
It returns the same booking summary fields, plus the booking address snapshot, the server's verified
payment and recovery state, and the currently supported owner actions. For the example above, those
additional fields can be:

```json
{
  "serviceAddress": "10 Example Street, Sydney NSW 2000",
  "paymentPresentation": "captured",
  "recoveryEndsAt": null,
  "actions": ["cancel_booking"]
}
```

The server derives ownership from the authenticated client. An unknown booking and another client's
booking yield the same not-found response. List pages use a server-bounded cursor per segment and
carry summary fields only. A `kind: "request"` row has no linked booking and opens in the existing
owner request flow.
The existing cancellation and payment recovery handlers continue to enforce action eligibility.
Completion, dispute and review controls mount when the respective later slices supply those actions.

**Sync notes** — three tickets mount surfaces inside this detail screen.

---

#### P4-T02 — Barber booking views

```yaml
id: P4-T02
title: "Barber booking views"
issueType: Story
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-74
dependsOn: [P0-T14, P0-T15, P2-T12, P2-T14, P3-T06, P3-T09]
affects: [P4-T03, P4-T04, P4-T08]
knowledgeBase: [ADR-010, ROLE-BARBER, RULE-COPY-01, ENUM-BOOKING-STATUS, RULE-BARBER-BOOKING-VIEWS-01, RULE-BARBER-BOOKING-DETAILS-01, CFG-BARBER-BOOKING-PAGE-SIZE, CFG-BARBER-BOOKING-DETAILS-LEAD-MIN, RULE-CANCEL-08, RULE-CANCEL-10]
blockedByTbc: [TBC-BARBER-BOOKING-VIEWS-POLICY]
labels: [quicktrimr, phase-4, mobile, security]
```

**Context**

**This is where the client's address is revealed.** `ROLE-BARBER` allows it only for an accepted, active booking, and only while it stays active — which makes this the most privacy-sensitive screen in the barber journey.

The rule has a specific consequence that is easy to miss: once a booking is completed or cancelled, the address should no longer be displayed. A barber's booking history showing every client's home address is a standing exposure on a device that may be lost.

**Scope**

A booking list segmented into Active, Upcoming and Past under `RULE-BARBER-BOOKING-VIEWS-01`, and a detail screen.

Group each mobile segment by device calendar date, using appointment dates for Upcoming and last status change dates for Active and Past. Preserve the server order and pagination.

The detail shows service, original gross and original barber net. Client name, phone, street address,
unit and access notes appear only when the assigned barber meets `RULE-BARBER-BOOKING-DETAILS-01`.

Detail for a **completed or cancelled** booking: service, price, net, suburb — **not** the full address or contact details.

Every `ENUM-BOOKING-STATUS` value renders. The view offers the existing cancellation action when
the server reports it available. The detail route is available for the later travel and completion actions.

The net amount, not just the gross, so the barber sees what they earn without doing arithmetic.

**Acceptance criteria**

- [ ] A barber sees only their own bookings, verified at the API.
- [ ] Bookings are grouped, ordered and paged under `RULE-BARBER-BOOKING-VIEWS-01`.
- [ ] **Full address and contact details appear only for an accepted, active booking** (`ROLE-BARBER`).
- [ ] **A completed or cancelled booking does not display the full address or contact details** — asserted on the raw response body, not the rendered screen.
- [ ] Access notes appear with the address for an active booking.
- [ ] Every `ENUM-BOOKING-STATUS` value renders with its allowed actions.
- [ ] The barber's net amount is shown alongside the gross.
- [ ] The list refetches on focus.
- [ ] Loading, error and empty states exist.

**Tests** — raw response asserted field by field for an active versus a completed booking, proving the address is absent from the latter; cross-barber denial; status coverage from the shared tuple.

**Out of scope** — on-the-way (`P4-T03`, `P4-T04`); completion (`P4-T08`).

**Read contract examples**

`list_barber_bookings` takes `{ "p_segment": "upcoming", "p_cursor": null }`.
The assigned barber can receive this first summary page:

```json
{
  "items": [{
    "id": "ea36555e-1611-4455-a97f-11a0bd8d4203",
    "bookingType": "scheduled",
    "status": "paid_confirmed",
    "scheduledFor": "2026-12-04T01:30:00Z",
    "statusChangedAt": "2026-12-01T02:15:00Z",
    "suburb": "Sydney",
    "serviceName": "Haircut",
    "grossCents": 4500,
    "barberNetCents": 3600,
    "currency": "AUD"
  }],
  "nextCursor": null
}
```

`get_barber_booking` takes `{ "p_booking_id": "ea36555e-1611-4455-a97f-11a0bd8d4203" }`.
It returns the booking summary and eligible actions from the server. The money fields describe the
original booking snapshot. A cancellation receipt can show the recorded outcome under `P3-T09`.
The detail includes a `client` field only while the approved access conditions hold. Example of
that field on an eligible booking:

```json
{
  "client": {
    "displayName": "Jamie",
    "phone": "+61400000000",
    "address": { "line1": "10 Example Street", "unit": "2", "suburb": "Sydney", "state": "NSW", "postcode": "2000" },
    "accessNotes": "Use the front entry."
  }
}
```

On a cancelled, completed, disputed, or otherwise ineligible booking, the response omits the
entire `client` object. A different barber's booking and an unknown booking return the same
not-found response. The server derives the caller from the authenticated session and applies
the disclosure rule on each detail read. The mobile app clears private fields when it loses focus
or the private refresh channel. It can read the redacted detail with `p_include_client: false`.
The views reuse the existing cancellation workflow.

**Sync notes** — the address visibility rule implemented here is the one `P4-T03` depends on. Widening it widens it everywhere.

---

#### P4-T03 — Mark on the way

```yaml
id: P4-T03
title: "Mark on the way"
issueType: Task
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-75
dependsOn: [P1-T05, P4-T02]
affects: [P4-T04, P4-T05, P4-T06, P6-T02]
knowledgeBase: [ADR-004, ADR-010, ADR-013, ROLE-BARBER, RULE-ETA-06, RULE-ETA-07, RULE-NOTIF-02, ENUM-BOOKING-STATUS, CFG-BARBER-BOOKING-DETAILS-LEAD-MIN]
blockedByTbc: [TBC-ON-THE-WAY-ETA-SCOPE]
labels: [quicktrimr, phase-4, backend, maps]
```

**Context**

The client can see that the assigned barber is on the way. Andrew approved the status-only release under `RULE-ETA-06` and `RULE-ETA-07`. The separate, consented ETA begins in `P4-T05` under `RULE-ETA-10`.

**Scope**

`mark-on-the-way` Edge Function. Validate the assigned barber, the accepted request and verified captured payment for a `paid_confirmed` booking. Use server time and the shared service window for Scheduled bookings, with the cutoff inclusive. Commit the booking status, status history, audit log and one durable client notification event in the same transaction. The owning client reads the result through the existing booking view. `P6-T02` delivers the push.

Reject repeat calls consistently. Accept only the booking ID and report ETA unavailable.

**Contract example** for `mark-on-the-way`

```jsonc
// request
{ "bookingId": "9a02..." }

// 200
{ "bookingId": "9a02...", "status": "on_the_way",
  "etaMinutes": null, "etaUnavailable": true }

// 409 — wrong state, payment ineligible or before the Scheduled window
{ "error": "invalid_status_transition" }

// 409 — already on the way
{ "error": "already_on_the_way" }
```

**Acceptance criteria**

- [ ] The assigned barber can mark an accepted, verified paid `paid_confirmed` booking as on the way, including Available Now.
- [ ] The API accepts only the booking ID and returns ETA unavailable. Raw responses and written effects contain no location data.
- [ ] Ineligible states and payment or dispute restrictions return `409 invalid_status_transition` in the shared error envelope.
- [ ] Repeating the call returns `409 already_on_the_way`. Parallel requests commit exactly one transition and one set of effects.
- [ ] Scheduled jobs are rejected before the configured boundary and eligible exactly at it.
- [ ] Status history and an audit entry are appended. One durable event targets the owning client, whose booking read shows the committed status.
- [ ] Other barbers receive `404 booking_not_found`; missing authentication, wrong role and invalid requests are rejected.

**Tests** — invalid states, failed payment proof and review gates, exact server-time boundary, auth/role/validation and foreign ownership denial, raw location privacy, repeated parallel calls and atomic effects, and the owning client's actual booking read.

**Out of scope** — the barber action UI (`P4-T04`), location consent and ETA (`P4-T05`), ETA display (`P4-T06`) and push delivery (`P6-T02`).

---

#### P4-T04 — Barber on-my-way UI

```yaml
id: P4-T04
title: "Barber on-my-way UI"
issueType: Story
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-76
dependsOn: [P4-T02, P4-T03]
affects: [P4-T05, P4-T07]
knowledgeBase: [ADR-004, ADR-010, ADR-013, RULE-BARBER-BOOKING-DETAILS-01, RULE-ETA-01, RULE-ETA-05, RULE-ETA-06, RULE-ETA-07, RULE-ETA-08, RULE-COPY-01]
blockedByTbc: [TBC-MARK-ARRIVED-POLICY]
labels: [quicktrimr, phase-4, mobile, maps]
```

**Context**

The barber can tell the client they are on the way or have arrived. The first release shares booking status under `RULE-ETA-07` and `RULE-ETA-08`.

**Scope**

The updated app requests the server's eligible travel actions with `p_include_travel_actions: true` on `get_barber_booking`. Show **I'm on my way** for `mark_on_the_way` and **I've arrived** for `mark_arrived`. Read authoritative state after the request.

Submit only the booking ID. Show the new status and explain to the barber what the client sees. Show ETA unavailable. `P4-T05` adds the point-of-use consent and ETA presentation when the capability is ready.

**Directions** opens an external map only after an explicit tap and a fresh, authorized read of the service address. Send the routing destination with contact information and access notes excluded.

Implement `mark-arrived` under `RULE-ETA-08`. The assigned barber sends `{ "bookingId": "33333333-3333-4333-8333-333333333333" }`. Success returns `{ "bookingId": "33333333-3333-4333-8333-333333333333", "status": "arrived" }`. Otherwise return the shared error envelope, including `409 invalid_status_transition` for invalid or repeated transitions.

**Acceptance criteria**

- [ ] Each travel action appears only when the server permits it for the current booking status.
- [ ] Both actions submit only the booking ID and request no location permission.
- [ ] The result shows ETA unavailable and explains that the client can see the booking status.
- [ ] Navigation handoff works with a freshly authorized destination and excludes contact information and access notes.
- [ ] Loading and error states exist; a failed call does not leave the UI showing on-the-way.
- [ ] An eligible arrival writes the status, history and audit exactly once, and the owning client reads `arrived`. Other roles and barbers, ineligible bookings and repeat requests are rejected.

**Tests** — status changes with location permission untouched, action visibility per status, no copy implying live tracking, navigation handoff and revocation, invalid transitions and direct API role and ownership denial, and parallel arrival requests.

**Out of scope** — changes to the approved on-the-way behavior (`P4-T03`), location consent and ETA (`P4-T05`), and job completion (`P4-T07`).

---

#### P4-T05 — ETA calculation and refresh

```yaml
id: P4-T05
title: "ETA calculation and refresh"
issueType: Task
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-77
dependsOn: [P0-D06, P0-D07, P0-T20, P4-T03, P4-T04]
affects: [P4-T06]
knowledgeBase: [ADR-004, ADR-008, ADR-011, RULE-OPS-GOOGLE-DEV-DEFERRAL, RULE-DISCOVERY-05, RULE-ETA-02, RULE-ETA-03, RULE-ETA-04, RULE-ETA-05, RULE-ETA-07, RULE-ETA-09, RULE-ETA-10, CFG-ETA-REFRESH-MIN]
blockedByTbc: [TBC-ETA-ROUTING-STORAGE, TBC-ETA-FRESH-ORIGIN]
labels: [quicktrimr, phase-4, backend, maps, security]
```

**Context**

Andrew approved a fresh-only ETA from Google Routes. The server delivers the fresh result
to the authorized participants while they have the booking open. They see ETA unavailable
when a fresh result cannot be delivered. Keep the server-only routing credential boundary
under `ADR-008`. [Google Routes policies](https://developers.google.com/maps/documentation/routes/policies)

**Scope**

After **I'm on my way** succeeds, explain foreground location sharing for ETA and request
permission at the point of use. An opted-in foreground booking takes a fresh sample only
after the server issues an eligible sampling permit. Stop sharing on user request and end
ETA at arrival, completion, cancellation, dispute or loss of eligibility.

Calculate from the new origin and the booking's saved destination. Return the duration in
whole minutes rounded up with its calculation time and Google Maps attribution. Deliver
fresh results to an active authorized client connection using server-side private ephemeral
broadcast. Keep route results and origin out of durable data, replay, application caches,
logs and persistent device storage. The server stores only consent, sampling permits and
attempt metadata for the throttle and scheduling.

Enforce `CFG-ETA-REFRESH-MIN` between provider attempts per booking, including failures or
unknown outcomes. A request inside the interval cannot sample again or return a previous
estimate. Use Supabase `pg_cron` for bounded, indexed due scans. The versioned schedule
and its permissions keep worker controls server-only. Empty ticks make no Routes calls.
After an interrupted sweep, recovery does not replay missed historical refreshes in a burst.
Opening an eligible foreground booking can recheck due state after a missed signal.
Exercise the schedule and independent heartbeat, failed-run and overdue-work alerts in
a disposable deployed development stack.

**Contract example** — the assigned barber submits the booking ID and a server-issued
sample permit with current coordinates. A fresh response contains the booking ID,
integer `etaMinutes`, `etaUpdatedAt` and `etaExpiresAt`. An unavailable response sets all
three ETA fields to null.

**Acceptance criteria**

- [ ] The first accepted sample after confirmed departure returns a fresh ETA or unavailable. Denied permission preserves the status transition.
- [ ] The booking's assigned barber provides the origin while the screen is in use. The destination comes from the saved booking snapshot.
- [ ] The server enforces the configured interval against parallel and repeated attempts. A foreground barber can respond to the server's due signal and recover a missed signal on focus.
- [ ] ETA output contains its calculation time, is transient, and carries the required Google Maps attribution in the booking UI. The authorized client can receive the fresh result without replay.
- [ ] Early requests, denial, GPS or Routes failure, loss of a fresh update, and backgrounding show ETA unavailable without falling back to a previous estimate.
- [ ] Stop conditions invalidate pending permits and prevent new provider calls. In-flight results are discarded when the booking becomes ineligible.
- [ ] Direct calls from another user, role or cancelled booking are rejected. Neither client payloads nor logs contain coordinates, addresses or route geometry.
- [ ] The Google server key stays out of client bundles. Verify a real Routes call using synthetic positions.
- [ ] An independent monitor detects a stopped scheduler, failed runs and overdue wake-ups. Recovery resumes current work.

**Tests** — duration ceiling and malformed provider responses; consent denied, granted,
and revoked; exact server throttle and real parallel submissions; no stored result or replay;
safe error, abort and absence of previous estimate; fresh authenticated client delivery,
foreign subscriber denial; background and terminal stop conditions; missed schedule recovery;
and client-env checks.

**Out of scope** — the client booking screen (`P4-T06`), continuous background location and
the external Maps navigation handoff.

**Sync notes** — `P4-T06` displays the transient result and unavailable state.

---

#### P4-T06 — Client ETA display

```yaml
id: P4-T06
title: "Client ETA display"
issueType: Story
owner: Andrew
phase: 4
priority: Medium
jiraKey: TRIMR-78
dependsOn: [P0-D06, P0-T15, P4-T01, P4-T05]
affects: []
knowledgeBase: [ADR-004, RULE-DISCOVERY-05, RULE-ETA-03, RULE-ETA-04, RULE-ETA-05, RULE-ETA-09, RULE-ETA-10, RULE-COPY-01, CFG-ETA-REFRESH-MIN]
blockedByTbc: []
labels: [quicktrimr, phase-4, mobile, maps]
```

**Scope**

While the owning client views a live on-the-way booking, subscribe to the private fresh ETA
channel from `P4-T05`. Show a delivered ETA with its calculation time and Google Maps
attribution. Start with ETA unavailable and return to that state when an estimate expires,
the connection drops, or no fresh result is available. Clear the estimate on backgrounding,
leaving the detail or the booking leaving `on_the_way`. An `eta-unavailable` event clears the
estimate. Ignore delayed estimates with `etaUpdatedAt` at or before that event's server
`invalidatedAt`. Keep booking status visible on its normal read path. Preserve the location
privacy in `RULE-DISCOVERY-05`.

**Subscription contracts** — `client-booking-eta:<booking ID>` signals `eta`
with `bookingId`, `etaMinutes`, `etaUpdatedAt` and `etaExpiresAt`, and
`eta-unavailable` with `invalidatedAt` and the transport's optional message ID.
An owner-only `client-booking-status:<booking ID>` signal `booking-changed` carries
no booking fields. It prompts a fresh `get_client_booking` read on entry to or
exit from `on_the_way`, including when consent was never granted.

**Acceptance criteria**

- [ ] The owning client sees a fresh delivered ETA with calculation time and Google Maps attribution while the booking is on the way.
- [ ] ETA unavailable is the initial state, and returns after a dropped connection, missed refresh or any unavailable result. Reopening the view does not use an older estimate.
- [ ] The display clears on arrival, completion, cancellation, dispute, backgrounding and consent revocation.
- [ ] The UI requires no periodic location or Routes requests from the client and shows no moving marker, position or route-origin details.
- [ ] Booking detail preserves normal status, loading, error and empty states.

**Tests** — fresh delivery, expiry and unavailable states; reconnect without replay;
background and booking status changes; absence of barber location from payload and UI.

**Out of scope** — ETA calculation (`P4-T05`); the map view (`P2-T07`).

---

#### P4-T07 — Barber mark job complete

```yaml
id: P4-T07
title: "Barber mark job complete"
issueType: Task
owner: Andrew
phase: 4
priority: Highest
jiraKey: TRIMR-79
dependsOn: [P0-T06, P0-T07, P3-T04, P4-T02, P4-T05]
affects: [P4-T08, P4-T09, P4-T11]
knowledgeBase: [ADR-010, ADR-011, ADR-013, RULE-COMPLETE-01, RULE-COMPLETE-02, RULE-EARN-02, RULE-EARN-03, RULE-ETA-04, RULE-NOTIF-03, ENUM-BOOKING-STATUS, CFG-COMPLETION-RESPONSE-MIN]
blockedByTbc: []
labels: [quicktrimr, phase-4, backend]
```

**Context**

Starts the client's response window (`RULE-COMPLETE-02`). The deadline recorded here is what `P4-T11`'s auto-completion acts on, so it must be computed from the **server clock** and `CFG-COMPLETION-RESPONSE-MIN` — a client-supplied or device-derived deadline is a way to release money early.

The earning stays `pending` (`RULE-EARN-02`). Marking complete is a claim, not a settlement.

**Scope**

`mark-job-complete-by-barber` Edge Function.

Validate the barber owns the booking and it is in a valid status — `paid_confirmed`, `on_the_way` or `arrived`.

Status to `completed_by_barber`, with the client response deadline computed server-side from config.

Record `bookings.client_respond_by` and index due `completed_by_barber` bookings.
This deadline is the durable scheduling handoff to `P4-T11` under `ADR-011`.

Stop ETA refreshes (`RULE-ETA-04`).

Write one durable client notification event with the transition. `P6-T02` owns push delivery.

Earning remains `pending`.

Audit log and status history.

**Contract example** — `mark-job-complete-by-barber`

```jsonc
// request
{ "bookingId": "9a02..." }

// 200
{ "bookingId": "9a02...", "status": "completed_by_barber",
  "clientRespondBy": "2026-08-05T05:11:22Z", "earningStatus": "pending" }

// 409
{ "error": "invalid_status_transition" }
```

**Acceptance criteria**

- [ ] A barber can mark an eligible booking complete.
- [ ] Status moves to `completed_by_barber` and the client response deadline is recorded.
- [ ] **The deadline is computed from the server clock and `CFG-COMPLETION-RESPONSE-MIN`** — no literal, no client-supplied time.
- [ ] **The earning remains `pending`** (`RULE-EARN-02`).
- [ ] Auto-completion is scheduled.
- [ ] ETA refreshes stop.
- [ ] An invalid status transition returns `409 invalid_status_transition` in the shared error envelope; read permitted current state separately rather than adding a status property to the error.
- [ ] Barber A cannot complete barber B's booking.
- [ ] Calling twice is idempotent and does not extend the deadline.
- [ ] Status history and audit log are written; the client is notified.

**Tests** — invalid transitions from each status; earning still `pending` afterwards; a client-supplied deadline ignored; double call not extending the window; cross-barber denial.

**Out of scope** — the UI (`P4-T08`); client response (`P4-T09`); auto-completion (`P4-T11`).

**Sync notes** — `P4-T08` consumes the completion endpoint and receipt. `P4-T09`
and `P4-T11` both race against the persisted `bookings.client_respond_by`. Repeating a
recorded completion while the booking is still `completed_by_barber` returns the original
deadline as long as the verified capture and pending earning still qualify. `P6-T02`
consumes `private.booking_barber_completed_events`, keyed by booking ID.

---

#### P4-T08 — Barber mark complete UI

```yaml
id: P4-T08
title: "Barber mark complete UI"
issueType: Story
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-80
dependsOn: [P0-T14, P4-T02, P4-T07]
affects: []
knowledgeBase: [RULE-COMPLETE-02, RULE-EARN-02, RULE-EARN-04, RULE-COPY-01]
blockedByTbc: []
labels: [quicktrimr, phase-4, mobile]
```

**Context**

The barber taps this and expects to be paid. `RULE-EARN-02` and `RULE-EARN-04` mean two things must be said here: the client has a window to respond, and even after that the money moves to a QuickTrimr balance, not a bank account. A barber who taps complete and checks their bank an hour later needs to have already been told why it is not there.

**Scope**

A complete action on an eligible booking, visible only in a valid status.

A confirmation dialog, because completing early is a real mistake with a financial consequence.

After completing, show: the client has `CFG-COMPLETION-RESPONSE-MIN` to confirm or dispute, what happens if they do nothing, and that the earning becomes available — as a QuickTrimr balance (`RULE-EARN-04`).

Handle a booking whose status changed mid-decision, including a client who completed first (`RULE-COMPLETE-03`).

The owned booking detail can opt into the `mark_job_complete` action and the
persisted `clientRespondBy` deadline. The action follows the completion
endpoint’s eligibility checks. Existing booking detail callers keep their
original response contract.

**Acceptance criteria**

- [ ] The action appears only in a valid status.
- [ ] A confirmation dialog is required.
- [ ] After completing, the client response window and its outcomes are explained.
- [ ] **The screen states the earning becomes a QuickTrimr balance, not a bank deposit** (`RULE-EARN-04`, `RULE-COPY-01`).
- [ ] A status change mid-decision, including a client completing first, is handled with a clear message.
- [ ] Loading and error states exist; a failed call does not leave the UI showing complete.

**Tests** — action visibility per status; the client-completed-first race; the balance disclaimer present.

**Out of scope** — the function (`P4-T07`); client confirmation (`P4-T10`).

---

#### P4-T09 — Client confirm completion or dispute

```yaml
id: P4-T09
title: "Client confirm completion or dispute"
issueType: Task
owner: Andrew
phase: 4
priority: Highest
jiraKey: TRIMR-81
dependsOn: [P0-T07, P3-T04, P4-T07]
affects: [P4-T10, P4-T11, P4-T12, P4-T14, P6-T02]
knowledgeBase: [ADR-010, ADR-013, RULE-COMPLETE-02, RULE-COMPLETE-03, RULE-COMPLETE-04, RULE-COMPLETE-06, RULE-COMPLETE-07, RULE-EARN-02, RULE-EARN-03, RULE-DISPUTE-01, RULE-DISPUTE-02, RULE-DISPUTE-03, RULE-DISPUTE-06, RULE-PAY-16, ENUM-BOOKING-STATUS]
blockedByTbc: [TBC-COMPLETION-RESPONSE-BOUNDARY, TBC-COMPLETION-TRANSACTION-SCOPE]
labels: [quicktrimr, phase-4, backend]
```

**Context**

The client's side of completion, and where money is actually released. Confirming moves the earning to `available` (`RULE-EARN-02`); disputing holds it (`RULE-EARN-03`).

**`RULE-COMPLETE-03` is the case that is easy to miss:** a client can mark complete **before** the barber does, and that completes the booking immediately with no waiting window. The function must handle both orderings, not assume the barber goes first.

It also races `P4-T11`'s auto-completion at the deadline boundary — a client confirming at the moment the job fires must produce one outcome, not two.

**Scope**

`confirm-job-complete-by-client` and `open-dispute`.

Validate the client owns the booking and it is in a valid status.

**Confirm:**

- From `completed_by_barber` or `completion_prompt_sent` strictly before the saved deadline → `completed`, earning to `available`.
- From `paid_confirmed`, `on_the_way` or `arrived` → `completed` immediately (`RULE-COMPLETE-03`), earning to `available`.

**Dispute:** the owned client action saves reason category and description on one open dispute and moves the booking to `disputed` in the same transaction. The earning remains `pending`. Both response windows use the same strict server cutoff. `P4-T12` adds the admin path and reuses the write.

Client confirmation, dispute, and the shared due-completion entry point lock the request and booking in the same order and recheck current state. The due entry point requires the expected stage and its saved deadline at or before server time. `P4-T11` consumes it from the worker.

Leaving the response stages removes the booking from the due work set immediately. Preserve the recorded deadline. A stale worker call is a no-op.

Append status history, audit evidence and a durable barber notification intent in the same transaction. `P6-T02` owns delivery.

**Contract example** — `confirm-job-complete-by-client`

```jsonc
// request
{ "bookingId": "9a02..." }

// 200 — after the barber marked complete
{ "bookingId": "9a02...", "status": "completed", "earningStatus": "available" }

// 200 — client completing first (RULE-COMPLETE-03)
{ "bookingId": "9a02...", "status": "completed", "earningStatus": "available",
  "completedBy": "client" }

// 409 — auto-completion won the race
{ "error": "already_completed" }

// 409 — response window closed
{ "error": "response_window_closed" }
```

**Contract example** — `open-dispute`

```jsonc
{ "bookingId": "9a02...", "reasonCategory": "service_not_provided", "description": "The barber did not arrive." }
// 200
{ "disputeId": "f77c...", "status": "open", "bookingStatus": "disputed", "earningStatus": "pending" }
// 409 — duplicate or late response, respectively
{ "error": "dispute_already_open" }
{ "error": "dispute_window_closed" }
```

**Acceptance criteria**

- [ ] A client can confirm completion from `completed_by_barber` and `completion_prompt_sent` before the deadline, moving the earning to `available`.
- [ ] **A client can complete before the barber has**, from `paid_confirmed`, `on_the_way` or `arrived`, completing immediately (`RULE-COMPLETE-03`).
- [ ] A client can open one dispute within either response window. The reason and description are recorded and the earning stays `pending` (`RULE-EARN-03`).
- [ ] **A confirm racing auto-completion produces exactly one completion** — tested at the deadline boundary with real concurrency.
- [ ] **A double-tapped confirm releases the earning once.**
- [ ] A new confirm at or after the deadline returns `409 response_window_closed` while still awaiting response. A late dispute returns `409 dispute_window_closed`.
- [ ] Reaching a terminal state removes the booking from the due sweep. A stale worker does nothing.
- [ ] Client A cannot confirm or dispute client B's booking.
- [ ] Status history, audit records and the durable barber notification intent are written atomically.

**Tests** — the client-first completion path from each valid status; a confirm-versus-auto-complete race at the boundary, repeated, asserting one outcome; double-tap idempotency asserted on the earning; window-closed rejection; cross-client denial.

**Out of scope** — the UI (`P4-T10`), admin dispute creation and operations (`P4-T12`), automated scheduling and final prompt dispatch (`P4-T11`), and push delivery (`P6-T02`).

**Sync notes** — `P4-T11` calls `private.complete_due_booking` instead of implementing another transition. `P4-T14` can use the recorded transition and server time to establish review eligibility. `P6-T02` consumes the barber notification intent by status-history ID.

---

#### P4-T10 — Client completion confirmation UI

```yaml
id: P4-T10
title: "Client completion confirmation UI"
issueType: Story
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-82
dependsOn: [P0-T14, P4-T01, P4-T09]
affects: [P4-T13]
knowledgeBase: [RULE-COMPLETE-02, RULE-COMPLETE-03, RULE-COMPLETE-04, RULE-COMPLETE-06, RULE-COMPLETE-08, RULE-COPY-01, RULE-EARN-02, RULE-EARN-04, CFG-COMPLETION-RESPONSE-MIN, CFG-FINAL-DISPUTE-WINDOW-MIN]
blockedByTbc: [TBC-CLIENT-DISPUTE-FORM-HANDOFF]
labels: [quicktrimr, phase-4, mobile]
```

**Context**

The client's decision point before the earning becomes available to the barber. The response window and the outcome of taking no action must be clear.

**Scope**

A completion prompt on the booking detail when the booking is `completed_by_barber` or after the final prompt (`RULE-COMPLETE-04`).

Offer confirm complete and report an issue during either response stage until the saved server deadline (`RULE-COMPLETE-06`).

Show a countdown to the response deadline. Explain that taking no action completes the booking automatically and makes the earning available in the barber's QuickTrimr balance (`RULE-EARN-02`, `RULE-EARN-04`).

A "mark complete" action available before the barber has (`RULE-COMPLETE-03`), framed distinctly — it forfeits the response window, and the client should know that.

Report an issue opens the booking-specific `/report-issue/[bookingId]` route. Verify the current owned, eligible booking at that destination. The form and its submission are delivered in `P4-T13` (`RULE-COMPLETE-08`).

The owned detail opts into completion actions via `get_client_booking` with
`{ "p_booking_id": "a47bf128-940e-505f-9ddf-49053ad42b6b", "p_include_completion": true }`.
It may return `confirm_complete` and `report_issue` in `actions`. In a response stage it
also returns `completion: { "serverNow": "2026-12-01T02:15:00Z", "clientRespondBy": "2026-12-01T03:10:00Z" }`.
The existing detail response stays compatible. Use the `P4-T09` confirmation contract.

Handle the window closing while the client is deciding.

**Acceptance criteria**

- [ ] The prompt appears when the booking is `completed_by_barber` or after the final prompt.
- [ ] Confirm and report-an-issue are both available.
- [ ] **A countdown to the deadline is visible, with the consequence of inaction stated.**
- [ ] Completing early (`RULE-COMPLETE-03`) is available and framed as forfeiting the response window.
- [ ] Report an issue opens the guarded route for the same booking. A direct link rechecks ownership and current dispute eligibility.
- [ ] The window closing mid-decision renders a clear message and refreshes.
- [ ] Loading and error states exist; a failed action does not show success.
- [ ] No copy implies the client can dispute after the window.

**Tests** — countdown rendering and expiry mid-decision, confirmation reaching its endpoint, Report an issue reaching the guarded booking route, and early-completion framing.

**Out of scope** — the functions (`P4-T09`); the dispute form (`P4-T13`).

---

#### P4-T11 — Auto-completion workflows

```yaml
id: P4-T11
title: "Auto-completion workflows"
issueType: Task
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-83
dependsOn: [P0-D07, P3-T04, P4-T07, P4-T09]
affects: [P5-T04, P6-T02]
knowledgeBase: [ADR-011, ADR-013, RULE-COMPLETE-02, RULE-COMPLETE-04, RULE-COMPLETE-05, RULE-COMPLETE-06, RULE-COMPLETE-07, RULE-COMPLETE-09, RULE-COMPLETE-10, RULE-EARN-02, RULE-EARN-03, ENUM-BOOKING-STATUS, CFG-COMPLETION-RESPONSE-MIN, CFG-NO-ACTION-WARNING-HOURS, CFG-FINAL-DISPUTE-WINDOW-MIN, CFG-AUTO-COMPLETION-WORKER-OPERATIONS]
blockedByTbc: []
labels: [quicktrimr, phase-4, backend]
```

**Context**

**Money moves with nobody watching.** Two distinct flows, and both release a barber's earning without a human acting:

1. `RULE-COMPLETE-02` — the barber marked complete and the client did nothing for `CFG-COMPLETION-RESPONSE-MIN`.
2. `RULE-COMPLETE-04` — neither party acted for `CFG-NO-ACTION-WARNING-HOURS`, a final prompt is sent, and the client gets `CFG-FINAL-DISPUTE-WINDOW-MIN` to confirm or dispute.

That second flow exists so a booking cannot hang open forever, and the prompt exists so the client is warned before money moves. **Skipping the prompt and auto-completing silently is the failure mode**, and it is the one a client would reasonably call theft.

Everything here re-checks state at execution and is idempotent (`ADR-011`, `RULE-COMPLETE-05`).

**Scope**

Both flows use Supabase `pg_cron` bounded indexed due-booking sweeps (`ADR-011`) with persisted
stage deadlines, not one recurring cron job per booking. Own versioned schedules/permissions,
operational settings, protected handlers and independent heartbeat/overdue-stage monitoring.

Flow 1: sweep the persisted `bookings.client_respond_by` from `P4-T07`. At the deadline,
if still `completed_by_barber`, complete and release the earning.

Flow 2: derive the warning deadline from the Scheduled appointment or verified Available Now capture (`RULE-COMPLETE-09`). If the booking is still active and neither party has completed it, publish `completion_prompt_sent`, its full response deadline and one durable client notification intent atomically (`RULE-COMPLETE-10`). At the final check, complete and release only with matching publication evidence and no response.

Use `CFG-AUTO-COMPLETION-WORKER-OPERATIONS` for the shared batch, recovery, independent monitoring and isolated mixed-load verification.

Every job **re-reads state at execution**. A booking disputed, cancelled or completed since scheduling is left alone.

Idempotent: a duplicate fire releases the earning once.

**An open dispute always blocks release** (`RULE-EARN-03`), checked at the moment of release, not at scheduling.

A reconciliation sweep catching bookings past their deadline that no primary sweep completed,
including missing work records and interrupted claims. Recover from authoritative booking state;
preserve the original operation identity and stage deadline. Persist prompt-dispatch work with
the prompting transition and dispatch after commit. Recovery must still perform the warning
stage and preserve its full configured final dispute window, never skip straight to release
because a scheduler was late. This does not make earning eligibility depend on a mobile timer.

Audit log for every automatic transition, marked as system-actioned so it is distinguishable from a user action in `booking_status_history`.

**Acceptance criteria**

- [ ] Flow 1 completes and releases the earning at the deadline when the client did nothing.
- [ ] Flow 2 sends the final prompt at `CFG-NO-ACTION-WARNING-HOURS` and completes after `CFG-FINAL-DISPUTE-WINDOW-MIN` with no dispute.
- [ ] **The final prompt is always sent before auto-completion in flow 2** — a booking never auto-completes without it.
- [ ] All timings come from config; no literal appears in the logic.
- [ ] **Every job re-checks state at execution**; a booking disputed, cancelled or completed since scheduling is untouched.
- [ ] **A duplicate fire releases the earning exactly once** — asserted on the earning row.
- [ ] **An open dispute blocks release**, checked at release time (`RULE-EARN-03`).
- [ ] A dispute opened seconds before the job fires wins — tested at the boundary with real concurrency.
- [ ] A reconciliation sweep catches a deliberately dropped schedule.
- [ ] Automatic transitions are audit logged and marked system-actioned.

**Tests** — both flows end to end with time controlled plus a real scheduled smoke test; duplicate fire asserted on the earning; a dispute-versus-auto-complete race at the boundary, repeated; state re-check for each intervening status; the prompt asserted as sent before every flow-2 completion, including late recovery preserving the final dispute window; skipped primary work/missing work rows/interrupted claims recovered; stopped-cron independent alerts and worker API denial.

**Out of scope** — manual completion (`P4-T07`, `P4-T09`); disputes (`P4-T12`); payouts (`P3-T11`).

**Sync notes** — feed the due stage and stored deadline into `P4-T09`'s shared `private.complete_due_booking` transaction for both flows. `P5-T04` must show admin which bookings were system-completed, because that is the population a complaint comes from.

---

#### P4-T12 — Dispute creation

```yaml
id: P4-T12
title: "Dispute creation"
issueType: Task
owner: Andrew
phase: 4
priority: High
jiraKey: TRIMR-84
dependsOn: [P0-T10, P1-T02, P3-T04, P4-T09]
affects: [P4-T13, P5-T06, P5-T07, P6-T02]
knowledgeBase: [ADR-010, ADR-013, RULE-COMPLETE-06, RULE-COMPLETE-07, RULE-DISPUTE-01, RULE-DISPUTE-02, RULE-DISPUTE-03, RULE-DISPUTE-06, RULE-DISPUTE-07, RULE-DISPUTE-08, RULE-ADMIN-01, RULE-NOTIF-02, RULE-NOTIF-03, RULE-EARN-03, ENUM-DISPUTE-STATUS, ENUM-BOOKING-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-4, backend]
```

**Context**

A dispute holds money. `RULE-DISPUTE-02` and `RULE-EARN-03` mean opening one stops the barber being paid, which protects the client while the report is reviewed. Verified admins can also hold an eligible earning for an operational case.

`RULE-DISPUTE-03` — one open dispute per booking, enforced by a constraint. A double-tapped form must not create two disputes for admin to reconcile.

**Scope**

Extend the owned-client `open-dispute` operation from `P4-T09` with an authorized admin creation path for operational cases (`RULE-DISPUTE-01`). Reuse its atomic dispute write, details, unique active-dispute constraint, status history and audit evidence.

Record: booking, reason category, description, timestamp, and `open` status.

Booking to `disputed`; earning held at `pending`.

A unique constraint preventing a second open dispute per booking (`RULE-DISPUTE-03`).

Preserve the client cutoff from `P4-T09` in both response stages (`RULE-COMPLETE-06`).

Allow verified admin operations under `RULE-DISPUTE-07` through the active `P1-T02` dashboard session. Keep required, trimmed reason and description validation from `P4-T09`.

Persist one durable admin notice with either creation path. Show the newest active dispute reference and status on the verified admin home (`RULE-DISPUTE-08`). The full queue and details belong to `P5-T06`. Push delivery belongs to `P6-T02`.

Audit log (`RULE-DISPUTE-06`).

**Contract example** — `open-dispute`

```jsonc
// request
{ "bookingId": "9a02...", "reasonCategory": "service_not_provided",
  "description": "Barber did not arrive." }

// 200
{ "disputeId": "f77c...", "status": "open", "bookingStatus": "disputed",
  "earningStatus": "pending" }

// 409 — RULE-DISPUTE-03
{ "error": "dispute_already_open" }

// 409 — client outside the window
{ "error": "dispute_window_closed" }

// 409 — ineligible admin booking or earning
{ "error": "invalid_status_transition" }

// 403 — caller is neither the booking client nor a verified admin
{ "error": "forbidden" }
```

**Contract example** — `get_latest_dispute_notice` (admin-home RPC, authenticated admin only)

```jsonc
// 200
{ "notice": { "disputeId": "f77c...", "status": "open" } }

// 200 — nothing active
{ "notice": null }

// 403 — non-admin (PostgREST envelope)
{ "code": "42501", "message": "forbidden", "details": null, "hint": null }
```

**Acceptance criteria**

- [ ] The booking's client can open a dispute within a valid window.
- [ ] **Only the booking's client or an admin can create one** — another client is rejected with 403.
- [ ] The booking moves to `disputed` and the earning is held at `pending`.
- [ ] **A second open dispute for a booking is rejected by a database constraint**, proven under parallel calls and in direct SQL.
- [ ] A client dispute outside the allowed windows returns `409 dispute_window_closed`.
- [ ] A verified admin can create a dispute outside a client window on an eligible booking and cannot reopen a terminal booking or hold a released earning.
- [ ] Reason category and description are validated.
- [ ] Each dispute commits one durable admin notice. A verified admin sees the newest active reference and status on the home page. Other roles receive no notice data.
- [ ] Status history and audit log are written.

**Tests** — parallel creation producing one dispute; a foreign client rejected; window boundaries at and either side; the earning asserted still `pending`; admin eligibility and role denial, admin versus client/worker races, and notice privacy, newest-active selection and empty/error states.

**Out of scope** — the client form (`P4-T13`); full admin dispute list and detail (`P5-T06`); push delivery (`P6-T02`); resolution (`P5-T07`); Stripe chargebacks, which arrive via `P3-T03`.

**Sync notes** — `P4-T13` keeps using the client request and receipt. `P6-T02` uses the dispute ID as the admin notice identity. `P5-T07` resolves these and is the only path that releases a held earning.

---

#### P4-T13 — Dispute submission form

```yaml
id: P4-T13
title: "Dispute submission form"
issueType: Story
owner: Andrew
phase: 4
priority: Medium
jiraKey: TRIMR-85
dependsOn: [P0-T14, P4-T10, P4-T12]
affects: []
knowledgeBase: [RULE-COMPLETE-08, RULE-DISPUTE-01, RULE-DISPUTE-03, RULE-DISPUTE-04, RULE-DISPUTE-09, RULE-COPY-01, CFG-CLIENT-DISPUTE-DESCRIPTION-LENGTH]
blockedByTbc: []
labels: [quicktrimr, phase-4, mobile]
```

**Context**

A client using this is already unhappy. The form should be short, tell them what happens next, and not promise an outcome — `RULE-DISPUTE-04` puts resolution in an admin's hands, and copy suggesting an automatic refund creates an expectation QuickTrimr may not meet (`RULE-COPY-01`).

**Scope**

A dispute form on the guarded `/report-issue/[bookingId]` route from `P4-T10`: reason category from `RULE-DISPUTE-09` and a description validated against `CFG-CLIENT-DISPUTE-DESCRIPTION-LENGTH`. Submit through the existing `open-dispute` contract and examples in `P4-T12`.

Before submitting, state what happens: the booking is marked disputed, the barber is not paid pending review, and an admin reviews it. No promised timeframe unless one is committed to.

Submission disabled while in flight; a `409 dispute_already_open` routes to the existing dispute rather than showing an error.

A confirmation showing the dispute reference and its status. Use the existing owned
dispute projection for recovery, filtered by booking and limited to the newest record.
For example, the authenticated booking owner receives `[{ "id": "f77c...", "status": "under_review" }]`
from `GET /rest/v1/disputes?select=id,status&booking_id=eq.<booking-id>&order=created_at.desc,id.desc&limit=1`.
An unrelated client receives an empty array. The form never fetches the dispute text.

**Acceptance criteria**

- [ ] A client can submit a dispute with a reason category and a description.
- [ ] Required fields and description length are validated, with field-level messages.
- [ ] **The screen explains what happens next without promising an outcome** (`RULE-COPY-01`).
- [ ] Submission is disabled while in flight; **a double tap creates one dispute.**
- [ ] `409 dispute_already_open` routes to the existing dispute.
- [ ] A confirmation shows the reference and status.
- [ ] Loading and error states exist; a failed submit does not lose the description.

**Tests** — double submit producing one dispute; validation messages; the already-open route; no outcome-promising copy.

**Out of scope** — the backend (`P4-T12`); photo evidence, out of scope per `KB §16`; admin resolution (`P5-T07`, `P5-T08`).

---

#### P4-T14 — Review creation

```yaml
id: P4-T14
title: "Review creation"
issueType: Task
owner: Andrew
phase: 4
priority: Medium
jiraKey: TRIMR-86
dependsOn: [P0-D08, P0-T10, P4-T09]
affects: [P1-T12, P2-T04, P2-T06, P4-T01, P4-T15, P5-T07, P5-T12]
knowledgeBase: [ADR-013, RULE-REVIEW-01, RULE-REVIEW-02, RULE-REVIEW-03, RULE-REVIEW-04, RULE-REVIEW-05, RULE-REVIEW-06, RULE-REVIEW-07, CFG-REVIEW-DEADLINE-DAYS, CFG-REVIEW-TEXT-MAX-CHARS, RULE-REVIEW-09, RULE-REVIEW-10, CFG-REVIEW-MAX-PHOTOS]
blockedByTbc: []
labels: [quicktrimr, phase-4, backend]
```

**Context**

Reviews drive the rating clients choose barbers by, so the aggregate must be computed server-side and unwritable by a client (`RULE-REVIEW-04`).

`RULE-REVIEW-06` admits client-confirmed and auto-completed bookings, plus admin resolutions that pay the barber or make a partial refund. Open disputes, cancellations, full refunds and operational-only resolutions are not reviewable. The 14-day window starts at completion, or at resolution for an eligible admin-resolved dispute.

**Scope**

`create-review`.

Eligibility per `RULE-REVIEW-01` and `RULE-REVIEW-06`: the client's own booking, in a reviewable outcome, within `CFG-REVIEW-DEADLINE-DAYS` of the server-recorded completion or eligible dispute-resolution time.

Use one pure eligibility calculation in `packages/domain` for submission validation and the owned-booking list/detail projections. `read-client-bookings` extends those projections with server-computed review eligibility, its deadline and any existing review ID for `P4-T15`. The mobile UI must use those fields.

One review per booking, enforced by the `P0-T10` unique constraint (`RULE-REVIEW-02`).

A rating of 0.5 to 5 stars in half-star increments is required. Optional text is trimmed and validated against `CFG-REVIEW-TEXT-MAX-CHARS` (`RULE-REVIEW-03`).

Submission accepts optional photo attachments and review identity consent. The owner can also change consent from their saved review. Scope uploads to the verified review author, and only make media available in the visible profile feed.

Recompute the barber's aggregate server-side from visible reviews. Use the approved two-decimal mean consistently for public profiles, discovery sorting and pagination (`RULE-REVIEW-05`, `RULE-REVIEW-07`).

`update-review-admin-visibility` for admin moderation, audit logged.

**Contract example** — `create-review`

```jsonc
// request
{ "bookingId": "9a02...", "rating": 4.5, "text": "On time, great fade." }

// 200
{ "reviewId": "r501...", "rating": 4.5, "barberRating": 4.83, "barberRatingCount": 38 }

// 409 — RULE-REVIEW-02
{ "error": "review_already_exists" }

// 409 — outcome not reviewable per RULE-REVIEW-06
{ "error": "booking_not_reviewable" }

// 409 — review window closed
{ "error": "review_window_closed" }

// 422
{ "error": "validation_failed", "fields": { "rating": "Select 0.5 to 5 stars in half-star increments." } }
```

**Acceptance criteria**

- [ ] A client can review their own booking in a reviewable outcome per `RULE-REVIEW-06`.
- [ ] Owned-booking list/detail projections expose review eligibility and its deadline from the same rule used by `create-review`.
- [ ] **A non-reviewable outcome returns `409 booking_not_reviewable`** — each outcome tested against the decision.
- [ ] **A second review for a booking is rejected by a constraint**, proven under parallel calls.
- [ ] Another client's booking cannot be reviewed — 403.
- [ ] Only ratings from 0.5 to 5 stars in half-star increments are accepted. Optional text is trimmed and validated up to `CFG-REVIEW-TEXT-MAX-CHARS` characters.
- [ ] **The aggregate is recomputed server-side and is not client-writable** — proven by attempting to set it.
- [ ] Hide and unhide recompute the visible-review aggregate, including its two-decimal rounding, for both public profiles and discovery.
- [ ] The deadline is read from `CFG-REVIEW-DEADLINE-DAYS` (14 days at launch) and enforced from completion for normal and automatic completions, and from resolution for an eligible admin-resolved dispute; submission at or after the deadline returns `409 review_window_closed`.
- [ ] Audit logs are written for creation, moderation and author consent changes.
- [ ] An attachment is bound only to the submitting client’s eligible review. Hidden reviews receive no new public media links.

**Tests** — parallel creation producing one review; client-confirmed, client-first and both auto-completion paths allowed; open dispute and cancellation denied; `resolved_barber_paid` and `resolved_partial_refund` allowed; `resolved_client_refund` and `resolved_operational` denied; each 14-day boundary at, just inside and just outside using the correct completion or resolution timestamp; aggregate arithmetic including after hiding; a crafted aggregate write rejected; cross-client denial.

**Out of scope** — the review UI (`P4-T15`); the admin moderation UI (`P5-T12`); barber responses, out of scope.

**Sync notes** — `P1-T12` and `P2-T06` render the aggregate. `P2-T04` uses it for ranking and cursors. `P4-T01` supplies the owner-only projections for `P4-T15`. `P5-T07` writes the resolution outcome and timestamp, and `P5-T12` consumes the moderation endpoint.

---

#### P4-T15 — Client review UI

```yaml
id: P4-T15
title: "Client review UI"
issueType: Story
owner: Andrew
phase: 4
priority: Medium
jiraKey: TRIMR-87
dependsOn: [P0-D08, P0-T14, P1-T12, P4-T01, P4-T14]
affects: [P1-T12, P2-T04, P2-T06, P4-T01, P5-T12]
knowledgeBase: [RULE-REVIEW-01, RULE-REVIEW-02, RULE-REVIEW-03, RULE-REVIEW-05, RULE-REVIEW-06, RULE-REVIEW-07, RULE-REVIEW-08, CFG-REVIEW-DEADLINE-DAYS, CFG-REVIEW-TEXT-MAX-CHARS, CFG-PROFILE-REVIEW-PAGE-SIZE, RULE-REVIEW-09, RULE-REVIEW-10, CFG-REVIEW-MAX-PHOTOS]
blockedByTbc: []
labels: [quicktrimr, phase-4, mobile]
```

**Context**

The prompt after a completed booking. It must only appear when the booking is genuinely reviewable per `RULE-REVIEW-06` — a prompt on a cancelled booking that then fails at the API is worse than no prompt.

**Scope**

A review prompt on the completed booking detail and in the booking list, shown only for outcomes `RULE-REVIEW-06` permits and only until the 14-day deadline. Eligible admin-resolved disputes measure that window from resolution; other eligible outcomes measure it from completion.

Show a five-star picker with empty, half-filled and filled states. Require one selection from 0.5 to 5 stars in half-star increments and make the current value and each increment accessible. Optional text has a visible character limit.

Show an optional photo picker and an unchecked identity opt-in. Author controls remain available in their saved review.

Submission disabled while in flight; a `409 review_already_exists` shows the existing review rather than an error.

Use server-provided eligibility and the review deadline for prompts. If eligibility changes or the deadline passes while the form is open, handle `409 booking_not_reviewable` and `409 review_window_closed` with an explanation and refresh the booking state; the backend is authoritative even if the device clock differs.

The submitted review appears on the barber's profile under `RULE-REVIEW-08`, newest first in pages of `CFG-PROFILE-REVIEW-PAGE-SIZE`. A review page carries visible rating, text, signed attachment URLs and the author’s approved display name and signed avatar when they opt in. Omit booking details and private client identifiers. The shared profile and discovery rating schemas accept the approved 0.5-star minimum.

The review-aware booking read supplies the server evaluation time for prompt display. The owned booking detail also returns the author's saved rating and text for confirmation and duplicate recovery.

Dismissible without penalty, and re-reachable from the booking later while still within any deadline.

**Acceptance criteria**

- [ ] The prompt appears only for outcomes `RULE-REVIEW-06` allows.
- [ ] The prompt disappears at the configured deadline, using completion or dispute-resolution time as `RULE-REVIEW-06` requires.
- [ ] A client can select and submit each half- and full-star value in the five-star picker. The picker shows the selection visually and exposes it to assistive technology. Optional text follows the shown limit.
- [ ] Submission is disabled while in flight; **a double tap creates one review.**
- [ ] `409 review_already_exists` shows the existing review.
- [ ] A form left open past the deadline or an intervening dispute handles `409 review_window_closed` / `409 booking_not_reviewable` and refreshes eligibility.
- [ ] The barber profile pages visible reviews newest first and shows their signed attachments. The reviewer’s first name, last initial and profile photo appear only after opt-in. The feed omits booking details and internal client identifiers.
- [ ] Authors can add up to the configured photo limit when submitting and can change identity visibility from their saved review. Previously submitted reviews start anonymous.
- [ ] The prompt is dismissible and the review remains reachable from the booking within the deadline.
- [ ] Loading, error and success states exist.

**Tests** — prompt visibility per booking outcome; deadline boundaries from completion and eligible admin resolution; a form left open past expiry or an intervening dispute; double submit producing one review; the already-exists path; the review appearing on the profile.

**Out of scope** — changing review creation, eligibility or moderation writes (`P4-T14`); barber responses; moderation UI (`P5-T12`).

**Sync notes** — `P1-T12` hosts the feed, and `P2-T04` and `P2-T06` retain the same public aggregate. `P4-T01` supplies owned reads and `P5-T12` controls visibility through the existing endpoint.

---
## Phase 5 — Admin Dashboard

**Goal:** admin can see everything and resolve disputes, refunds, payouts and reliability.

Andrew owns all 13 Phase 5 tickets under `RULE-DEV-PHASE5-OWNERSHIP`. [Phase 5 Jira epic (TRIMR-88)](https://tetrias-tech.atlassian.net/browse/TRIMR-88).

**Every ticket here sits behind `P1-T02`'s server-side guard**, and every mutation re-verifies the admin role at the API. A screen hidden from a non-admin is not access control (`RULE-ADMIN-01`).

**Gate:** an admin can find any booking, understand its financial state, resolve a dispute correctly, and every action they took is reconstructable from the audit log.

---

#### P5-T01 — Admin overview

```yaml
id: P5-T01
title: "Admin overview"
issueType: Story
owner: Andrew
phase: 5
priority: High
jiraKey: TRIMR-89
dependsOn: [P0-T12, P0-T17, P1-T02, P4-T12]
affects: []
knowledgeBase: [RULE-ADMIN-01, RULE-ADMIN-04, ENUM-BOOKING-STATUS, ENUM-DISPUTE-STATUS, ENUM-PAYMENT-STATUS, ENUM-EARNING-STATUS, ENUM-PAYOUT-STATUS, RULE-ADMIN-OVERVIEW-01, RULE-ADMIN-OVERVIEW-02, CFG-ADMIN-OVERVIEW, RULE-DISPUTE-08]
blockedByTbc: [TBC-ADMIN-OVERVIEW-COUNTS, TBC-ADMIN-OVERVIEW-DRILLDOWNS]
labels: [quicktrimr, phase-5, admin]
```

**Context**

The landing page, and its real job is surfacing what needs attention rather than looking impressive. The counts that matter operationally include bookings awaiting capture (`RULE-PAY-05`), open disputes holding earnings, and failed payout items.

**Scope**

An overview with operational counts: clients, barbers, active bookings, open disputes, payments by status, and earnings by status.

**Attention panels** for bookings at `accepted_pending_payment`, payments at `capture_failed`, open or under-review disputes, and failed payout items. Each links to a bounded, read-only filtered list within the overview, oldest first, with reference, status and creation date (`RULE-ADMIN-OVERVIEW-02`). Keep the latest active dispute notice from `P4-T12`.

A Sydney calendar date filter applies to payment and earning creation dates only. Profile, active booking, active dispute and attention counts reflect current state at all ages (`RULE-ADMIN-OVERVIEW-01`). Use the shared `admin-view-platform-analytics` contract and the server configuration `CFG-ADMIN-OVERVIEW`.

Aggregate queries, filtered and indexed, never counting in the browser (`RULE-ADMIN-04`).

**Acceptance criteria**

- [ ] The overview shows counts for users, barbers, bookings, disputes, payments and earnings by status.
- [ ] **Attention panels surface stuck states** — `accepted_pending_payment`, `capture_failed`, open disputes, failed payout items — each linking to the filtered list.
- [ ] Counts come from aggregate queries; no screen fetches rows to count them.
- [ ] The Sydney date range filters only the payment and earning status breakdowns at the approved bounds.
- [ ] Admin-only access enforced server-side; a non-admin request returns no data in the body.
- [ ] Loading, error and empty states exist.

**Tests** — non-admin request asserted on the raw body for absence of counts; attention panels populated from seed data; query plans asserted as aggregates.

**Out of scope** — deep analytics (`P6-T04`); full operational lists and details (`P5-T04`, `P5-T06`, `P5-T09`, `P5-T10`); state changes and provider calls.

---

#### P5-T02 — Admin clients

```yaml
id: P5-T02
title: "Admin clients"
issueType: Story
owner: Andrew
phase: 5
priority: High
jiraKey: TRIMR-90
dependsOn: [P0-T17, P1-T02, P1-T04, P1-T05, P3-T01, P4-T14]
affects: []
knowledgeBase: [ROLE-ADMIN, RULE-ADMIN-01, RULE-ADMIN-04, ADR-013, RULE-ADMIN-CLIENT-DIRECTORY, RULE-ADMIN-CLIENT-DETAIL, CFG-ADMIN-CLIENT-READS]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin, security]
```

**Context**

Client records include home addresses. An admin can see them, and **admin access to personal data is itself worth logging** (`ADR-013`) — when a client asks who looked at their record, there has to be an answer.

**Scope**

Provide a read-only customer directory and detail page using the existing admin dashboard guard. Apply `RULE-ADMIN-CLIENT-DIRECTORY` and `RULE-ADMIN-CLIENT-DETAIL` to the server projections, filters and audit writes. Keep all pages bounded by `CFG-ADMIN-CLIENT-READS`. Show one independently paged related-record section per detail request.

**API examples**

- `admin-list-clients` accepts `{"search":"Example","setup":"complete"}` and returns `{"rows":[{"reference":"10000000-0000-4000-8000-000000000001","displayName":"Example Customer","joinedAt":"2026-12-01T00:00:00Z","onboardingComplete":true}],"nextCursor":null}`. Submit the search as POST data.
- `admin-read-client-detail` accepts `{"clientId":"10000000-0000-4000-8000-000000000001","section":"addresses"}` and returns `{"profile":{"reference":"10000000-0000-4000-8000-000000000001","displayName":"Example Customer","email":"example@example.test","mobile":null,"joinedAt":"2026-12-01T00:00:00Z","onboardingComplete":true},"section":"addresses","rows":[],"nextCursor":null}`. Use the same operation for bookings, payments, disputes and reviews, each with its own cursor.
- Both accept a paired `afterAt` and `afterId` for continuation. Missing dashboard access returns a safe denial. Invalid filters or cursors return 422. A well-formed reference without a customer returns 404. No private data accompanies errors.

**Acceptance criteria**

- [ ] An admin can search, filter and page through clients, all server-side.
- [ ] The detail view shows profile, addresses, bookings, payments, disputes and reviews.
- [ ] **Addresses do not appear in the list view**, only in detail.
- [ ] Every successful directory or detail read writes a minimal audit entry before returning data.
- [ ] The view is read-only; no edit path exists.
- [ ] **A non-admin receives no client data in the response body.**
- [ ] Pagination is server-side; no query returns an unbounded set (`RULE-ADMIN-04`).
- [ ] Loading, error and empty states exist.

**Tests** — non-admin denial on the raw body; audit entry written on detail view; list response asserted to contain no address field; pagination bounded.

**Out of scope** — editing clients; deletion and data-export requests.

---

#### P5-T03 — Admin barbers

```yaml
id: P5-T03
title: "Admin barbers"
issueType: Story
owner: Andrew
phase: 5
priority: High
jiraKey: TRIMR-91
dependsOn: [P0-T17, P1-T02, P1-T06, P1-T09, P1-T11, P2-T01, P2-T04, P3-T11, P3-T12, P5-T02]
affects: [P5-T13]
knowledgeBase: [ROLE-ADMIN, RULE-ADMIN-01, RULE-ADMIN-04, RULE-ONBOARD-04, RULE-RELY-01, RULE-RELY-06, ENUM-VERIFICATION-STATUS, ENUM-RELIABILITY-LEVEL, ADR-013, RULE-ADMIN-BARBER-DIRECTORY, RULE-ADMIN-BARBER-DETAIL, RULE-ADMIN-BARBER-CONNECT-REQUIREMENTS, CFG-ADMIN-BARBER-READS]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin]
```

**Context**

The barber record answers the two questions support actually receives: "why am I not getting bookings?" and "why haven't I been paid?" The first is usually `RULE-ONBOARD-04` or a reliability level; the second is a payout state. Both need to be visible at a glance.

**Scope**

Deliver verified dashboard reads using `RULE-ADMIN-BARBER-DIRECTORY`, `RULE-ADMIN-BARBER-DETAIL` and `CFG-ADMIN-BARBER-READS`. The discoverability summary explains all applicable eligibility blockers and restricted-last placement in each booking type. Display the last successful safe Connect requirements snapshot under `RULE-ADMIN-BARBER-CONNECT-REQUIREMENTS`. Reliability events are read-only and append-only. Reliability changes go through `P5-T13`.

**API examples**

- `admin-list-barbers` accepts `{"search":"Example","verification":"verified","reliability":"restricted"}` and returns `{"rows":[{"reference":"10000000-0000-4000-8000-000000000001","displayName":"Example Barber","joinedAt":"2026-12-01T00:00:00Z","verificationStatus":"verified","reliabilityLevel":"restricted"}],"nextCursor":null}`. Submit the search using POST.
- `admin-read-barber-detail` accepts `{"barberId":"10000000-0000-4000-8000-000000000001","section":"reliability"}` and returns the safe profile, Connect snapshot, reliability and discoverability summaries, and one bounded history page. An empty reliability section is `{"section":"reliability","rows":[],"nextCursor":null}` alongside the summaries. A synced Connect summary can contain `{"actionDue":["payout_setup"],"underReview":[]}`; a missing summary is null.
- Both accept paired `afterAt` and `afterId` cursor fields. Invalid filters, section or cursor return 422. An unknown barber reference returns 404. A caller without an active dashboard admin session receives a safe denial with no data.

**Acceptance criteria**

- [ ] An admin can search, filter and page through barbers, filtering by verification status and reliability level.
- [ ] Detail shows profile, services, Connect status with outstanding requirements, verification, reliability with history, sessions, bookings, earnings and payouts.
- [ ] **A discoverability summary states whether the barber appears in search and why not** (`RULE-ONBOARD-04`, `RULE-RELY-06`).
- [ ] The full reliability event history is shown, oldest to newest.
- [ ] The view is read-only; changes go through `P5-T13`.
- [ ] A non-admin receives no barber data in the response body.
- [ ] Pagination is server-side and each successful read is audited.
- [ ] Loading, error and empty states exist.

**Tests** — non-admin denial on the raw body; discoverability summary for both booking types and each blocking/demotion reason using seed barbers; fourth offence awaiting review versus approved suspension; cooldown versus level recovery; reliability history ordering.

**Out of scope** — reliability changes (`P5-T13`); manual Connect override.

---

#### P5-T04 — Admin bookings

```yaml
id: P5-T04
title: "Admin bookings"
issueType: Story
owner: Andrew
phase: 5
priority: Highest
jiraKey: TRIMR-92
dependsOn: [P0-T17, P1-T02, P2-T08, P3-T02, P3-T03, P3-T04, P3-T06, P3-T07, P4-T01, P4-T02, P4-T09, P4-T11, P5-T01]
affects: [P5-T05]
knowledgeBase: [ADR-010, ROLE-ADMIN, RULE-ADMIN-01, RULE-ADMIN-04, RULE-PAY-05, ENUM-BOOKING-STATUS, ENUM-PAYMENT-STATUS, ENUM-EARNING-STATUS, ADR-013, RULE-ADMIN-BOOKING-DIRECTORY, RULE-ADMIN-BOOKING-DETAIL, CFG-ADMIN-BOOKING-READS]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin]
```

**Context**

The screen support lives in. When a client says they were charged and the barber never arrived, this is where the answer is, and it has to hold the **whole** story: the request, the payment, the earning, the status history, and whether a transition was made by a person or by a job.

That last distinction matters. `P4-T11` completes bookings automatically, and "the system completed this at 6 hours because nobody responded" is a very different conversation from "the client confirmed".

**Scope**

Use the admin session guard and the list, privacy, paging and audit rules in `RULE-ADMIN-BOOKING-DIRECTORY` and `RULE-ADMIN-BOOKING-DETAIL`. Use the recorded facts for snapshots, payments, earnings, disputes, refunds and cancellations. Display system and human status transitions distinctly. Status changes remain owned by `P5-T05`.

**API examples**

- `admin-list-bookings` accepts `{"statusFilter":"accepted_pending_payment","from":"2026-12-01","to":"2026-12-05","limit":20}` and returns `{"results":[],"nextCursor":null}` when no bookings match. Dates refer to booking creation in Sydney. `reference` accepts an exact booking or linked request UUID. A cursor continues the same filters.
- `admin-get-booking-detail` accepts `{"bookingId":"10000000-0000-4000-8000-000000000001","section":"history"}` and returns the booking, linked request, earning and cancellation summaries plus one history page `{"section":"history","rows":[],"nextCursor":null}`. The `payments`, `disputes` and `refunds` sections return their own bounded pages.
- Both reject invalid bounds, filters or cursors with a safe validation error. Unknown detail booking IDs return 404. Callers without an active dashboard admin session receive no booking data.

**Acceptance criteria**

- [ ] An admin can search and filter bookings by status, type, date range, client and barber, all server-side.
- [ ] Detail shows request snapshots, booking, full status history, payment, earning, dispute, refund and cancellation.
- [ ] **Status history distinguishes system-actioned transitions from user actions.**
- [ ] A filter surfaces bookings stuck at `accepted_pending_payment`.
- [ ] Amounts render from integer cents through the shared `Money` component.
- [ ] The Stripe payment reference is shown so a record can be reconciled against Stripe.
- [ ] The view is read-only; overrides go through `P5-T05`.
- [ ] A non-admin receives no booking data in the response body.
- [ ] Pagination is server-side and every successful list or detail read is audited.
- [ ] Loading, error and empty states exist.

**Tests** — non-admin denial on the raw body; system-versus-user attribution rendered for an auto-completed booking; the stuck-state filter returning seeded `accepted_pending_payment` rows; pagination bounded.

**Out of scope** — overrides (`P5-T05`); dispute resolution (`P5-T08`); refunds (`P5-T07`).

**Sync notes** — this is the reconciliation surface for every Phase 3 and 4 ticket. Expose the approved reconciliation fields. Further operational disclosures follow the knowledge-base decision process.

---

#### P5-T05 — Admin booking status override

```yaml
id: P5-T05
title: "Admin booking status override"
issueType: Task
owner: Andrew
phase: 5
priority: High
jiraKey: TRIMR-93
dependsOn: [P4-T11, P5-T04]
affects: []
knowledgeBase: [ADR-010, ADR-013, RULE-ADMIN-01, RULE-ADMIN-02, RULE-ADMIN-BOOKING-OVERRIDE, RULE-COMPLETE-04, RULE-COMPLETE-06, RULE-EARN-02, RULE-EARN-03, RULE-PAY-16, ENUM-BOOKING-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin, backend, security]
```

**Context**

The escape hatch, and the most dangerous function in the admin dashboard. `RULE-ADMIN-02` — it validates the transition, requires a reason, and **never silently bypasses a financial rule.**

The specific thing to prevent: an override that moves a booking to `completed` without releasing the earning, or that releases an earning while a dispute is open. An override that leaves the financial state inconsistent with the booking state is worse than no override, because the inconsistency is invisible until reconciliation.

**Scope**

`admin-override-booking-status`.

Expose the completion action on the admin booking detail screen with a confirmation dialog, the stored earning amount and a required reason. Verify the active dashboard admin on the server.

**Allowed transitions** under `RULE-ADMIN-BOOKING-OVERRIDE`:

| Current status | Target status | Required evidence |
| --- | --- | --- |
| `completed_by_barber` | `completed` | Saved customer response deadline reached |
| `completion_prompt_sent` | `completed` | Saved customer response deadline reached and matching final-prompt publication |

Apply the shared locked completion and earning release operation. Require verified full capture and an eligible pending earning. Reject open and under-review disputes and Stripe payment-review holds. General admin refunds are owned by `P5-T07`.

Status history and audit log recording the admin, the reason, and the before and after.

**Contract example** — `admin-override-booking-status`

```jsonc
// request
{ "bookingId": "9a02...", "toStatus": "completed",
  "reason": "The completion workflow missed the saved response deadline." }

// 200
{ "bookingId": "9a02...", "status": "completed",
  "earningStatus": "available", "auditLogId": "al99..." }

// 422 — missing reason
{ "error": "validation_failed", "fields": { "reason": "Required" } }

// 409 — transition not permitted
{ "error": "transition_not_allowed" }

// 409 — would release an earning with a dispute open
{ "error": "dispute_open" }

// 409 — stored payment or earning is ineligible
{ "error": "invalid_status_transition" }

// 403
{ "error": "forbidden" }
```

**Acceptance criteria**

- [ ] An admin can override a booking status within the documented allowed-transition matrix.
- [ ] **A transition outside the matrix returns `409 transition_not_allowed`.**
- [ ] **A reason is mandatory**; a request without one is rejected.
- [ ] Financial consequences are applied through the owning functions, never written directly.
- [ ] **An override that would release an earning while a dispute is open is rejected** (`RULE-EARN-03`).
- [ ] **A client or barber calling this receives 403** — verified by calling the endpoint directly.
- [ ] Status history and audit log record the admin, the reason, and the before and after.
- [ ] Errors are typed and safe.

**Tests** — every disallowed transition rejected; missing reason rejected; the dispute-open guard; role denial at the API for client and barber; the earning state after each permitted override asserted consistent with the booking state.

**Out of scope** — dispute resolution (`P5-T07`); refunds (`P5-T07`); reliability (`P5-T13`).

---

#### P5-T06 — Admin disputes list

```yaml
id: P5-T06
title: "Admin disputes list"
issueType: Story
owner: Andrew
phase: 5
priority: Highest
jiraKey: TRIMR-94
dependsOn: [P0-T17, P1-T02, P4-T12, P5-T04]
affects: [P5-T08]
knowledgeBase: [ROLE-ADMIN, ADR-013, RULE-ADMIN-01, RULE-ADMIN-04, RULE-DISPUTE-01, RULE-DISPUTE-02, RULE-DISPUTE-08, RULE-EARN-03, ENUM-DISPUTE-STATUS, RULE-ADMIN-DISPUTE-QUEUE, RULE-ADMIN-DISPUTE-DETAIL, CFG-ADMIN-DISPUTE-READS, RULE-ADMIN-BOOKING-DETAIL, CFG-ADMIN-BOOKING-READS]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin]
```

**Context**

Every open dispute is a barber not being paid and a client waiting. Age is the metric that matters, so the list leads with it rather than burying it.

**Scope**

Extend the minimal notice on the admin home from `P4-T12` with the full operational view.

A server-filtered, paginated queue governed by `RULE-ADMIN-DISPUTE-QUEUE`. Default to Active, oldest first. Show case age and the exact persisted amount held for the active dispute.

Detail governed by `RULE-ADMIN-DISPUTE-DETAIL`: the selected dispute's reason and description, customer and barber display names and references, the approved booking record, payment and earning state, and the booking's paginated status history. The booking and financial projection reuses `P5-T04`.

Enough context to decide without leaving the page. An admin who has to open three screens to resolve one dispute will resolve it on partial information.

Read-only. Resolution is `P5-T07` and `P5-T08`.

**API examples**

- `admin-list-disputes` accepts `{"statusFilter":"active","limit":20}` and returns `{"results":[],"nextCursor":null,"evaluatedAt":"2026-12-06T04:00:00Z"}` when no disputes match. A row includes dispute and booking references, status, creation time and nullable held earning cents. Pass the returned cursor with the same filter.
- `admin-get-dispute-detail` accepts `{"disputeId":"10000000-0000-4000-8000-000000000001","section":"history"}`. It returns the selected dispute, participant display names and references, the recorded held earning and the approved booking record with its selected history page. Payment and refund rows use their own bounded sections.
- Invalid filters, cursors and bounds are rejected with safe validation errors. Missing detail records return 404. Non-admins and expired dashboard sessions receive no dispute data.

**Acceptance criteria**

- [ ] An admin can list and filter disputes by status, paginated server-side.
- [ ] **Open disputes are ordered oldest first** and show their age and the held earning amount.
- [ ] Detail shows reason, description, booking, client, barber, payment, earning and status history.
- [ ] The held earning amount is shown, so the financial exposure is visible.
- [ ] The view is read-only.
- [ ] A non-admin receives no dispute data in the response body.
- [ ] Loading, error and empty states exist.

**Tests** — non-admin denial on the raw body; ordering by age; the held amount matching the earning row.

**Out of scope** — resolution (`P5-T07`, `P5-T08`).

**Sync notes** — `P4-T12` keeps the minimal home notice. `P5-T08` can extend the dedicated detail with its separately authorised resolution UI. `P5-T04` keeps its existing booking privacy boundary and bounds.

---

#### P5-T07 — Admin dispute resolution and refunds

```yaml
id: P5-T07
title: "Admin dispute resolution and refunds"
issueType: Task
owner: Andrew
phase: 5
priority: Highest
jiraKey: TRIMR-95
dependsOn: [P0-D02, P0-D03, P0-D08, P3-T07, P4-T12, P5-T06]
affects: [P5-T08]
knowledgeBase: [ADR-009, ADR-010, ADR-013, RULE-ADMIN-01, RULE-ADMIN-03, RULE-ADMIN-DISPUTE-SETTLEMENT, RULE-ADMIN-REFUND-ELIGIBILITY, RULE-ADMIN-REFUND-RECONCILIATION, RULE-DISPUTE-04, RULE-DISPUTE-05, RULE-DISPUTE-06, RULE-CANCEL-05, RULE-CANCEL-07, RULE-CANCEL-09, RULE-EARN-02, RULE-EARN-03, RULE-PAY-04, RULE-PAY-06, RULE-PAY-09, RULE-PAY-11, RULE-PAY-16, RULE-REVIEW-06, ENUM-DISPUTE-STATUS, ENUM-EARNING-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin, backend, stripe, security]
```

**Context**

The admin path that resolves a disputed earning or refunds a captured payment; ordinary cancellation is owned by `P3-T07`. `RULE-DISPUTE-05` requires resolution to update the dispute, booking, payment **and** earning consistently, or none of them. A partial application is a financial inconsistency that surfaces weeks later at reconciliation.

`RULE-ADMIN-03` — refunds are idempotent against Stripe. An admin double-clicking must refund once.

**Scope**

`admin-resolve-dispute` supports full client refund, partial client refund, barber paid, and operational closure with an explicit financial decision under `RULE-ADMIN-DISPUTE-SETTLEMENT`.

`admin-issue-refund` accepts a verified admin's standalone refund intent on an eligible captured booking under `RULE-ADMIN-REFUND-ELIGIBILITY`.

Admin role verified server-side; a mandatory reason (`RULE-DISPUTE-04`).

Refund amounts calculated server-side from the booking snapshot (`RULE-CANCEL-05`), using the same `packages/domain` functions as `P3-T07`. **An admin-supplied amount is bounded** by what was actually captured — an admin cannot refund more than was taken. For service refunds, apply `RULE-PAY-11`'s proportional commission reversal from original snapshots and cumulative refunds; barber-paid retains the normal split. Cancellation/inconvenience allocations instead follow `RULE-CANCEL-07`: zero commission and only the adjusted inconvenience entitlement, never an additional service earning. QuickTrimr absorbs retained processing fees in both cases. Further refunds must account for amounts already refunded and the existing adjusted entitlement, not recompute from today's config or pay the original service net again.

Persist the authorised operation and payout hold before contacting Stripe. Commit the verified result and related state in one transaction under `RULE-ADMIN-REFUND-RECONCILIATION`. Leave the case active while Stripe is pending or uncertain. Apply the approved correction if Stripe later reverses a reported success.

Idempotent on the server-reserved operation (`RULE-PAY-04`). Reuse the same operation on duplicate calls. A new refund intent must match the reviewed cumulative refunded total. A replacement must explicitly reference its verified failed predecessor.

Earning updated: `reversed` on a full refund, adjusted on a partial, `available` when the barber is paid.

Audit log recording the admin, the outcome, the reason, and every amount (`RULE-DISPUTE-06`). While holding the booking lock, persist the server-owned outcome and `resolved_at` time for review eligibility and its deadline (`RULE-REVIEW-06`, `P4-T14`).

**Contract example** — `admin-resolve-dispute`

For a first 2000-cent service refund on a 4500-cent capture with 900-cent original commission, retained commission is 500 and barber entitlement is 2000. `platformRetainedCents` is commission **before processing fees**; with an illustrative retained fee of 107, QuickTrimr's post-processing position is 393. Thus 2000 + 2000 + 393 + 107 = 4500. Do not treat commission as the post-fee position or use 107 as a configured fee.

```jsonc
// request
{ "disputeId": "f77c...", "outcome": "resolved_partial_refund",
  "refundCents": 2000, "reviewedRefundedCents": 0, "reason": "Agreed partial service refund." }

// 200
{ "operationId": "ab12...", "disputeId": "f77c...", "bookingId": "9a02...",
  "status": "resolved_partial_refund", "financialOutcome": "resolved_partial_refund",
  "bookingStatus": "admin_resolved", "refundCents": 2000, "refundedCents": 2000,
  "barberNetCents": 2000, "platformRetainedCents": 500, "retainedProcessingFeeCents": 107,
  "platformAfterProcessingCents": 393, "capturedCents": 4500, "earningStatus": "available",
  "resolvedAt": "2026-12-06T04:00:00Z", "auditLogId": "al99..." }

// 202 — reconciling the same authorised Stripe operation
{ "operationId": "ab12...", "refundStatus": "pending" }

// 422 — refund exceeds what was captured
{ "error": "validation_failed",
  "fields": { "refundCents": "Cannot exceed captured amount of 4500" } }

// 409 — already resolved
{ "error": "dispute_already_resolved" }

// 502 — Stripe failed; nothing was marked resolved
{ "error": "stripe_unavailable", "fields": { "operationId": "ab12..." } }
```

**Contract example** — `admin-issue-refund`

```jsonc
// request — the amount is an intent validated against remaining capture
{ "bookingId": "33333333-3333-4333-8333-333333333333", "refundCents": 2000, "reviewedRefundedCents": 0,
  "reason": "Agreed service refund." }

// 200 — verified settlement of the first refund on a 4500-cent capture
{ "bookingId": "33333333-3333-4333-8333-333333333333", "operationId": "ab12...",
  "refundId": "re_synthetic", "bookingStatus": "completed", "earningStatus": "available",
  "refundCents": 2000, "refundedCents": 2000, "capturedCents": 4500, "remainingRefundableCents": 2500,
  "barberNetCents": 2000, "platformRetainedCents": 500, "retainedProcessingFeeCents": 107,
  "platformAfterProcessingCents": 393, "auditLogId": "11111111-1111-4111-8111-111111111111" }

// 409 — the stored booking or payment is ineligible
{ "error": "refund_not_eligible" }
```

**Acceptance criteria**

- [ ] An admin can resolve a dispute with any supported outcome.
- [ ] **A reason is mandatory.**
- [ ] Refund amounts are calculated server-side using the same `packages/domain` functions as `P3-T07`.
- [ ] **A refund exceeding the captured amount is rejected.**
- [ ] **All state changes apply together or not at all** — a Stripe failure leaves the dispute `open` and nothing marked resolved.
- [ ] **A duplicate resolution refunds once** — proven against the Stripe test dashboard.
- [ ] The earning is updated correspondingly and is never left `available` on a fully refunded booking.
- [ ] Amounts reconcile: refund plus barber amount plus platform position plus unreturned Stripe fee equals the captured total.
- [ ] **A client or barber calling this receives 403** — verified at the API.
- [ ] No lock is held across the Stripe call.
- [ ] The audit log records the admin, outcome, reason and every amount.
- [ ] The server persists the validated admin-selected resolution outcome and server-generated `resolved_at` time for `RULE-REVIEW-06`; a request cannot supply the timestamp or bypass admin authorization.

**Tests** — a simulated Stripe failure leaving the dispute open and nothing partially applied; duplicate resolution asserted as one refund in Stripe; over-refund rejected; reconciliation asserted per outcome; role denial at the API; the earning state after each outcome; persisted resolution outcome and server timestamp (unchanged on duplicate resolution) supporting `RULE-REVIEW-06`.

**Out of scope** — the UI (`P5-T08`); Stripe-initiated chargebacks, which arrive via `P3-T03`.

**Sync notes** — reuse the domain allocation and existing cancellation obligations from `P3-T07`. `P3-T03` reconciles provider changes and `P3-T10` and `P3-T11` enforce payout holds and preserve payout history. `P4-T14` and `P4-T15` consume the durable resolution and its server time. `P5-T08` and `P5-T09` consume the verified receipt, pending state and review result.

---

#### P5-T08 — Admin dispute resolution UI

```yaml
id: P5-T08
title: "Admin dispute resolution UI"
issueType: Story
owner: Andrew
phase: 5
priority: High
jiraKey: TRIMR-96
dependsOn: [P0-D03, P0-T17, P5-T06, P5-T07]
affects: []
knowledgeBase: [ADR-009, RULE-DISPUTE-04, RULE-DISPUTE-05, RULE-ADMIN-03, RULE-ADMIN-DISPUTE-SETTLEMENT, RULE-ADMIN-REFUND-RECONCILIATION, RULE-ADMIN-DISPUTE-PREVIEW-FEE, RULE-ADMIN-DISPUTE-CANCELLATION-DISPLAY, RULE-CANCEL-07, RULE-PAY-11]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin]
```

**Context**

An admin resolving a dispute is moving real money in a way that cannot be undone by clicking again. The screen's job is to make the financial consequence unmissable **before** confirmation, computed by the same functions the backend will use — not estimated.

**Scope**

A resolution action on the dispute detail: outcome selection, a refund amount for the partial case, and a mandatory reason.

For an operational closure, collect the explicit financial outcome required by `RULE-ADMIN-DISPUTE-SETTLEMENT`. Pass the reviewed refunded total. An HTTP 202 receipt is an in-progress operation. Show that state and reuse the original confirmation when checking the result. A later correction uses the current case and payment state.

**A financial impact summary before confirmation** — client refund, barber receives, platform retains, and what Stripe keeps — from the shared `packages/domain` functions.

Wait for verified fee evidence before enabling confirmation (`RULE-ADMIN-DISPUTE-PREVIEW-FEE`). Show a separately labelled, read-only cancellation breakdown on the existing booking detail (`RULE-ADMIN-DISPUTE-CANCELLATION-DISPLAY`). Show QuickTrimr's negative post-processing position when applicable and cover both allocation paths in the displayed-impact tests.

`ConfirmDialog` from `P0-T17` with the impact in the body and the reason required.

The refund input bounded by the captured amount, validated before submission and again at the API.

Result state showing what was actually applied; a Stripe failure states plainly that nothing was changed.

**Contract examples**

- On an active dispute, the guarded resolution context can return `preview: { capturedCents: 4503, commissionCents: 900, refundedCents: 0, stripeFeeCents: 107 }`. A null fee prevents confirmation. A pending operation can be checked using its original stored approval. Only the approving admin can replay it.
- The guarded booking cancellation read can return `{ status: "succeeded", capturedCents: 4503, commissionCents: 900, refundCents: 3378, stripeFeeCents: 107 }`. The existing detail displays 1125 cents of inconvenience entitlement, zero retained commission and a net platform position of -107 cents.
- Confirmation sends the reviewed intent to `admin-resolve-dispute`; use the `P5-T07` contract for the verified receipt, pending, failed and conflict results.

**Acceptance criteria**

- [ ] An admin can select an outcome, enter a refund amount where applicable, and must enter a reason.
- [ ] **The financial impact is shown before confirmation** — client refund, barber amount, platform position, Stripe fee.
- [ ] **The displayed figures come from the shared domain functions**, not a client-side estimate.
- [ ] The refund input is bounded by the captured amount, with the bound shown.
- [ ] Confirmation is required, with the impact in the dialog body and the reason captured.
- [ ] The result shows what was applied and matches what was displayed.
- [ ] **A Stripe failure states plainly that nothing was changed** and the dispute remains open.
- [ ] `409 dispute_already_resolved` refreshes and shows the existing resolution.
- [ ] Loading and error states exist; a double click resolves once.

**Tests** — displayed impact matching the backend result for every outcome; Stripe failure rendering the unchanged state; double click producing one resolution; the refund bound enforced in the form.

**Out of scope** — the function (`P5-T07`); support ticketing, out of scope per `KB §16`.

---

#### P5-T09 — Admin payments and earnings

```yaml
id: P5-T09
title: "Admin payments and earnings"
issueType: Story
owner: Andrew
phase: 5
priority: High
jiraKey: TRIMR-97
dependsOn: [P0-D02, P0-T17, P1-T02, P3-T03, P3-T04]
affects: [P5-T10]
knowledgeBase: [ADR-009, ROLE-ADMIN, RULE-ADMIN-01, RULE-ADMIN-04, RULE-ADMIN-FINANCIAL-LIST-BOUNDS, RULE-ADMIN-FINANCIAL-INCOMPLETE-TOTALS, CFG-ADMIN-OVERVIEW, RULE-PAY-08, RULE-PAY-10, RULE-PAY-11, RULE-PAY-16, RULE-CANCEL-07, ENUM-PAYMENT-STATUS, ENUM-EARNING-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin, security]
```

**Context**

The reconciliation surface. When QuickTrimr's Stripe balance does not match what the database says, this is where the difference is found — which means every row needs its Stripe reference, and the totals need to be derived from the rows rather than stored separately.

`RULE-PAY-10` still applies: an admin needs the Stripe payment intent id to look a record up, not the full payment method or any card data.

**Scope**

Payments list: status, date range, client, barber, amount range. Each row carries its Stripe payment intent id.

Earnings list: status, barber, date range, with gross, commission and net.

Distinguish commission from QuickTrimr's post-processing position (`RULE-PAY-11`). Reconcile against actual Stripe-reported retained processing fees, show negative platform positions after full refunds, and do not label this limited cash allocation as profit. Processing fees never reduce barber net.

Include `RULE-CANCEL-07` examples: fully reversed commission, the adjusted inconvenience entitlement and negative QuickTrimr processing cost. Preserve the original snapshot separately from adjusted amounts; an available inconvenience earning does not mean the cancelled service was completed. Test the resulting filtered totals.

Detail linking a payment to its booking, its earning and any refund, so the full chain is traversable in both directions.

Totals derived from the filtered set and clearly scoped to the filter — a total that silently means something other than what is on screen is a reconciliation trap.

Use `RULE-ADMIN-FINANCIAL-LIST-BOUNDS` for date limits, ordering and pagination. Flag incomplete evidence per `RULE-ADMIN-FINANCIAL-INCOMPLETE-TOTALS` and withhold the affected fee or net total while keeping confirmed capture and refund totals available.

**No card data, no payment method detail, no Stripe secret.** The reference is enough to look it up in Stripe.

**Contract examples**

- `admin_list_financial_records` with `p_kind: "payments", p_query: { status: "captured", from: "2026-12-01", to: "2026-12-11", minGrossCents: 1000, limit: 20 }` returns `{ rows, totals, nextCursor, from, to }`. Each payment row carries its safe PaymentIntent reference when assigned. `totals` covers the entire requested filter on every page. Use `p_kind: "earnings"` for earnings with gross, original and adjusted commission and net cents. A cursor is valid only within its original filters.
- `admin_get_financial_record` with `p_kind: "payments", p_reference: "10000000-0000-4000-8000-000000000001"` returns the matched payment, booking and earning references, plus bounded refund and review sections. An earnings lookup links to its payment and booking. A refund lookup opens that payment's matching refund and validates the relationship. Deny inactive and non-admin sessions before reading any referenced record.

**Acceptance criteria**

- [ ] An admin can list and filter payments and earnings, server-side and paginated.
- [ ] Each payment row shows its Stripe payment intent id for reconciliation.
- [ ] Earnings show gross, commission and net, formatted from integer cents by the shared component.
- [ ] Payment, booking, earning and refund are linked and traversable in both directions.
- [ ] Totals are derived from the filtered set and labelled as such.
- [ ] **No card number or payment method detail is shown** (`RULE-PAY-10`).
- [ ] A non-admin receives no payment data in the response body.
- [ ] No unbounded query (`RULE-ADMIN-04`).
- [ ] Loading, error and empty states exist.

**Tests** — non-admin denial on the raw body; totals matching the sum of the filtered rows; the raw response asserted for absence of card data; pagination bounded.

**Out of scope** — payout batches (`P5-T10`); issuing refunds (`P5-T07`); accounting exports, out of scope per `KB §16`.

---

#### P5-T10 — Admin payout batches

```yaml
id: P5-T10
title: "Admin payout batches"
issueType: Story
owner: Andrew
phase: 5
priority: Medium
jiraKey: TRIMR-98
dependsOn: [P0-D05, P0-T17, P3-T10, P3-T11, P5-T09]
affects: []
knowledgeBase: [ADR-009, ROLE-ADMIN, RULE-ADMIN-01, RULE-ADMIN-PAYOUT-READS, RULE-ADMIN-PAYOUT-ATTENTION, CFG-ADMIN-OVERVIEW, RULE-EARN-05, RULE-EARN-06, RULE-EARN-07, RULE-PAY-10, ENUM-PAYOUT-STATUS, ENUM-EARNING-STATUS]
blockedByTbc: []
labels: [quicktrimr, phase-5, admin, stripe]
```

**Context**

Where a barber's "I haven't been paid" is answered. A **failed** payout item is the case that matters: money that should have moved and did not, sitting where nobody looks unless it is surfaced.

**Scope**

A payout batch list with scheduled cut-off, status, date range and totals, and a detail view of items per barber with amount, status and separate Stripe transfer and bank-payout references. Funding success is not bank payment; show retries/corrections without erasing history, estimated arrival when known, held age, provider holding deadline, next action and retry eligibility. Standard Connect/payout costs are separate platform costs, not a reduction of barber entitlement.

**A failed-items view across all batches**, including action-required and uncertain-outcome items, because these must not be silently stranded. Surface the alerts/operational escalation information produced by `P3-T11`; no hardcoded invented retry deadline or automatic forfeiture.

Include unqueued bank/account holds in the actionable population, linked to the affected earnings without inventing a batch item or transfer reference. The view must work for an account whose first payout was blocked before queueing.

Each item links to its earnings and their bookings.

Batch totals reconciling against item totals, shown together so a discrepancy is visible rather than inferred.

Read-only. Retry behaviour follows `P0-D05` and is owned by `P3-T11`; no manual transfer is triggered from this screen.

No bank account details or Stripe secrets — safe transfer/payout references and corrective guidance are enough. Bank-detail correction stays in the secure Stripe flow; this screen never edits a payout destination.

**Contract examples**

- `admin_list_payout_batches` with `{p_status: "failed", p_from: "2026-12-01", p_to: "2026-12-11"}` returns `{rows, from, to, nextCursor}`. Each row carries the batch reference, scheduled cutoff when recorded, current status and recorded queued total when available.
- `admin_list_payout_attention` returns separately paged `items` and `holds` with the relevant processing evidence and server evaluation time. The holds page uses barber references and exposes no fabricated batch or provider identifier.
- `admin_get_payout_record` with `{p_kind: "batch", p_reference: "10000000-0000-4000-8000-000000000001"}` returns the batch summary, queue and item totals and a bounded item page. `item` reads expose the selected obligation's independently paged earnings, attempts or history. `hold` reads link the selected barber's unqueued balance to currently qualifying earnings. Every read requires the verified dashboard session.

**Acceptance criteria**

- [ ] An admin can list payout batches with status, date and totals, paginated server-side.
- [ ] Batch detail distinguishes transfer funding from bank payout, shows both references and estimated arrival when known, and never labels a mixed paid/failed batch as paid.
- [ ] **A failed-items view exists across all batches**, including holds and unknown outcomes with age, provider deadline, next action and retry eligibility; a late failure remains visible with its correction history.
- [ ] Items link to their earnings and bookings.
- [ ] **Batch totals and the sum of item totals are shown together**, so a discrepancy is visible.
- [ ] The view is read-only; no manual transfer can be triggered.
- [ ] **No bank account detail or Stripe secret is shown** (`RULE-PAY-10`).
- [ ] A non-admin receives no payout data in the response body.
- [ ] Loading, error and empty states exist.

**Tests** — non-admin denial on the raw body; totals reconciling against items without fee deductions from barber net; failed-items view returning failed/held/uncertain/late-failure cases; transfer success plus pending bank payout not shown as paid; mixed-success batch; age/deadline/next-action display; no retry/destination-edit controls; raw response asserted for absence of bank details.

**Out of scope** — triggering payouts (`P3-T11`); accounting exports.

---

#### P5-T11 — Admin service categories

```yaml
id: P5-T11
title: "Admin service categories"
issueType: Story
owner: Andrew
phase: 5
priority: Medium
jiraKey: TRIMR-99
dependsOn: [P0-T17, P1-T02, P1-T10]
affects: []
knowledgeBase: [ADR-013, RULE-SERVICE-01, RULE-SERVICE-03, RULE-SERVICE-05, RULE-SERVICE-06, RULE-ADMIN-01, RULE-ADMIN-04, RULE-ADMIN-SERVICE-CATEGORY-READS, CFG-ADMIN-OVERVIEW]
blockedByTbc: [TBC-ADMIN-SERVICE-CATEGORY-READS]
labels: [quicktrimr, phase-5, admin]
```

**Context**

The UI over `P1-T10`. The consequences that need surfacing before an admin acts: archiving a category removes it from every barber's future selections, and narrowing a price bound can leave existing barber prices outside the new range.

That second one is the trap. An admin lowering a maximum price does not think about the barbers already above it, and the system should tell them how many there are before they confirm.

**Scope**

A category list with create, edit and archive.

Create and edit forms for display name, description, order, and min and max price in integer cents, validated against `P1-T10`.

**Before archiving**, show how many barbers currently offer the category and confirm.

**Before narrowing a price bound**, show how many active barber prices would fall outside the new range and explain that the backend rejects the change until those prices fit (`RULE-SERVICE-06`). Exclude archived services; existing bookings remain unchanged.

Drag or numeric reordering.

The slug shown but not editable after creation.

Audit logs written by the backend, and visible in the detail view.

Use dashboard-guarded, server-paged reads for Active and Archived categories and the selected category's audit history. Show point-in-time impact counts and reuse the existing verified category writes and shared validators.

**Contract examples**

- `admin_list_service_categories({p_archived: false})` returns `{rows, nextCursor}`. The cursor is the last row's reference and is scoped to the archive filter.
- `admin_get_service_category({p_id: "10000000-0000-4000-8000-000000000001"})` returns `{category, events, nextCursor}` with newest-first catalogue audit evidence.
- `admin_service_category_impact({p_id, p_min_cents: 2000, p_max_cents: 4000})` returns `{affectedCount: 2}` for two active out-of-range services. Omitting both bounds returns the active offering-barber count. An inverted range returns 422 and a caller without a dashboard session receives 401 or 403.
- Create, update (including numeric reordering) and archive use the `P1-T10` requests and error responses. A submitted slug in an update receives `409 slug_immutable`.

**Acceptance criteria**

- [ ] An admin can create, edit, archive and reorder categories.
- [ ] Price bounds are validated; a maximum below a minimum is rejected.
- [ ] **Archiving shows how many barbers offer the category and requires confirmation.**
- [ ] **Narrowing a price bound shows how many existing barber prices would fall outside it**, and states what happens to them.
- [ ] The slug is displayed but not editable after creation.
- [ ] Category changes are audit logged and the log is visible in detail.
- [ ] A non-admin cannot reach the screen or its mutations — verified at the API.
- [ ] Loading, error and empty states exist.

**Tests** — the archive impact count matching seed data; the price-bound impact count; slug immutability in the form and at the API; role denial at the API.

**Out of scope** — changing the category mutation rules (`P1-T10`); barber pricing (`P1-T11`).

---

#### P5-T12 — Admin reviews and moderation

```yaml
id: P5-T12
title: "Admin reviews and moderation"
issueType: Story
owner: Andrew
phase: 5
priority: Low
jiraKey: TRIMR-100
dependsOn: [P0-T17, P1-T02, P4-T14]
affects: []
knowledgeBase: [ADR-013, RULE-REVIEW-03, RULE-REVIEW-04, RULE-REVIEW-05, RULE-REVIEW-07, RULE-REVIEW-08, RULE-REVIEW-09, RULE-REVIEW-10, RULE-ADMIN-01, RULE-ADMIN-04, RULE-ADMIN-REVIEW-DIRECTORY, RULE-ADMIN-REVIEW-CONFIRMATION, CFG-ADMIN-OVERVIEW]
blockedByTbc: [TBC-ADMIN-REVIEW-DIRECTORY, TBC-ADMIN-REVIEW-CONFIRMATION]
labels: [quicktrimr, phase-5, admin]
```

**Context**

Hiding a review changes a barber's public rating (`RULE-REVIEW-04`, `RULE-REVIEW-05`), so it is a moderation action with a commercial effect and belongs in the audit log with a reason.

**Scope**

A review list filterable by barber, client, rating and visibility, paginated server-side.

Hide and unhide with a mandatory reason, audit logged.

**The barber's rating before and after** shown before confirming — hiding a one-star review measurably moves a rating, and an admin should see by how much.

The linked booking, so a review can be checked against what actually happened.

Use the existing moderation write through a verified dashboard confirmation that rechecks the projected aggregate under the barber's rating lock. If the preview is stale, leave visibility and aggregate unchanged and require a fresh confirmation.

**Contract examples**

- `admin_list_reviews({p_barber_id, p_rating: 4.5, p_visible: true})` returns `{rows, nextCursor}` with exact filters, ordered newest first. Each row includes review, booking, barber and customer references, rating, text, time and visibility.
- `admin_preview_review_visibility({p_review_id})` returns `{review, reviewId, visible, before: {rating: 3, count: 2}, after: {rating: 5, count: 1}}` for hiding a one-star review when the only other review has five stars. The confirmation compares the impact fields, omitting the review content.
- `admin_confirm_review_visibility({p_review_id, p_visible: false, p_reason: "Duplicate content", p_expected: <preview>})` returns `{reviewId, visible, auditLogId}`. A changed preview returns `409 review_preview_stale` and a blank reason returns 422. A non-admin receives 401 or 403 without review data.

**Acceptance criteria**

- [ ] An admin can list and filter reviews by barber, client, rating and visibility.
- [ ] An admin can hide and unhide a review with a mandatory reason.
- [ ] **The barber's rating before and after is shown before confirming.**
- [ ] Hiding recomputes the barber's aggregate, excluding the hidden review.
- [ ] Each review links to its booking.
- [ ] Moderation actions are audit logged with the reason.
- [ ] A non-admin cannot reach the screen or its mutations — verified at the API.
- [ ] Loading, error and empty states exist.

**Tests** — aggregate recomputation after hide and unhide; the projected rating matching the result; mandatory reason enforced; role denial at the API.

**Out of scope** — barber responses; automated moderation.

---

#### P5-T13 — Admin barber status and reliability management

```yaml
id: P5-T13
title: "Admin barber status and reliability management"
issueType: Task
owner: Andrew
phase: 5
priority: High
jiraKey: TRIMR-101
dependsOn: [P0-D04, P1-T02, P3-T12, P5-T03]
affects: [P6-T02]
knowledgeBase: [ADR-013, RULE-ADMIN-01, RULE-RELY-01, RULE-RELY-02, RULE-RELY-05, RULE-RELY-06, RULE-ADMIN-BARBER-STATUS-ALIAS, ENUM-RELIABILITY-LEVEL, CFG-RELIABILITY-WINDOW-DAYS, RULE-RELY-07, RULE-ADMIN-RELIABILITY-BOOKING-VOLUME, RULE-ADMIN-RELIABILITY-NOTICE]
blockedByTbc: [TBC-ADMIN-RELIABILITY-BOOKING-VOLUME, TBC-ADMIN-RELIABILITY-NOTICE]
labels: [quicktrimr, phase-5, admin, backend, security]
```

**Context**

`RULE-RELY-05` — an admin can adjust a barber's reliability state with a recorded reason. `RULE-RELY-06` makes cancellation-reliability suspension admin-gated from the configured review threshold; this is where that suspension and human reinstatement happen.

**This decides whether someone earns money this week.** The reason is mandatory, the change is an append-only event in the same history the automatic ones are in (`RULE-RELY-01`), and it is fully reversible.

**Scope**

`admin-update-reliability-state`, also exposed under the inventory alias
`admin-update-barber-status` (`RULE-ADMIN-BARBER-STATUS-ALIAS`). Both names delegate to
one implementation with identical request/response schemas and all safeguards below;
neither grants a manual Stripe verification override or a separate account-status mutation.

Admin role verified server-side; a mandatory reason.

Set a level directly, or excuse/correct a specific event after investigating an error or documented emergency. **Both are recorded as new events, never as edits or deletions** — the history stays append-only. A correction must refer to its original event so automatic recomputation does not count it again. Explain the automatic end of non-suspended overrides and the effect of corrections on existing cooldowns (`RULE-RELY-07`).

Enforce `RULE-RELY-06` server-side: for suspension under this cancellation policy, require the configured current offence threshold plus explicit admin approval with a reason. The admin sees the full event history, booking volume, exceptions and automatic level before deciding. At four offences the review flag is not itself suspension. Human reinstatement is required even after the offences age out; recovery jobs must not overwrite the suspension. Reuse the engine's audited mutation path and shared eligibility projection, not a second calculation in the dashboard.

An override is visibly distinguished from an automatic level in `P5-T03`'s history, so a later reader knows a human intervened.

Commit and show the private notice defined by `RULE-ADMIN-RELIABILITY-NOTICE` when an admin changes the barber's effective standing or active cooldown. Push delivery belongs to `P6-T02`.

Audit log with the admin, the reason, and the before and after.

**Contract example** — `admin-update-reliability-state`

```jsonc
// request
{ "barberId": "3b90...", "toLevel": "good_standing",
  "reason": "Cancellation was due to a documented medical emergency." }

// 200
{ "barberId": "3b90...", "level": "good_standing", "previousLevel": "limited",
  "eventId": "re22...", "overriddenByAdmin": true, "auditLogId": "al99..." }

// 422 — missing reason
{ "error": "validation_failed", "fields": { "reason": "Required" } }

// 403
{ "error": "forbidden" }
```

- `admin_barber_reliability_context({p_barber_id, p_corrected_event_id})` returns `{windowDays, suspensionThreshold, acceptedAvailableNow, acceptedScheduled, correction}`. The correction is null when none is requested; otherwise it states whether the selected offence can be corrected and, if eligible, the engine's projected level and active cooldown end. The write rechecks the correction and suspension gates.
- `read_my_barber_reliability_notice()` returns the latest notice or null for the verified barber from their JWT. A notice contains the event reference, time, before/after effective level and active cooldown snapshots. The API does not accept a barber reference.

**Acceptance criteria**

- [ ] An admin can set a barber's reliability level and clear an event raised in error.
- [ ] **A reason is mandatory** and is stored with the change.
- [ ] **Changes are recorded as new append-only events**; no event is edited or deleted.
- [ ] An admin override is distinguishable from an automatic level in the history.
- [ ] The admin sees the full event history and the automatically computed level before overriding.
- [ ] The barber is notified of a change affecting their standing.
- [ ] The override is reversible by the same mechanism.
- [ ] Suspension under this policy is rejected below the configured review threshold; at/above it approval is still required. Tests cover fourth offence without approval, approved suspension surviving aging, reasoned human reinstatement and exception correction without history deletion.
- [ ] No reliability action itself cancels existing bookings or confiscates earnings; direct session/request/acceptance restrictions and search projections reflect the outcome.
- [ ] **A client or barber calling this receives 403** — verified at the API.
- [ ] An audit log records the admin, the reason, and the before and after.

**Tests** — an override recorded as a new event with the prior history intact; append-only enforcement attempted in SQL; mandatory reason; role denial at the API; the barber's discoverability in `P2-T04` changing to match the new level.

**Out of scope** — the reliability engine (`P3-T12`); the barber-facing display (`P3-T09`); account deletion.

---
## Phase 6 — Notifications, Analytics, QA & Release

**Goal:** both sides are told what happened, QuickTrimr can see what happened, the critical paths have tests, and the thing is releasable.

**Gate:** every notification in `RULE-NOTIF-01` fires, the money and access-control paths have automated coverage, and a staging environment runs the whole product end to end.

Andrew owns all 11 Phase 6 tickets under `RULE-DEV-PHASE6-OWNERSHIP`. [Phase 6 Jira epic (TRIMR-102)](https://tetrias-tech.atlassian.net/browse/TRIMR-102).

---

#### P6-T01 — Push notification foundation

```yaml
id: P6-T01
title: "Push notification foundation"
issueType: Task
owner: Andrew
phase: 6
priority: High
jiraKey: TRIMR-103
dependsOn: [P0-T13, P1-T01]
affects: [P6-T02]
knowledgeBase: [RULE-NOTIF-02, RULE-NOTIF-03, RULE-PUSH-PERMISSION-CONTEXT, RULE-PUSH-SHARED-DEVICE-SIGNOUT, RULE-OPS-EXPO-DEVELOPMENT-PUSH]
blockedByTbc: []
labels: [quicktrimr, phase-6, mobile, notifications]
```

**Context**

Token registration, and the part usually done badly is **cleanup**. Tokens expire, devices are wiped, and users log out. An accumulating pile of dead tokens means every send fails a few times and the failure signal becomes noise nobody reads.

**Scope**

Expo push token registration after login, stored against the user and device.

Offer the optional Enable notifications action during customer booking review and on the barber homepage after onboarding under `RULE-PUSH-PERMISSION-CONTEXT`. Only that action opens the system prompt. Explain which alerts the person may miss after denial and preserve booking and in-app updates.

Token refresh handled, replacing rather than accumulating.

Revoke the installation's registration before completing sign-out. Keep the session and offer retry if revocation fails, under `RULE-PUSH-SHARED-DEVICE-SIGNOUT`. A subsequent send skips the revoked registration even if the native token is still valid at Expo.

Dead tokens removed when a send reports them invalid (`RULE-NOTIF-03`).

**Contract examples** — authenticated device registration and revocation. The verified session identifies the account. The installation ID is app-generated, opaque and specific to the installation. The Expo token below is illustrative.

```jsonc
// Register the installation or replace its token
{
  "installationId": "a3333333-3333-4333-8333-333333333333",
  "expoPushToken": "ExpoPushToken[example-only]"
}

// Revoke this account's binding before sign-out
{ "installationId": "a3333333-3333-4333-8333-333333333333" }
```

Successful writes do not echo the token. Unauthenticated requests are denied. Invalid input returns a field error. Session or ownership changes cannot restore a stale registration. The server-only sender checks the current binding and removes only the registration that produced a `DeviceNotRegistered` result, so a late error cannot remove a refreshed registration.

**Acceptance criteria**

- [ ] A user can grant permission and their token is stored against user and device.
- [ ] Permission is requested in context, not on first launch.
- [ ] **Denying permission does not break the app**, and the user is told what they will miss.
- [ ] Token refresh replaces the old token rather than adding one.
- [ ] **Logout invalidates the token** so a shared device does not receive the previous user's notifications.
- [ ] A token reported invalid on send is removed.
- [ ] No duplicate tokens accumulate per user and device.

**Tests** — permission denial not breaking booking; token replacement on refresh; logout invalidation asserted by attempting a send; invalid-token cleanup.

Use the customer-owned Expo and isolated Firebase development projects under `RULE-OPS-EXPO-DEVELOPMENT-PUSH` to verify an actual test alert on the local Android development build.

**Out of scope** — notification triggers (`P6-T02`); SMS, out of scope per `KB §16`.

**Sync notes** — `P6-T02` uses the server-only active registration lookup and conditional invalidation by registration revision. A new send uses only current registrations. Keep generic lock-screen copy and fetch authenticated detail in-app for notifications already accepted by the provider.

---

#### P6-T02 — Booking notification service

```yaml
id: P6-T02
title: "Booking notification service"
issueType: Task
owner: Andrew
phase: 6
priority: High
jiraKey: TRIMR-104
dependsOn: [P0-D05, P0-D07, P2-T08, P2-T11, P2-T12, P3-T06, P3-T11, P4-T03, P4-T11, P4-T12, P4-T14, P5-T07, P5-T10, P5-T13, P6-T01]
affects: []
knowledgeBase: [ADR-011, RULE-AVAIL-07, RULE-COMPLETE-10, RULE-DISPUTE-08, RULE-NOTIF-01, RULE-NOTIF-02, RULE-NOTIF-03, RULE-NOTIF-04, RULE-COPY-01, RULE-EARN-04, RULE-EARN-07, RULE-PAY-15, RULE-ETA-06, RULE-NOTIF-05, RULE-ADMIN-RELIABILITY-NOTICE, RULE-PUSH-SHARED-DEVICE-SIGNOUT, RULE-BOOKING-NOTIF-ETA-SCOPE, RULE-BOOKING-NOTIF-ADMIN-CHANNEL, CFG-BOOKING-PUSH-WORKER-OPERATIONS, RULE-REVIEW-06]
blockedByTbc: [TBC-BOOKING-PUSH-ETA-SCOPE, TBC-BOOKING-PUSH-ADMIN-CHANNEL, TBC-BOOKING-PUSH-WORKER-OPERATIONS]
labels: [quicktrimr, phase-6, backend, notifications]
```

**Context**

Notifications carry QuickTrimr's state changes to people who are not looking at the app, and two of them are load-bearing: the barber's incoming request — which expires in five minutes and is worthless if it arrives late — and the client's final completion prompt, which `RULE-COMPLETE-04` requires **before** money moves automatically.

`RULE-NOTIF-03` — a failed push must never block or reverse the state change that triggered it. A booking that fails to confirm because a notification failed is a far worse outcome than a missed notification.

`RULE-NOTIF-02` — payloads carry no more personal data than needed. A push preview appears on a lock screen, visible to anyone holding the phone. A client's address must never be in one.

**Scope**

A shared notification helper used by every triggering ticket, covering every event in `RULE-NOTIF-01`.

Integrate `P3-T11`'s durable payout/balance-change events and action-required/uncertain-outcome alerts for barber/admin (`RULE-EARN-07`). Payment success means bank-payout confirmation, not transfer funding. Processing dates and arrival estimates are labelled distinctly; holds require corrective guidance, not an unconditional next-run promise. Do not add bank details to payloads, and keep the in-app/admin state available when push is denied or fails.

Reuse the durable capture outcome events from `P3-T02` for client and barber push delivery under `RULE-PAY-15`. Reuse the owning client’s durable on-the-way event from `P4-T03` under `RULE-ETA-06`.
Consume `private.booking_barber_completed_events` from `P4-T07` for the owning client's
barber-completion notification. Use the booking ID as its event identity.
Consume `private.booking_completion_outcome_events` from `P4-T09` for the assigned barber's
completion and dispute notifications. Use the status-history ID as its event identity.
Consume `private.booking_final_prompt_events` from `P4-T11` for the owning client’s final prompt. Use the booking ID as its event identity. The response window begins at durable in-app publication under `RULE-COMPLETE-10`.

Consume `private.dispute_admin_notice_events` from `P4-T12` for the admin dispute-opened notice. Use the dispute ID as the event identity. Show durable dispute and payout alerts in the verified admin dashboard under `RULE-BOOKING-NOTIF-ADMIN-CHANNEL`. The on-the-way notification is a status update, with fresh ETA displayed in the booking under `RULE-BOOKING-NOTIF-ETA-SCOPE`.

Consume `private.barber_reliability_notices` from `P5-T13` for admin reliability changes affecting the barber under `RULE-ADMIN-RELIABILITY-NOTICE`. Use the reliability event ID for deduplication and preserve the private in-app notice independently of push.

Use the server-only registration lookup and conditional invalidation from `P6-T01`. Use the app's `booking-updates` Android channel. Keep lock-screen copy generic and fetch details in-app for the verified recipient under `RULE-PUSH-SHARED-DEVICE-SIGNOUT`.

**Sends are asynchronous relative to the state change, not lossy fire-and-forget.** Persist a
durable notification intent with the triggering change, commit, then dispatch. Supabase
`pg_cron` bounded indexed due-notification sweeps (`ADR-011`) drive retries/recovery; missing
dispatch work is rediscovered from durable intents. A send failure is logged, never rolled back.
This slice owns its versioned schedule, server-only handler permissions, operational settings,
interrupted-claim recovery and independent heartbeat/oldest-unsent alerts under
`CFG-BOOKING-PUSH-WORKER-OPERATIONS`. Reuse durable event
identities from each triggering slice; do not invent a new identity on every retry.

Notification records stored, so "the barber says they never got it" has an answer.

Deduplication where a trigger can fire twice, since `ADR-011`'s idempotent jobs may attempt a send more than once.

Copy compliant with `RULE-COPY-01` — nothing implying a charge that is only a hold, or money in a bank that is a QuickTrimr balance.

**Contract examples** — `POST /functions/v1/process-booking-notifications` is a server-only
invocation. The verified service role is required. Send `{}` to run one configured pass.
The worker derives all recipients, data, due work and batch limits on the server.

| Status | Example body | Meaning |
|---|---|---|
| 200 | `{"claimed":0,"submitted":0,"failed":0}` | No due work. `submitted` counts new submissions acknowledged by Expo, never device receipt. |
| 401 | `{"error":"unauthorized"}` | No authorization. |
| 403 | `{"error":"forbidden"}` | A signed-in mobile/admin account or other caller without the service role. |
| 500 | `{"error":"internal_error"}` | Worker failure. No recipient information or provider response in the error. |

The verified admin dashboard calls `POST /rest/v1/rpc/get_latest_payout_attention_notice`
with `{}`. It receives `{"occurredAt":"2026-12-12T00:15:00Z"}` or `{"occurredAt":null}`.
Non-admin sessions get 403. The timestamp links to the existing payout attention queue.

**Acceptance criteria**

- [ ] Every event in `RULE-NOTIF-01` has a notification.
- [ ] Payout holds/uncertainty notify the appropriate barber/admin, deduplicate under retries and link to persistent status/corrective guidance; transfer success is never announced as bank payment.
- [ ] **No payload contains an address, a phone number, or an amount the recipient is not party to** (`RULE-NOTIF-02`) — asserted per notification type.
- [ ] **A send failure does not block or reverse the state change**, and is logged.
- [ ] Notification records are stored with their outcome.
- [ ] A trigger firing twice produces one notification.
- [ ] Copy complies with `RULE-COPY-01`.
- [ ] No SMS is sent (`RULE-NOTIF-04`).
- [ ] The helper is reused by every triggering ticket rather than reimplemented.

**Tests** — payload content asserted per type for absence of personal data; a forced send failure leaving the state change committed; duplicate trigger producing one logical notification; every `RULE-NOTIF-01` event covered; crash after state commit before dispatch, missing dispatch work and interrupted claims; repeated concurrent dispatch; stopped-cron heartbeat/oldest-unsent alerts and worker API denial; no business-state rollback on push failure.

The Discover bell opens the client booking updates defined in `RULE-NOTIF-05`. Its read model uses committed booking and request state independently of this ticket's push delivery.

**Out of scope** — token registration (`P6-T01`); notification preferences; browser push; ETA-change push; SMS and email.

**Sync notes** — include client notifications for requests that `P2-T12` closes under `RULE-AVAIL-07`. The incoming-request push refreshes the addressed barber's `P2-T11` inbox from the first page when that screen is open. `P4-T05` and `P4-T06` keep their fresh ETA contract. `P4-T12` and `P3-T11` retain their durable admin notice sources. The review prompt reuses the `P4-T14` eligibility contract and dispute resolution reuses the committed `P5-T07` outcome.

---

#### P6-T03 — Sentry error monitoring

```yaml
id: P6-T03
title: "Sentry error monitoring"
issueType: Task
owner: Andrew
phase: 6
priority: High
jiraKey: TRIMR-105
dependsOn: [P0-T03, P0-T13, P0-T16]
affects: []
knowledgeBase: [RULE-NOTIF-02, RULE-PAY-10, RULE-SENTRY-JS-ERROR-PRIVACY]
blockedByTbc: [TBC-SENTRY-MOBILE-CAPTURE-SCOPE]
labels: [quicktrimr, phase-6, mobile, admin, security]
```

**Context**

Error monitoring on a product holding addresses and payment references. **The default configuration sends more than QuickTrimr should**: request bodies, breadcrumbs and local scope routinely contain exactly the data `RULE-PAY-10` and `RULE-NOTIF-02` prohibit leaving the system.

Scrubbing has to be configured deliberately, before the first real error.

**Scope**

Sentry for mobile and admin JavaScript errors, including admin server rendering errors, with separate environment destinations under `RULE-SENTRY-JS-ERROR-PRIVACY`.

**Scrubbing configured explicitly:** no card data, no Stripe secret, no full address, no phone number, no auth token. Request bodies filtered rather than sent wholesale.

Users identified by opaque id only — never name, email or phone.

Error boundaries in both apps producing a usable screen rather than a white one, with a recovery action.

Source maps uploaded for readable stack traces.

Release tagging so an error is traceable to a build.

**Contract examples** — the scrubbed JavaScript event sent to the
app's Sentry project. Use the environment and release supplied by the build.
Omit `user` when there is no verified opaque account identifier. Preserve the
safe stack and debug identifiers needed to match uploaded source maps.

```json
{
  "environment": "development",
  "release": "quicktrimr-mobile@0123456789abcdef0123456789abcdef01234567",
  "user": { "id": "e931b43f-41a3-4c82-9c3f-15371fa83b3e" },
  "exception": {
    "values": [
      {
        "type": "Error",
        "stacktrace": {
          "frames": [{ "filename": "app:///index.android.bundle", "lineno": 1, "colno": 120 }]
        }
      }
    ]
  }
}
```

An exception captured with a street address, a Stripe reference or a bearer
token in its message, request data or context produces the same safe shape.
Verify the outgoing payload and the received event in a development project
with synthetic data.

**Acceptance criteria**

- [ ] Sentry is configured for mobile and admin with environment separation.
- [ ] **Scrubbing is verified by triggering an error carrying an address, a card reference and an auth token, then confirming none reached Sentry.**
- [ ] Users are identified by opaque id only.
- [ ] Error boundaries render a usable screen with a recovery action.
- [ ] Source maps produce readable traces.
- [ ] Releases are tagged and traceable to a build.
- [ ] The Sentry DSN is handled per `P0-T03`'s public/private split.

**Tests** — a deliberate error carrying sensitive fields, with the Sentry payload inspected to confirm scrubbing; error boundary rendering; release tagging present.

**Out of scope** — native crash uploads, replay, tracing and logs under `RULE-SENTRY-JS-ERROR-PRIVACY`; backend log aggregation (`P6-T05`); alerting policy; staging and production provisioning (`P6-T09`, `P6-T11`); EAS pipeline integration (`P6-T10`).

---

#### P6-T04 — PostHog product analytics

```yaml
id: P6-T04
title: "PostHog product analytics"
issueType: Task
owner: Andrew
phase: 6
priority: Medium
jiraKey: TRIMR-106
dependsOn: [P0-T03, P0-T13, P0-T16]
affects: []
knowledgeBase: [RULE-NOTIF-02, RULE-COPY-01, RULE-ONBOARD-PRIVACY, RULE-ANALYTICS-DEVELOPMENT, RULE-ANALYTICS-CUSTOMER-FUNNEL]
blockedByTbc: [TBC-ANALYTICS-COLLECTION-SCOPE, TBC-ANALYTICS-FUNNEL-DIMENSIONS]
labels: [quicktrimr, phase-6, mobile, admin]
```

**Context**

The funnel questions worth answering are marketplace ones: how many searches produce a request, how many requests are accepted, how many bookings complete without a dispute. Answering them needs event names decided once, because analytics renamed later loses its own history.

The privacy line is the same as `P6-T03`: an event property must not carry an address, a name, or an exact location.

**Scope**

PostHog for the mobile and admin flows, with server-side capture in the isolated development environment. Only explicitly allowlisted synthetic accounts participate. Admin-originated booking outcomes use the same committed transition sources as mobile and scheduled outcomes.

Events for the funnel: signup, onboarding completed, search performed, barber viewed, request submitted, request accepted, declined, expired, payment captured, on the way, completed, disputed, review submitted.

Properties limited to booking type, service category and outcome under `RULE-ANALYTICS-CUSTOMER-FUNNEL`.

Users identified by opaque id.

All calls behind one analytics module, so a property is added in one place and the privacy rule is enforced once.

A documented event dictionary — names, properties, and when each fires.

**Contract example** — a committed, successful capture for an allowlisted synthetic customer emits
`payment_captured` with the customer's opaque UUID as `distinct_id`, and dimensions
`{"booking_type":"scheduled","service_category":"97895b21-460f-41e8-8aa1-3133e8bc3374","outcome":"captured"}`.
Disable person-profile processing and IP geolocation using PostHog capture controls. The provider's
response is delivery evidence only. Rejection or unavailability never changes the committed payment.
A capture failure emits no `payment_captured` event.

**Acceptance criteria**

- [ ] PostHog is configured for both apps with environment separation.
- [ ] Every funnel event listed is implemented with consistent naming.
- [ ] **No event property contains an address, name, exact location, or an amount tied to an individual** — asserted per event.
- [ ] Users are identified by opaque id only.
- [ ] All calls go through one analytics module.
- [ ] An event dictionary is documented.
- [ ] The PostHog key is handled per `P0-T03`'s split.

**Tests** — event payloads asserted per event for absence of identifying properties; the funnel firing end to end through a full booking; naming consistency against the dictionary.

**Out of scope** — real-account collection and its launch privacy approval, dashboards and funnel analysis, feature flags, A/B testing.

---

#### P6-T05 — Edge Function structured logging

```yaml
id: P6-T05
title: "Edge Function structured logging"
issueType: Task
owner: Andrew
phase: 6
priority: High
jiraKey: TRIMR-107
dependsOn: [P0-T09]
affects: [P6-T07]
knowledgeBase: [ADR-002, ADR-013, RULE-PAY-10, RULE-NOTIF-02, RULE-EDGE-LOG-CORRELATION]
blockedByTbc: [TBC-EDGE-LOG-CORRELATION-SCOPE]
labels: [quicktrimr, phase-6, backend, security]
```

**Context**

When a payment goes wrong, the question is what happened in which order. Unstructured logs across a dozen functions cannot answer that; a correlation id running through the whole chain can.

The constraint is the same one everywhere: **never a card number, a secret, a full Stripe payload, or an address** (`RULE-PAY-10`, `RULE-NOTIF-02`). Logs are the easiest place to leak all four, because logging the whole object is the convenient thing to do while debugging.

**Scope**

A shared logging helper in `supabase/functions/_shared/logging`, used by every function (`ADR-002`).

Structured output with: correlation id, function name, user id, role, outcome, and duration.

A correlation ID generated at entry and propagated on synchronous calls, including Stripe. Only an authenticated internal hop can continue an incoming QuickTrimr trace. An independent webhook or background job gets a new trace and is linked through verified opaque references or its Stripe API request ID.

**A redaction layer that strips known-sensitive keys** before output — card fields, Stripe secrets, tokens, addresses, phone numbers — so a developer logging an object cannot leak one by accident.

Payment and booking state changes logged with before and after, distinct from `audit_logs` which remains the durable record (`ADR-013`).

**Contract example** — a successful accept followed by synchronous capture shares one server-generated `correlationId` in both function summaries and the outbound trace header. The capture summary includes the committed payment transition `capture_pending → captured`, booking transition `accepted_pending_payment → paid_confirmed`, the verified opaque references, and the Stripe API request receipt where available. A signed webhook starts a separate trace and links back using its verified provider request ID when Stripe supplies one. Provider objects and client headers are never logged.

**Acceptance criteria**

- [ ] A shared logging helper exists and is used by every Edge Function.
- [ ] Logs are structured with correlation id, function, user, role, outcome and duration.
- [ ] **A correlation id follows one request through every function and external call.**
- [ ] **A redaction layer strips sensitive keys** — proven by logging an object containing a card field, a token and an address, and confirming none appear in the output.
- [ ] Payment and booking state changes are logged with before and after.
- [ ] Logs are distinct from `audit_logs` and do not replace them.
- [ ] Log volume is bounded; no per-row logging in a loop.

**Tests** — a redaction test logging a deliberately sensitive object and asserting the output; correlation id propagation across a multi-function flow; structured field presence.

**Out of scope** — an external log provider; alerting.

---

#### P6-T06 — Manual QA test plan

```yaml
id: P6-T06
title: "Manual QA test plan"
issueType: Task
owner: Andrew
phase: 6
priority: Highest
jiraKey: TRIMR-108
dependsOn: [P3-T07, P4-T11, P5-T07]
affects: [P6-T11]
knowledgeBase: [RULE-ADMIN-01, RULE-COMPLETE-04, RULE-CANCEL-07, RULE-EARN-04, RULE-PAY-13]
blockedByTbc: []
labels: [quicktrimr, phase-6, qa]
```

**Context**

Some things cannot be automated at reasonable cost: a real Stripe Connect onboarding, a real push arriving on a locked phone, a barber physically travelling while an ETA refreshes. The plan covers those, and the paths where an automated pass would not prove the experience is right.

**Scope**

`docs/qa/test-plan.md` with cases covering: client onboarding; barber onboarding including real Connect; Available Now end to end; Scheduled end to end; request expiry; accept and decline; payment authorisation and capture including a **deliberate capture failure** simulated at the provider boundary (`RULE-PAY-13` — no Stripe test card authorises then fails at capture); all four cancellation cases with the refund arithmetic checked against Stripe; all three completion cases including both auto-completion paths; disputes and admin resolution; payout batching; ETA including permission denial; reviews; and every admin action.

**Access control cases run as the wrong role**, at the API, for every admin action and every cross-user read.

Each case: preconditions, steps, expected result, and how to verify — including which Stripe dashboard figure to check for money cases.

Cancellation cases must include the `RULE-CANCEL-07` split for both booking types, client-refund-up rounding, the exact Scheduled-window boundary, negative platform processing cost, and the inconvenience earning reaching normal payout eligibility only after refund success with no dispute. Assert the booking stays cancelled and the original service entitlement is not also paid.

A regression subset for each release.

**Acceptance criteria**

- [ ] The plan covers every flow listed in Scope.
- [ ] Each case has preconditions, steps, expected result and a verification method.
- [ ] **Money cases specify the Stripe figure to reconcile against**, not just "check the refund".
- [ ] **Access control cases are run as the wrong role at the API**, not by checking a hidden button.
- [ ] Both auto-completion paths are covered, including the final prompt preceding completion.
- [ ] A regression subset is defined for release.
- [ ] The plan states what is deliberately not automated and why.

**Out of scope** — automated tests (`P6-T07`, `P6-T08`); Detox, out of scope per `KB §16`.

---

#### P6-T07 — Backend tests for critical business rules

```yaml
id: P6-T07
title: "Backend tests for critical business rules"
issueType: Task
owner: Andrew
phase: 6
priority: High
jiraKey: TRIMR-109
dependsOn: [P2-T12, P3-T02, P3-T07, P3-T11, P4-T11, P5-T07, P6-T05]
affects: []
knowledgeBase: [RULE-PAY-04, RULE-PAY-05, RULE-PAY-13, RULE-REQUEST-05, RULE-AVAIL-05, RULE-CANCEL-07, RULE-COMPLETE-04, RULE-EARN-03, RULE-EARN-06, RULE-ADMIN-01]
blockedByTbc: []
labels: [quicktrimr, phase-6, backend, qa, security]
```

**Context**

A consolidating ticket. Individual tickets carry their own tests; this one covers the **cross-cutting** properties no single ticket owns — the invariants that hold across the whole system rather than inside one function.

`KB §15` lists what must have coverage. This ticket proves that list is actually covered, end to end, rather than covered in fragments that each pass in isolation.

**Scope**

A cross-cutting suite covering the invariants:

| Invariant | Why it is here |
|---|---|
| No client is ever charged twice for one booking | Spans authorise, capture, refund and dispute resolution |
| No barber is ever paid twice for one booking | Spans earning creation, batching and payout |
| Every terminal request releases or captures its hold | Spans accept, decline, expire and cancel |
| Refund plus barber plus platform plus Stripe fee equals captured, in every path | Spans cancellation and dispute resolution |
| Cancellation releases only the inconvenience amount after refund success, without completion or duplicate service payment | Spans cancellation, earnings and payout; pending/failed refund and open-dispute cases must block release |
| An open dispute always blocks release | Spans completion, auto-completion and payout |
| No table is readable across users | Spans every table |
| Every admin action is denied to client and barber at the API | Spans every admin function |

**Concurrency tests use real parallelism, repeated.** Acceptance, capture, batch processing and the auto-completion race each run many times, because a race that passes once has not been tested.

Time-dependent rules tested with a controlled clock at exact boundaries.

Wired into CI (`P0-T04`).

**Acceptance criteria**

- [ ] Every invariant listed has an automated test.
- [ ] Every rule in `KB §15` has coverage, and the mapping is documented.
- [ ] **Concurrency tests use real parallelism and repeated runs** — acceptance, capture, payout processing and the auto-completion race.
- [ ] Time-dependent rules are tested at exact boundaries with a controlled clock.
- [ ] **Access control tests call the API directly as the wrong role**, for every admin function and every cross-user read.
- [ ] Money tests assert exact integer-cent values, not approximations.
- [ ] The suite runs in CI and fails the build on a regression.
- [ ] **No test is flaky** — the suite passes repeatedly under a repeat run.

**Tests** — this ticket is the tests. Its own acceptance is the suite existing, passing repeatedly, and mapping to `KB §15`.

**Out of scope** — UI tests (`P6-T08`); manual QA (`P6-T06`).

---

#### P6-T08 — Admin Playwright smoke tests

```yaml
id: P6-T08
title: "Admin Playwright smoke tests"
issueType: Task
owner: Andrew
phase: 6
priority: Medium
jiraKey: TRIMR-110
dependsOn: [P0-T04, P5-T04, P5-T06, P5-T08]
affects: []
knowledgeBase: [RULE-ADMIN-01, RULE-ADMIN-02, RULE-DISPUTE-04]
blockedByTbc: []
labels: [quicktrimr, phase-6, admin, qa, security]
```

**Context**

Smoke coverage for the surface that moves money. The highest-value case is not a happy path: it is that **a non-admin cannot reach an admin route**, asserted in a real browser session.

**Scope**

Playwright against admin, using seed data.

Cases: admin login; overview loads; bookings, barbers, disputes and payments lists load; a booking detail opens; a dispute detail opens.

**Access control in a real browser:** an unauthenticated visitor is redirected; a client account is refused; a barber account is refused; and in each case **the response body contains no operational data**.

One mutation smoke test — resolving a seeded dispute — asserting the mandatory reason is enforced and the confirmation is required.

Runs in CI against a seeded database.

**Acceptance criteria**

- [ ] Admin login is tested.
- [ ] Overview, bookings, barbers, disputes and payments lists load.
- [ ] Booking and dispute details open.
- [ ] **Unauthenticated, client and barber accounts are each refused an admin route**, and the response contains no operational data.
- [ ] One mutation is smoke tested, asserting the mandatory reason and confirmation.
- [ ] Tests run in CI against seed data.
- [ ] Tests are not flaky.

**Tests** — Run `pnpm test:admin-smoke` against a fresh local seed. Use real Chromium sessions,
assert the raw denied HTML and RSC responses, and verify the single persisted dispute settlement.
Repeat the run with retries disabled.

**Out of scope** — a full browser matrix; mobile E2E, out of scope per `KB §16`; exhaustive UI coverage.

---

#### P6-T09 — Staging environment

```yaml
id: P6-T09
title: "Staging environment"
issueType: Task
owner: Andrew
phase: 6
priority: Highest
jiraKey: TRIMR-111
dependsOn: [P0-T03, P0-T09, P0-T18, P0-T20]
affects: [P6-T10, P6-T11]
knowledgeBase: [ADR-001, RULE-OPS-GOOGLE-DEV-DEFERRAL, RULE-OPS-STAGING, RULE-OPS-STAGING-ISOLATION, CFG-STAGING-GOOGLE, CFG-STAGING-MOBILE-IDENTITY, CFG-STAGING-RESOURCES, RULE-PAY-07, RULE-PAY-10, RULE-ETA-02, RULE-ANALYTICS-STAGING, RULE-SENTRY-JS-ERROR-PRIVACY]
blockedByTbc: []
labels: [quicktrimr, phase-6, security]
```

**Context**

Somewhere to run the whole product before it is real. The rule that matters: **no production data in staging**, and no staging credential able to reach production. A staging environment pointed at a production Stripe key is a live charge nobody meant to make.

**Scope**

A dedicated customer-owned Supabase staging project under `RULE-OPS-STAGING`, with reviewed main migrations and synthetic seed data. The existing worker test project stays separate.

Admin deployed to a dedicated Render Free web service in the customer-owned workspace. Use the approved staging Supabase project and reviewed code from main. Mobile builds use `CFG-STAGING-MOBILE-IDENTITY`. `P6-T10` handles the release pipeline and TestFlight.

Stripe test mode with a **staging-specific webhook endpoint and its own signing secret** (`RULE-PAY-07`). Google keys, APIs, quotas and billing alerts follow `CFG-STAGING-GOOGLE`.

Sentry and PostHog on dedicated staging projects. Apply `RULE-SENTRY-JS-ERROR-PRIVACY` and verify synthetic-account event delivery under `RULE-ANALYTICS-STAGING`.

Every variable documented per `P0-T03`, with values held in the secret store — never in the repo.

**A stated separation guarantee:** follow `RULE-OPS-STAGING-ISOLATION`. For a production destination that does not exist, use a separate non-production control and require direct production verification in `P6-T11` before release.

**Acceptance criteria**

- [ ] A staging Supabase project exists with migrations and seed data applied.
- [ ] Admin is deployed to staging and mobile can be built against it.
- [ ] Stripe test mode is configured with a staging webhook endpoint and its own signing secret.
- [ ] Google keys are staging-scoped with their own quotas and budget alerts.
- [ ] Sentry and PostHog use a staging environment.
- [ ] **No production data is present in staging.**
- [ ] **Staging credentials are isolated**, with direct read-only production evidence where a destination exists and independent denial evidence where production is still pending.
- [ ] Every variable is documented and held in the secret store, not the repo.
- [ ] The full booking flow runs end to end on staging.

**Tests** — execute a full staged booking, verify role and credential rejection across environments under `RULE-OPS-STAGING-ISOLATION`, inspect synthetic data provenance, verify signed Stripe delivery and restricted Google use, and inspect staged Sentry and PostHog payloads.

**Out of scope** — production launch (`P6-T11`); app store submission.

---

#### P6-T10 — Expo EAS build pipeline

```yaml
id: P6-T10
title: "Expo EAS build pipeline"
issueType: Task
owner: Andrew
phase: 6
priority: High
jiraKey: TRIMR-112
dependsOn: [P0-T13, P6-T09]
affects: [P6-T11]
knowledgeBase: [ADR-007, RULE-PAY-10, RULE-ETA-02, RULE-ONBOARD-PRIVACY, CFG-STAGING-MOBILE-IDENTITY]
blockedByTbc: []
labels: [quicktrimr, phase-6, mobile, security]
```

**Context**

Getting the app onto real devices. The risk specific to a mobile build is that **anything bundled is extractable** — `P0-T03` made the public/private split structural, and this is where it is verified against an actual build artefact rather than against source.

**Scope**

EAS configuration with development, staging and production profiles, each pointing at the right environment from `P6-T09`.

Development builds installable on a real device for both engineers.

Environment variables injected per profile, with **only public-tier variables** reaching the bundle.

**A build-artefact check** confirming no server-only variable is present in a built bundle. Source-level checking is not enough; the bundler can inline more than expected.

Build and distribution documented, including how a new device is registered.

For the client preview, deliver a signed iOS staging build through external TestFlight using the app record matching `CFG-STAGING-MOBILE-IDENTITY`. Use the hosted staging environment from `P6-T09` with synthetic demo accounts and test-only payments. Prepare the beta description, support contact, sign-in instructions and Apple beta review submission. Verify the reviewer can reach both journeys with the provided demo accounts. Confirm the Terms & Conditions, public privacy policy and collection notice with the owner and counsel before distributing a signup-enabled build (`RULE-ONBOARD-PRIVACY`).

**Acceptance criteria**

- [ ] EAS profiles exist for development, staging and production, each targeting the right environment.
- [ ] A development build installs and runs on a real device.
- [ ] A staging build points at staging and runs the full flow.
- [ ] Client testers can install the reviewed staging build from an external TestFlight group and sign into both demo roles. Registration is enabled only with the approved terms, privacy policy and collection notice.
- [ ] **A built bundle contains no server-only variable** — verified by inspecting the artefact, not the source.
- [ ] Only public-tier variables are injected per `P0-T03`.
- [ ] The build and distribution process is documented, including device registration.

**Tests** — a bundle inspection asserting absence of the service-role key, Stripe secret and Google server key; a staging build completing a booking end to end.

**Out of scope** — store submission (`P6-T11`); over-the-air update policy.

---

#### P6-T11 — Production release checklist

```yaml
id: P6-T11
title: "Production release checklist"
issueType: Task
owner: Andrew
phase: 6
priority: High
jiraKey: TRIMR-113
dependsOn: [P0-T18, P0-T20, P6-T06, P6-T07, P6-T09, P6-T10]
affects: []
knowledgeBase: [ADR-001, ADR-013, RULE-OPS-GOOGLE-DEV-DEFERRAL, RULE-OPS-STAGING-ISOLATION, RULE-PAY-07, RULE-PAY-10, RULE-ETA-02, RULE-ADMIN-01, RULE-COPY-01]
blockedByTbc: []
labels: [quicktrimr, phase-6, qa, security]
```

**Context**

The last gate before real money and real addresses. Switching Stripe to live mode is the point at which every mistake in this backlog becomes a real client's real card, so the checklist is a set of verifications, not a set of intentions.

**Scope**

`docs/qa/release-checklist.md` covering:

- **Access control** — RLS enabled and denial-tested on every table; every admin function denied to client and barber at the API.
- **Stripe live mode** — live keys server-only, a live webhook endpoint with its own verified signing secret, Connect configured live, and the authorisation hold period re-confirmed against the live account.
- **Google** — client key restricted by bundle id, server key restricted by API and absent from the bundle, quotas and budget alerts set.
- **Secrets** — no secret in the repo or in any build artefact; a rotation procedure documented.
- **Data** — no test data in production; seed scripts cannot run against production. Require direct read-only production isolation evidence for every destination under `RULE-OPS-STAGING-ISOLATION`, including those unavailable in `P6-T09`.
- **Monitoring** — Sentry and PostHog on production environments with scrubbing verified against a real error.
- **Copy** — `RULE-COPY-01` reviewed across app, notifications and the Wix site: nothing implies live tracking, a hold described as a charge, or a QuickTrimr balance as a bank deposit.
- **Operational readiness** — who is on call, how a stuck `accepted_pending_payment` booking is found and cleared, how a failed payout is retried, and the target response time for a dispute.
- **Rollback** — how to revert a release; what cannot be rolled back, namely a captured payment and a completed transfer.
- **Known limitations** — the `KB §16` out-of-scope list, stated so nobody is surprised at launch.

**Acceptance criteria**

- [ ] The checklist covers every area in Scope.
- [ ] Each item states **how it is verified**, not just that it should be true.
- [ ] Stripe live-mode items include re-confirming the authorisation hold period against the live account.
- [ ] The Google server key is verified absent from the production bundle.
- [ ] The release gate requires direct production isolation evidence, including any destinations previously verified only against a non-production control.
- [ ] Scrubbing is verified against a real production error, not assumed from configuration.
- [ ] `RULE-COPY-01` review covers app, notifications and the Wix site.
- [ ] **Operational runbooks exist for a stuck booking, a failed payout and an open dispute.**
- [ ] The rollback plan states what cannot be rolled back.
- [ ] Known limitations are listed from `KB §16`.

**Out of scope** — the launch itself; marketing; app store review.

---

## Phase 7 — Wix Marketing Website

---

#### P7-T01 — Wix sitemap and content structure

```yaml
id: P7-T01
title: "Wix sitemap and content structure"
issueType: Task
owner: Andrew
phase: 7
priority: Medium
jiraKey: null
dependsOn: [P6-T11]
affects: [P7-T02]
knowledgeBase: [RULE-COPY-01, RULE-EARN-04, RULE-ONBOARD-04]
blockedByTbc: []
labels: [quicktrimr, phase-7, wix]
```

**Context**

Last for a reason. A marketing site describing a product that does not exist yet describes the wrong product, and rewriting copy is cheaper than rewriting the app to match it.

**Every claim must be one the product implements** (`RULE-COPY-01`). Marketing is the most likely place for "track your barber in real time" to be written by someone who did not read `ADR-004`, and the most public place for it to appear.

**Scope**

Pages: Home, How It Works, For Clients, For Barbers, FAQ, Contact.

Content per page, with **every claim mapped to the rule or ticket that implements it.** A claim with no mapping is removed, not softened.

Particular care on:

- **No implication of live tracking** (`ADR-004`, `RULE-ETA-05`). "See when your barber is on the way" is true; "track your barber live" is not.
- **Barber earnings described honestly** (`RULE-EARN-04`) — a payout schedule, not "instant payouts".
- **Verification described accurately** (`RULE-ONBOARD-04`) — Stripe Connect onboarding, not background checks QuickTrimr does not run.
- **Pricing described as barber-set** (`RULE-SERVICE-02`), not platform-set.

Basic SEO structure, and a mobile-first layout.

**Acceptance criteria**

- [ ] Sitemap covers Home, How It Works, For Clients, For Barbers, FAQ and Contact.
- [ ] Content is drafted per page.
- [ ] **Every claim is mapped to the rule or ticket that implements it**; unmapped claims are removed.
- [ ] **No copy implies live tracking** (`ADR-004`).
- [ ] Barber earnings and payout timing are described accurately (`RULE-EARN-04`).
- [ ] Verification is described as Stripe Connect onboarding, not as checks QuickTrimr does not perform.
- [ ] Pricing is described as barber-set.
- [ ] SEO structure and a mobile-first layout are documented.

**Out of scope** — building the site (`P7-T02`); any app functionality; a blog or CMS.

---

#### P7-T02 — Build the Wix marketing site

```yaml
id: P7-T02
title: "Build the Wix marketing site"
issueType: Story
owner: Andrew
phase: 7
priority: Medium
jiraKey: null
dependsOn: [P7-T01]
affects: []
knowledgeBase: [RULE-COPY-01, RULE-ADMIN-01]
blockedByTbc: []
labels: [quicktrimr, phase-7, wix, security]
```

**Context**

`KB §3.3` — the constraint is absolute: **Wix must not power authentication, bookings, payments, admin, booking lifecycle, or any marketplace logic.**

The specific risk is a Wix form. A "sign up as a barber" form on Wix collecting a name, phone number and email is a marketplace surface holding personal data outside every control in this backlog — no RLS, no audit log, no access model.

**Scope**

Build the pages from `P7-T01`, responsive.

**Every product action deep-links to the real app.** Sign up, log in, download — all links, never forms.

A contact method that does not collect personal data beyond an enquiry, and does not collect a credential, a payment detail, or booking data.

Basic SEO fields, an app store or waitlist link, and analytics respecting the `P6-T04` privacy line — no PII.

**Acceptance criteria**

- [ ] The pages are built and responsive on mobile and desktop.
- [ ] **No authentication, booking, payment, admin or marketplace logic runs on Wix.**
- [ ] **No Wix form collects a credential, a payment detail, or booking data.**
- [ ] Every product action deep-links to the real app.
- [ ] The contact method works and collects no more than an enquiry.
- [ ] **All copy complies with `RULE-COPY-01`** — the live-tracking and earnings claims checked most of all.
- [ ] Every claim is implemented by the product.
- [ ] Analytics collect no PII.
- [ ] No secret or platform credential is embedded anywhere in the site.

**Out of scope** — SEO beyond basics; a blog or CMS; A/B testing; anything that would move marketplace logic onto Wix.

---

<!-- TICKETS-END -->

## 8. Traceability: Knowledge Base → Tickets

**Generated by `scripts/jira/generate-indexes.mjs`. Do not hand-maintain.**

Use it when you change a rule in the knowledge base: look up the ID you changed, and every
ticket listed is either still correct or needs a follow-up. Record which, in the PR (`KB §1.3`).

| Knowledge base ID | Implemented by |
|---|---|
| `ADR-001` | `P0-T03`, `P0-T08`, `P0-T09`, `P0-T10`, `P0-T11`, `P0-T12`, `P1-T01`, `P6-T09`, `P6-T11` |
| `ADR-002` | `P0-T08`, `P0-T09`, `P1-T03`, `P1-T07`, `P6-T05` |
| `ADR-003` | `P0-T13`, `P0-T15`, `P2-T05` |
| `ADR-004` | `P0-D06`, `P2-T07`, `P4-T03`, `P4-T04`, `P4-T05`, `P4-T06` |
| `ADR-005` | `P0-T10`, `P1-T04` |
| `ADR-006` | `P0-D08`, `P0-T18`, `P2-T08`, `P2-T09`, `P3-T01`, `P3-T02`, `P3-T06` |
| `ADR-007` | `P0-T01`, `P0-T02`, `P0-T04`, `P0-T06`, `P0-T07`, `P0-T08`, `P0-T13`, `P0-T14`, `P0-T16`, `P0-T17`, `P6-T10` |
| `ADR-008` | `P0-D06`, `P0-T03`, `P0-T09`, `P0-T10`, `P0-T12`, `P0-T20`, `P1-T05`, `P1-T06`, `P2-T01`, `P2-T04`, `P2-T07`, `P2-T08`, `P2-T10`, `P4-T05` |
| `ADR-009` | `P0-D02`, `P0-D03`, `P0-T10`, `P0-T12`, `P0-T17`, `P1-T11`, `P2-T08`, `P2-T12`, `P3-T01`, `P3-T02`, `P3-T04`, `P3-T07`, `P3-T10`, `P5-T07`, `P5-T08`, `P5-T09`, `P5-T10` |
| `ADR-010` | `P0-T06`, `P0-T10`, `P0-T12`, `P2-T12`, `P3-T02`, `P3-T06`, `P4-T01`, `P4-T02`, `P4-T03`, `P4-T04`, `P4-T07`, `P4-T09`, `P4-T12`, `P5-T04`, `P5-T05`, `P5-T07` |
| `ADR-011` | `P0-D07`, `P0-T08`, `P2-T03`, `P2-T15`, `P3-T02`, `P3-T03`, `P3-T11`, `P3-T12`, `P4-T05`, `P4-T07`, `P4-T11`, `P6-T02` |
| `ADR-012` | `P0-T05` |
| `ADR-013` | `P0-T05`, `P0-T10`, `P0-T11`, `P0-T12`, `P0-T17`, `P1-T02`, `P1-T03`, `P1-T07`, `P1-T09`, `P1-T10`, `P1-T11`, `P2-T03`, `P2-T08`, `P2-T12`, `P2-T13`, `P2-T15`, `P3-T01`, `P3-T02`, `P3-T03`, `P3-T04`, `P3-T07`, `P3-T10`, `P3-T11`, `P3-T12`, `P4-T03`, `P4-T04`, `P4-T07`, `P4-T09`, `P4-T11`, `P4-T12`, `P4-T14`, `P5-T02`, `P5-T03`, `P5-T04`, `P5-T05`, `P5-T06`, `P5-T07`, `P5-T11`, `P5-T12`, `P5-T13`, `P6-T05`, `P6-T11` |
| `ADR-014` | `P0-T19` |
| `RULE-ADDRESS-01` | `P1-T05` |
| `RULE-ADDRESS-02` | `P1-T05`, `P2-T08` |
| `RULE-ADMIN-01` | `P0-T05`, `P0-T07`, `P0-T08`, `P0-T11`, `P0-T16`, `P0-T17`, `P1-T02`, `P1-T10`, `P4-T12`, `P5-T01`, `P5-T02`, `P5-T03`, `P5-T04`, `P5-T05`, `P5-T06`, `P5-T07`, `P5-T09`, `P5-T10`, `P5-T11`, `P5-T12`, `P5-T13`, `P6-T06`, `P6-T07`, `P6-T08`, `P6-T11`, `P7-T02` |
| `RULE-ADMIN-02` | `P5-T05`, `P6-T08` |
| `RULE-ADMIN-03` | `P5-T07`, `P5-T08` |
| `RULE-ADMIN-04` | `P0-T08`, `P0-T17`, `P5-T01`, `P5-T02`, `P5-T03`, `P5-T04`, `P5-T06`, `P5-T09`, `P5-T11`, `P5-T12` |
| `RULE-ADMIN-BARBER-CONNECT-REQUIREMENTS` | `P5-T03` |
| `RULE-ADMIN-BARBER-DETAIL` | `P5-T03` |
| `RULE-ADMIN-BARBER-DIRECTORY` | `P5-T03` |
| `RULE-ADMIN-BARBER-STATUS-ALIAS` | `P0-T08`, `P5-T13` |
| `RULE-ADMIN-BOOKING-DETAIL` | `P5-T04`, `P5-T06` |
| `RULE-ADMIN-BOOKING-DIRECTORY` | `P5-T04` |
| `RULE-ADMIN-BOOKING-OVERRIDE` | `P5-T05` |
| `RULE-ADMIN-CLIENT-DETAIL` | `P5-T02` |
| `RULE-ADMIN-CLIENT-DIRECTORY` | `P5-T02` |
| `RULE-ADMIN-DISPUTE-CANCELLATION-DISPLAY` | `P5-T08` |
| `RULE-ADMIN-DISPUTE-DETAIL` | `P5-T06` |
| `RULE-ADMIN-DISPUTE-PREVIEW-FEE` | `P5-T08` |
| `RULE-ADMIN-DISPUTE-QUEUE` | `P5-T06` |
| `RULE-ADMIN-DISPUTE-SETTLEMENT` | `P5-T07`, `P5-T08` |
| `RULE-ADMIN-FINANCIAL-INCOMPLETE-TOTALS` | `P5-T09` |
| `RULE-ADMIN-FINANCIAL-LIST-BOUNDS` | `P5-T09` |
| `RULE-ADMIN-OVERVIEW-01` | `P5-T01` |
| `RULE-ADMIN-OVERVIEW-02` | `P5-T01` |
| `RULE-ADMIN-PAYOUT-ATTENTION` | `P5-T10` |
| `RULE-ADMIN-PAYOUT-READS` | `P5-T10` |
| `RULE-ADMIN-REFUND-ELIGIBILITY` | `P5-T07` |
| `RULE-ADMIN-REFUND-RECONCILIATION` | `P5-T07`, `P5-T08` |
| `RULE-ADMIN-RELIABILITY-BOOKING-VOLUME` | `P5-T13` |
| `RULE-ADMIN-RELIABILITY-NOTICE` | `P5-T13`, `P6-T02` |
| `RULE-ADMIN-REVIEW-CONFIRMATION` | `P5-T12` |
| `RULE-ADMIN-REVIEW-DIRECTORY` | `P5-T12` |
| `RULE-ADMIN-SERVICE-CATEGORY-READS` | `P5-T11` |
| `RULE-ANALYTICS-CUSTOMER-FUNNEL` | `P6-T04` |
| `RULE-ANALYTICS-DEVELOPMENT` | `P6-T04` |
| `RULE-ANALYTICS-STAGING` | `P6-T09` |
| `RULE-API-CONTRACT-FOUNDATION` | `P0-T08` |
| `RULE-AVAIL-01` | `P0-T10`, `P2-T01`, `P2-T02` |
| `RULE-AVAIL-02` | `P2-T01`, `P2-T02` |
| `RULE-AVAIL-03` | `P0-D04`, `P2-T02`, `P2-T03`, `P2-T13`, `P2-T15` |
| `RULE-AVAIL-04` | `P2-T08` |
| `RULE-AVAIL-05` | `P2-T03`, `P2-T11`, `P2-T12`, `P2-T14`, `P6-T07` |
| `RULE-AVAIL-06` | `P2-T09`, `P2-T11`, `P2-T15` |
| `RULE-AVAIL-07` | `P2-T12`, `P3-T06`, `P6-T02` |
| `RULE-AVAIL-08` | `P2-T01`, `P2-T02` |
| `RULE-AVAIL-09` | `P2-T11`, `P2-T12` |
| `RULE-BARBER-BOOKING-DETAILS-01` | `P4-T02`, `P4-T04` |
| `RULE-BARBER-BOOKING-VIEWS-01` | `P4-T02` |
| `RULE-BARBER-GALLERY-01` | `P1-T06`, `P1-T12` |
| `RULE-BARBER-INBOX-01` | `P2-T10`, `P2-T11` |
| `RULE-BARBER-PHOTO-01` | `P1-T06`, `P1-T12` |
| `RULE-BARBER-SERVICE-AREA-01` | `P1-T06` |
| `RULE-BARBER-SERVICE-PHOTO-01` | `P1-T11`, `P1-T12` |
| `RULE-BOOKING-NOTIF-ADMIN-CHANNEL` | `P6-T02` |
| `RULE-BOOKING-NOTIF-ETA-SCOPE` | `P6-T02` |
| `RULE-CANCEL-01` | `P0-D03`, `P3-T07`, `P3-T08` |
| `RULE-CANCEL-02` | `P0-D03`, `P3-T07`, `P3-T08`, `P3-T09` |
| `RULE-CANCEL-03` | `P0-D03`, `P3-T07`, `P3-T08` |
| `RULE-CANCEL-04` | `P0-D03`, `P0-D04`, `P3-T07`, `P3-T09` |
| `RULE-CANCEL-05` | `P0-D03`, `P3-T07`, `P5-T07` |
| `RULE-CANCEL-06` | `P3-T08`, `P3-T09` |
| `RULE-CANCEL-07` | `P0-D03`, `P2-T08`, `P2-T09`, `P3-T04`, `P3-T05`, `P3-T07`, `P3-T08`, `P3-T09`, `P3-T10`, `P5-T07`, `P5-T08`, `P5-T09`, `P6-T06`, `P6-T07` |
| `RULE-CANCEL-08` | `P3-T07`, `P3-T08`, `P3-T09`, `P4-T01`, `P4-T02` |
| `RULE-CANCEL-09` | `P3-T07`, `P3-T08`, `P3-T09`, `P5-T07` |
| `RULE-CANCEL-10` | `P3-T09`, `P4-T02` |
| `RULE-CLIENT-BOOKING-VIEWS-01` | `P4-T01` |
| `RULE-COMPLETE-01` | `P4-T07` |
| `RULE-COMPLETE-02` | `P4-T07`, `P4-T08`, `P4-T09`, `P4-T10`, `P4-T11` |
| `RULE-COMPLETE-03` | `P4-T09`, `P4-T10` |
| `RULE-COMPLETE-04` | `P4-T09`, `P4-T10`, `P4-T11`, `P5-T05`, `P6-T06`, `P6-T07` |
| `RULE-COMPLETE-05` | `P4-T11` |
| `RULE-COMPLETE-06` | `P4-T09`, `P4-T10`, `P4-T11`, `P4-T12`, `P5-T05` |
| `RULE-COMPLETE-07` | `P4-T09`, `P4-T11`, `P4-T12` |
| `RULE-COMPLETE-08` | `P4-T10`, `P4-T13` |
| `RULE-COMPLETE-09` | `P4-T11` |
| `RULE-COMPLETE-10` | `P4-T11`, `P6-T02` |
| `RULE-CONNECT-STATUS-01` | `P1-T08`, `P1-T09` |
| `RULE-COPY-01` | `P1-T08`, `P2-T02`, `P2-T09`, `P2-T14`, `P3-T02`, `P3-T05`, `P3-T08`, `P3-T09`, `P4-T01`, `P4-T02`, `P4-T04`, `P4-T06`, `P4-T08`, `P4-T10`, `P4-T13`, `P6-T02`, `P6-T04`, `P6-T11`, `P7-T01`, `P7-T02` |
| `RULE-DEV-CI` | `P0-T04` |
| `RULE-DEV-PAYOUT-FAILURE-EVIDENCE` | `P3-T11` |
| `RULE-DEV-PROFILE-FIRST` | `P1-T01`, `P1-T03` |
| `RULE-DISCOVERY-01` | `P2-T04`, `P2-T05` |
| `RULE-DISCOVERY-02` | `P0-D06`, `P2-T04`, `P2-T08` |
| `RULE-DISCOVERY-03` | `P1-T06`, `P2-T04`, `P2-T08` |
| `RULE-DISCOVERY-04` | `P0-D06`, `P1-T12`, `P2-T04`, `P2-T06`, `P2-T07` |
| `RULE-DISCOVERY-05` | `P0-D06`, `P1-T06`, `P1-T12`, `P2-T01`, `P2-T04`, `P2-T06`, `P2-T07`, `P4-T05`, `P4-T06` |
| `RULE-DISCOVERY-06` | `P2-T04`, `P2-T05`, `P2-T06`, `P2-T07`, `P2-T09` |
| `RULE-DISCOVERY-07` | `P2-T07` |
| `RULE-DISCOVERY-08` | `P1-T12`, `P2-T04` |
| `RULE-DISPUTE-01` | `P4-T09`, `P4-T12`, `P4-T13`, `P5-T06` |
| `RULE-DISPUTE-02` | `P4-T09`, `P4-T12`, `P5-T06` |
| `RULE-DISPUTE-03` | `P4-T09`, `P4-T12`, `P4-T13` |
| `RULE-DISPUTE-04` | `P4-T13`, `P5-T07`, `P5-T08`, `P6-T08` |
| `RULE-DISPUTE-05` | `P5-T07`, `P5-T08` |
| `RULE-DISPUTE-06` | `P4-T09`, `P4-T12`, `P5-T07` |
| `RULE-DISPUTE-07` | `P4-T12` |
| `RULE-DISPUTE-08` | `P4-T12`, `P5-T01`, `P5-T06`, `P6-T02` |
| `RULE-DISPUTE-09` | `P4-T13` |
| `RULE-EARN-01` | `P0-D02`, `P0-T10`, `P3-T04`, `P3-T07` |
| `RULE-EARN-02` | `P0-D03`, `P3-T04`, `P3-T05`, `P3-T07`, `P3-T10`, `P3-T11`, `P4-T07`, `P4-T08`, `P4-T09`, `P4-T10`, `P4-T11`, `P5-T05`, `P5-T07` |
| `RULE-EARN-03` | `P0-D03`, `P3-T04`, `P3-T07`, `P3-T10`, `P3-T11`, `P4-T07`, `P4-T09`, `P4-T11`, `P4-T12`, `P5-T05`, `P5-T06`, `P5-T07`, `P6-T07` |
| `RULE-EARN-04` | `P0-D05`, `P3-T05`, `P3-T10`, `P3-T11`, `P4-T08`, `P4-T10`, `P6-T02`, `P6-T06`, `P7-T01` |
| `RULE-EARN-05` | `P0-D05`, `P0-T18`, `P3-T03`, `P3-T05`, `P3-T10`, `P3-T11`, `P5-T10` |
| `RULE-EARN-06` | `P0-D05`, `P3-T03`, `P3-T10`, `P3-T11`, `P5-T10`, `P6-T07` |
| `RULE-EARN-07` | `P0-D05`, `P0-T10`, `P0-T18`, `P1-T07`, `P3-T03`, `P3-T05`, `P3-T10`, `P3-T11`, `P5-T10`, `P6-T02` |
| `RULE-EDGE-LOG-CORRELATION` | `P6-T05` |
| `RULE-ETA-01` | `P4-T04` |
| `RULE-ETA-02` | `P0-D06`, `P0-T03`, `P0-T20`, `P4-T05`, `P6-T09`, `P6-T10`, `P6-T11` |
| `RULE-ETA-03` | `P0-D06`, `P4-T05`, `P4-T06` |
| `RULE-ETA-04` | `P0-D06`, `P4-T05`, `P4-T06`, `P4-T07` |
| `RULE-ETA-05` | `P4-T04`, `P4-T05`, `P4-T06` |
| `RULE-ETA-06` | `P4-T03`, `P4-T04`, `P6-T02` |
| `RULE-ETA-07` | `P4-T03`, `P4-T04`, `P4-T05` |
| `RULE-ETA-08` | `P4-T04` |
| `RULE-ETA-09` | `P4-T05`, `P4-T06` |
| `RULE-ETA-10` | `P4-T05`, `P4-T06` |
| `RULE-NOTIF-01` | `P3-T11`, `P6-T02` |
| `RULE-NOTIF-02` | `P3-T02`, `P4-T03`, `P4-T12`, `P6-T01`, `P6-T02`, `P6-T03`, `P6-T04`, `P6-T05` |
| `RULE-NOTIF-03` | `P3-T11`, `P4-T07`, `P4-T12`, `P6-T01`, `P6-T02` |
| `RULE-NOTIF-04` | `P6-T02` |
| `RULE-NOTIF-05` | `P6-T02` |
| `RULE-ONBOARD-01` | `P0-T11`, `P1-T01`, `P1-T03` |
| `RULE-ONBOARD-02` | `P1-T04`, `P1-T05` |
| `RULE-ONBOARD-03` | `P1-T06`, `P1-T08` |
| `RULE-ONBOARD-04` | `P0-T18`, `P1-T07`, `P1-T08`, `P1-T09`, `P1-T11`, `P1-T12`, `P2-T02`, `P2-T04`, `P2-T08`, `P3-T11`, `P5-T03`, `P7-T01` |
| `RULE-ONBOARD-05` | `P0-T11`, `P1-T06`, `P1-T12`, `P2-T06` |
| `RULE-ONBOARD-PRIVACY` | `P1-T01`, `P6-T04`, `P6-T10` |
| `RULE-ONBOARD-TERMS` | `P1-T01`, `P1-T03` |
| `RULE-OPS-AVAIL-WORKER-TEST` | `P2-T03` |
| `RULE-OPS-DEV-PLACEHOLDERS` | `P0-T18`, `P0-T20` |
| `RULE-OPS-EXPO-DEVELOPMENT-PUSH` | `P6-T01` |
| `RULE-OPS-GOOGLE-DEV-DEFERRAL` | `P0-T18`, `P0-T20`, `P2-T07`, `P4-T05`, `P6-T09`, `P6-T11` |
| `RULE-OPS-PROVIDER-OWNERSHIP` | `P0-T18`, `P0-T20`, `P2-T03` |
| `RULE-OPS-REQUEST-EXPIRY-VERIFICATION` | `P2-T15` |
| `RULE-OPS-STAGING` | `P6-T09` |
| `RULE-OPS-STAGING-ISOLATION` | `P6-T09`, `P6-T11` |
| `RULE-OPS-STRIPE-SANDBOX-ACK` | `P0-T18` |
| `RULE-OPS-STRIPE-TEST-ONBOARDING` | `P0-T18` |
| `RULE-PAY-01` | `P0-D02`, `P0-T07`, `P0-T08`, `P3-T01` |
| `RULE-PAY-02` | `P3-T01`, `P3-T06` |
| `RULE-PAY-03` | `P3-T02`, `P3-T06` |
| `RULE-PAY-04` | `P3-T01`, `P3-T02`, `P3-T11`, `P5-T07`, `P6-T07` |
| `RULE-PAY-05` | `P3-T02`, `P3-T06`, `P5-T04`, `P6-T07` |
| `RULE-PAY-06` | `P3-T01`, `P3-T02`, `P3-T03`, `P3-T11`, `P5-T07` |
| `RULE-PAY-07` | `P0-T08`, `P0-T18`, `P1-T09`, `P3-T03`, `P6-T09`, `P6-T11` |
| `RULE-PAY-08` | `P0-D02`, `P3-T01`, `P3-T04`, `P5-T09` |
| `RULE-PAY-09` | `P3-T01`, `P3-T02`, `P3-T11`, `P5-T07` |
| `RULE-PAY-10` | `P0-T03`, `P0-T18`, `P1-T07`, `P1-T09`, `P3-T01`, `P3-T03`, `P5-T09`, `P5-T10`, `P6-T03`, `P6-T05`, `P6-T09`, `P6-T10`, `P6-T11` |
| `RULE-PAY-11` | `P0-D02`, `P0-D03`, `P0-T12`, `P2-T08`, `P3-T01`, `P3-T02`, `P3-T04`, `P3-T07`, `P5-T07`, `P5-T08`, `P5-T09` |
| `RULE-PAY-12` | `P0-T18`, `P3-T01`, `P3-T02` |
| `RULE-PAY-13` | `P0-T18`, `P3-T02`, `P6-T06`, `P6-T07` |
| `RULE-PAY-14` | `P3-T01`, `P3-T06` |
| `RULE-PAY-15` | `P3-T02`, `P3-T06`, `P6-T02` |
| `RULE-PAY-16` | `P3-T03`, `P3-T04`, `P3-T07`, `P3-T10`, `P3-T11`, `P4-T09`, `P5-T05`, `P5-T07`, `P5-T09` |
| `RULE-PAY-17` | `P3-T06`, `P4-T01` |
| `RULE-PUSH-PERMISSION-CONTEXT` | `P6-T01` |
| `RULE-PUSH-SHARED-DEVICE-SIGNOUT` | `P6-T01`, `P6-T02` |
| `RULE-RELY-01` | `P0-D04`, `P0-T10`, `P3-T09`, `P3-T12`, `P5-T03`, `P5-T13` |
| `RULE-RELY-02` | `P0-D04`, `P3-T09`, `P3-T12`, `P5-T13` |
| `RULE-RELY-03` | `P0-D04`, `P3-T09`, `P3-T12` |
| `RULE-RELY-04` | `P0-D04`, `P3-T12` |
| `RULE-RELY-05` | `P0-D04`, `P3-T12`, `P5-T13` |
| `RULE-RELY-06` | `P0-D04`, `P2-T01`, `P2-T02`, `P2-T03`, `P2-T04`, `P2-T08`, `P2-T12`, `P2-T14`, `P3-T07`, `P3-T09`, `P3-T12`, `P5-T03`, `P5-T13` |
| `RULE-RELY-07` | `P3-T09`, `P3-T12`, `P5-T13` |
| `RULE-REQUEST-01` | `P2-T08` |
| `RULE-REQUEST-02` | `P2-T08` |
| `RULE-REQUEST-03` | `P2-T08`, `P2-T09` |
| `RULE-REQUEST-04` | `P2-T08`, `P2-T09` |
| `RULE-REQUEST-05` | `P2-T12`, `P2-T13`, `P2-T14`, `P2-T15`, `P6-T07` |
| `RULE-REQUEST-06` | `P2-T13`, `P2-T15`, `P3-T06` |
| `RULE-REQUEST-07` | `P2-T13`, `P2-T14` |
| `RULE-REVIEW-01` | `P0-D08`, `P4-T14`, `P4-T15` |
| `RULE-REVIEW-02` | `P0-D08`, `P0-T10`, `P4-T14`, `P4-T15` |
| `RULE-REVIEW-03` | `P4-T14`, `P4-T15`, `P5-T12` |
| `RULE-REVIEW-04` | `P1-T12`, `P4-T14`, `P5-T12` |
| `RULE-REVIEW-05` | `P4-T14`, `P4-T15`, `P5-T12` |
| `RULE-REVIEW-06` | `P0-D08`, `P4-T14`, `P4-T15`, `P5-T07`, `P6-T02` |
| `RULE-REVIEW-07` | `P4-T14`, `P4-T15`, `P5-T12` |
| `RULE-REVIEW-08` | `P4-T15`, `P5-T12` |
| `RULE-REVIEW-09` | `P4-T14`, `P4-T15`, `P5-T12` |
| `RULE-REVIEW-10` | `P4-T14`, `P4-T15`, `P5-T12` |
| `RULE-SCHED-01` | `P0-D08`, `P2-T08` |
| `RULE-SCHED-02` | `P0-D08`, `P2-T09`, `P2-T11`, `P2-T15` |
| `RULE-SCHED-03` | `P2-T08` |
| `RULE-SCHED-04` | `P0-D08`, `P2-T05`, `P2-T08`, `P2-T09` |
| `RULE-SENTRY-JS-ERROR-PRIVACY` | `P6-T03`, `P6-T09` |
| `RULE-SERVICE-01` | `P0-D01`, `P1-T10`, `P5-T11` |
| `RULE-SERVICE-02` | `P0-D01`, `P1-T11` |
| `RULE-SERVICE-03` | `P0-D01`, `P1-T10`, `P5-T11` |
| `RULE-SERVICE-04` | `P1-T11` |
| `RULE-SERVICE-05` | `P0-D01`, `P0-T12`, `P1-T10`, `P1-T11`, `P2-T04`, `P2-T08`, `P5-T11` |
| `RULE-SERVICE-06` | `P1-T10`, `P1-T11`, `P2-T04`, `P2-T08`, `P5-T11` |
| `CFG-ACCEPTED-PAYMENT-RECOVERY-WINDOW` | `P3-T06` |
| `CFG-ADMIN-BARBER-READS` | `P5-T03` |
| `CFG-ADMIN-BOOKING-READS` | `P5-T04`, `P5-T06` |
| `CFG-ADMIN-CLIENT-READS` | `P5-T02` |
| `CFG-ADMIN-DISPUTE-READS` | `P5-T06` |
| `CFG-ADMIN-OVERVIEW` | `P5-T01`, `P5-T09`, `P5-T10`, `P5-T11`, `P5-T12` |
| `CFG-ADMIN-SESSION-HOURS` | `P1-T02` |
| `CFG-AUTO-COMPLETION-WORKER-OPERATIONS` | `P4-T11` |
| `CFG-AVAIL-EXPIRY-MIN` | `P0-T18`, `P2-T08`, `P2-T09`, `P2-T15` |
| `CFG-AVAIL-SESSION-MAX-HOURS` | `P2-T01`, `P2-T02` |
| `CFG-AVAIL-SESSION-RADIUS-KM` | `P2-T01`, `P2-T02` |
| `CFG-AVAIL-WORKER-ALERT-EMAIL` | `P2-T03` |
| `CFG-AVAIL-WORKER-MONITOR` | `P2-T03` |
| `CFG-AVAIL-WORKER-OPERATIONS` | `P2-T03` |
| `CFG-AVAIL-WORKER-TEST-PROJECT` | `P2-T03` |
| `CFG-BARBER-BOOKING-DETAILS-LEAD-MIN` | `P4-T02`, `P4-T03` |
| `CFG-BARBER-BOOKING-PAGE-SIZE` | `P4-T02` |
| `CFG-BARBER-EARNINGS-PAGE-SIZE` | `P3-T05` |
| `CFG-BARBER-GALLERY-MAX-PHOTOS` | `P1-T06` |
| `CFG-BARBER-INBOX-PAGE-SIZE` | `P2-T10` |
| `CFG-BARBER-PHOTO-LIMITS` | `P1-T06`, `P1-T12` |
| `CFG-BARBER-SERVICE-RADIUS-KM` | `P1-T06` |
| `CFG-BOOKING-PUSH-WORKER-OPERATIONS` | `P6-T02` |
| `CFG-CANCEL-REFUND-PCT` | `P0-D03`, `P2-T08`, `P3-T07`, `P3-T08` |
| `CFG-CLIENT-BOOKING-PAGE-SIZE` | `P4-T01` |
| `CFG-CLIENT-DISPUTE-DESCRIPTION-LENGTH` | `P4-T13` |
| `CFG-COMMISSION-PCT` | `P0-D02`, `P2-T08`, `P3-T01`, `P3-T04` |
| `CFG-COMPLETION-RESPONSE-MIN` | `P4-T07`, `P4-T10`, `P4-T11` |
| `CFG-DEV-MOBILE-IDENTIFIERS` | `P0-T20` |
| `CFG-DEV-PROVIDER-URLS` | `P0-T18`, `P0-T20` |
| `CFG-DISCOVERY-DISTANCE-BANDS` | `P2-T04`, `P2-T10` |
| `CFG-DISCOVERY-MAP-REFRESH-MS` | `P2-T07` |
| `CFG-DISCOVERY-PAGE-SIZE` | `P2-T04`, `P2-T05` |
| `CFG-DISCOVERY-RADIUS-KM` | `P2-T04`, `P2-T05` |
| `CFG-ETA-REFRESH-MIN` | `P0-D06`, `P4-T05`, `P4-T06` |
| `CFG-ETA-STALE-MIN` | `P0-D06` |
| `CFG-FINAL-DISPUTE-WINDOW-MIN` | `P4-T10`, `P4-T11` |
| `CFG-GOOGLE-DEV-ALERT-EMAIL` | `P0-T20` |
| `CFG-GOOGLE-DEV-ALERT-THRESHOLDS` | `P0-T20` |
| `CFG-GOOGLE-DEV-BUDGET` | `P0-T20` |
| `CFG-GOOGLE-DEV-QUOTAS` | `P0-T20` |
| `CFG-INCONVENIENCE-FEE` | `P0-D03`, `P2-T08`, `P3-T07` |
| `CFG-LATE-CANCEL-WINDOW-HOURS` | `P0-D03`, `P2-T08`, `P3-T07`, `P3-T08` |
| `CFG-MISSED-REQUEST-THRESHOLD` | `P0-D04`, `P2-T03` |
| `CFG-NO-ACTION-WARNING-HOURS` | `P4-T11` |
| `CFG-PAYOUT-MIN-CENTS` | `P0-D05`, `P3-T10` |
| `CFG-PAYOUT-SCHEDULE` | `P0-D05`, `P3-T10`, `P3-T11` |
| `CFG-PAYOUT-WORKER-OPERATIONS` | `P3-T11` |
| `CFG-PROFILE-REVIEW-PAGE-SIZE` | `P4-T15` |
| `CFG-RELIABILITY-COOLDOWN-MIN` | `P0-D04`, `P3-T12` |
| `CFG-RELIABILITY-RECOVERY-WORKER-OPERATIONS` | `P3-T12` |
| `CFG-RELIABILITY-RESET-DAYS` | `P0-D04`, `P3-T12` |
| `CFG-RELIABILITY-SEARCH-PENALTY` | `P0-D04`, `P2-T04`, `P3-T12` |
| `CFG-RELIABILITY-THRESHOLDS` | `P0-D04`, `P3-T12` |
| `CFG-RELIABILITY-WINDOW-DAYS` | `P0-D04`, `P3-T12`, `P5-T13` |
| `CFG-REQUEST-EXPIRY-WORKER-OPERATIONS` | `P2-T15` |
| `CFG-REVIEW-DEADLINE-DAYS` | `P0-D08`, `P4-T14`, `P4-T15` |
| `CFG-REVIEW-MAX-PHOTOS` | `P4-T14`, `P4-T15` |
| `CFG-REVIEW-TEXT-MAX-CHARS` | `P4-T14`, `P4-T15` |
| `CFG-SCHED-EXPIRY-HOURS` | `P0-T18`, `P2-T08`, `P2-T09`, `P2-T15` |
| `CFG-SCHED-MAX-HORIZON-DAYS` | `P0-D08`, `P2-T05`, `P2-T08`, `P2-T09` |
| `CFG-SCHED-MIN-LEAD-MIN` | `P0-D08`, `P2-T05`, `P2-T08`, `P2-T09` |
| `CFG-STAGING-GOOGLE` | `P6-T09` |
| `CFG-STAGING-MOBILE-IDENTITY` | `P6-T09`, `P6-T10` |
| `CFG-STAGING-RESOURCES` | `P6-T09` |
| `CFG-STRIPE-WEBHOOK-WORKER` | `P3-T03` |
| `ENUM-AVAIL-STATUS` | `P0-T06`, `P0-T10`, `P0-T12`, `P2-T01`, `P2-T02`, `P2-T03` |
| `ENUM-BOOKING-STATUS` | `P0-T06`, `P0-T10`, `P0-T12`, `P0-T14`, `P0-T17`, `P2-T12`, `P2-T14`, `P3-T02`, `P3-T06`, `P3-T07`, `P4-T01`, `P4-T02`, `P4-T03`, `P4-T07`, `P4-T09`, `P4-T11`, `P4-T12`, `P5-T01`, `P5-T04`, `P5-T05` |
| `ENUM-BOOKING-TYPE` | `P0-T06`, `P0-T10`, `P0-T12`, `P2-T05`, `P2-T08` |
| `ENUM-DISPUTE-STATUS` | `P0-D08`, `P0-T06`, `P0-T10`, `P0-T12`, `P0-T17`, `P4-T12`, `P5-T01`, `P5-T06`, `P5-T07` |
| `ENUM-EARNING-STATUS` | `P0-T06`, `P0-T10`, `P0-T12`, `P0-T17`, `P3-T04`, `P3-T05`, `P3-T10`, `P3-T11`, `P5-T01`, `P5-T04`, `P5-T07`, `P5-T09`, `P5-T10` |
| `ENUM-PAYMENT-STATUS` | `P0-T06`, `P0-T10`, `P0-T12`, `P0-T17`, `P3-T01`, `P3-T02`, `P3-T03`, `P3-T06`, `P3-T07`, `P5-T01`, `P5-T04`, `P5-T09` |
| `ENUM-PAYOUT-STATUS` | `P0-T06`, `P0-T10`, `P0-T12`, `P0-T17`, `P3-T10`, `P3-T11`, `P5-T01`, `P5-T10` |
| `ENUM-RELIABILITY-LEVEL` | `P0-D04`, `P0-T06`, `P0-T10`, `P0-T12`, `P3-T12`, `P5-T03`, `P5-T13` |
| `ENUM-REQUEST-STATUS` | `P0-T06`, `P0-T10`, `P0-T12`, `P2-T08`, `P2-T09`, `P2-T10`, `P2-T11`, `P2-T12`, `P2-T13`, `P2-T14`, `P2-T15` |
| `ENUM-USER-ROLE` | `P0-T06`, `P0-T10`, `P0-T12`, `P1-T03` |
| `ENUM-VERIFICATION-STATUS` | `P0-T06`, `P0-T10`, `P0-T12`, `P1-T03`, `P1-T04`, `P1-T07`, `P1-T08`, `P1-T09`, `P5-T03` |
| `ROLE-ADMIN` | `P0-T11`, `P1-T02`, `P5-T02`, `P5-T03`, `P5-T04`, `P5-T06`, `P5-T09`, `P5-T10` |
| `ROLE-BARBER` | `P0-T11`, `P1-T01`, `P1-T03`, `P2-T10`, `P2-T14`, `P4-T02`, `P4-T03` |
| `ROLE-CLIENT` | `P0-T11`, `P1-T01`, `P1-T03`, `P1-T05` |

**Defined in the knowledge base but not cited by any ticket** — either the rule is not
implemented, or a ticket is missing its citation. Both are worth knowing:

`CFG-SIGNUP-TERMS-VERSION`, `RULE-BRAND-01`, `RULE-DEV-PHASE1-OWNERSHIP`, `RULE-DEV-PHASE2-OWNERSHIP`, `RULE-DEV-PHASE3-OWNERSHIP`, `RULE-DEV-PHASE4-OWNERSHIP`, `RULE-DEV-PHASE5-OWNERSHIP`, `RULE-DEV-PHASE6-OWNERSHIP`

---

## 9. Reverse Dependency Index

**Generated by `scripts/jira/generate-indexes.mjs`. Do not hand-maintain.**

The inverse of every `dependsOn` and `affects` edge. Nobody writes reverse edges by hand —
that is what rotted `canRunInParallelWith` in the previous backlog (§3.1).

- **Blocks** — tickets that cannot start until this one closes.
- **Changed by** — tickets that declared this one in their `affects`: if they change, check this.

| Ticket | Blocks | Changed by |
|---|---|---|
| `P0-D01` | `P0-T12`, `P1-T10`, `P1-T11`, `P1-T12`, `P2-T04`, `P2-T08` | — |
| `P0-D02` | `P0-D03`, `P0-D05`, `P2-T08`, `P3-T01`, `P3-T02`, `P3-T04`, `P3-T07`, `P3-T10`, `P5-T07`, `P5-T09` | — |
| `P0-D03` | `P2-T08`, `P3-T04`, `P3-T07`, `P3-T08`, `P3-T09`, `P3-T10`, `P5-T07`, `P5-T08` | `P0-D02` |
| `P0-D04` | `P2-T01`, `P2-T03`, `P2-T04`, `P2-T08`, `P2-T12`, `P3-T07`, `P3-T09`, `P3-T12`, `P5-T13` | — |
| `P0-D05` | `P0-T18`, `P1-T07`, `P3-T03`, `P3-T05`, `P3-T10`, `P3-T11`, `P5-T10`, `P6-T02` | — |
| `P0-D06` | `P1-T06`, `P2-T01`, `P2-T04`, `P2-T07`, `P4-T05`, `P4-T06` | — |
| `P0-D07` | `P2-T03`, `P2-T15`, `P3-T11`, `P3-T12`, `P4-T05`, `P4-T11`, `P6-T02` | — |
| `P0-D08` | `P2-T05`, `P2-T08`, `P2-T09`, `P4-T14`, `P4-T15`, `P5-T07` | — |
| `P0-T01` | `P0-T02`, `P0-T03`, `P0-T05`, `P0-T06`, `P0-T09`, `P0-T13`, `P0-T16` | — |
| `P0-T02` | `P0-T04` | `P0-T01` |
| `P0-T03` | `P0-T04`, `P0-T09`, `P0-T18`, `P0-T20`, `P1-T07`, `P6-T03`, `P6-T04`, `P6-T09` | — |
| `P0-T04` | `P6-T08` | `P0-T01`, `P0-T02`, `P0-T03` |
| `P0-T05` | — | `P0-T02`, `P0-T04` |
| `P0-T06` | `P0-T07`, `P0-T10`, `P0-T14`, `P0-T17`, `P2-T01`, `P4-T07` | `P0-D08`, `P0-T01` |
| `P0-T07` | `P0-T08`, `P0-T15`, `P1-T03`, `P2-T08`, `P2-T12`, `P4-T07`, `P4-T09` | `P0-T06` |
| `P0-T08` | — | `P0-T07` |
| `P0-T09` | `P0-T10`, `P6-T05`, `P6-T09` | `P0-T03` |
| `P0-T10` | `P0-T11`, `P0-T12`, `P1-T03`, `P1-T10`, `P2-T01`, `P2-T08`, `P3-T04`, `P3-T12`, `P4-T12`, `P4-T14` | `P0-D08`, `P0-T06`, `P0-T09` |
| `P0-T11` | `P0-T12`, `P1-T01`, `P1-T02`, `P1-T03`, `P1-T10`, `P2-T10` | `P0-T09`, `P0-T10` |
| `P0-T12` | `P0-T17`, `P5-T01` | `P0-D01`, `P0-T09`, `P0-T10`, `P0-T11` |
| `P0-T13` | `P0-T14`, `P0-T15`, `P1-T01`, `P6-T01`, `P6-T03`, `P6-T04`, `P6-T10` | `P0-T01` |
| `P0-T14` | `P1-T01`, `P1-T04`, `P1-T06`, `P2-T02`, `P2-T09`, `P2-T11`, `P3-T05`, `P3-T08`, `P3-T09`, `P4-T01`, `P4-T02`, `P4-T08`, `P4-T10`, `P4-T13`, `P4-T15` | `P0-T06`, `P0-T13` |
| `P0-T15` | `P1-T01`, `P2-T05`, `P2-T06`, `P4-T01`, `P4-T02`, `P4-T06` | `P0-T13` |
| `P0-T16` | `P0-T17`, `P1-T02`, `P6-T03`, `P6-T04` | `P0-T01` |
| `P0-T17` | `P5-T01`, `P5-T02`, `P5-T03`, `P5-T04`, `P5-T06`, `P5-T08`, `P5-T09`, `P5-T10`, `P5-T11`, `P5-T12` | `P0-T06`, `P0-T12`, `P0-T16` |
| `P0-T18` | `P1-T07`, `P1-T09`, `P3-T01`, `P3-T03`, `P3-T11`, `P6-T09`, `P6-T11` | `P0-D05`, `P0-D08`, `P0-T03` |
| `P0-T19` | `P0-T01` | — |
| `P0-T20` | `P2-T07`, `P4-T05`, `P6-T09`, `P6-T11` | `P0-T03`, `P0-T18` |
| `P1-T01` | `P6-T01` | `P0-T11`, `P0-T13`, `P1-T03` |
| `P1-T02` | `P4-T12`, `P5-T01`, `P5-T02`, `P5-T03`, `P5-T04`, `P5-T06`, `P5-T09`, `P5-T11`, `P5-T12`, `P5-T13` | `P0-T11`, `P0-T16` |
| `P1-T03` | `P1-T01`, `P1-T04`, `P1-T06`, `P1-T07` | `P0-T06`, `P0-T07`, `P0-T08`, `P0-T10`, `P0-T11` |
| `P1-T04` | `P1-T05`, `P2-T08`, `P5-T02` | `P0-T08`, `P0-T14`, `P1-T01`, `P1-T03` |
| `P1-T05` | `P1-T06`, `P2-T05`, `P2-T08`, `P4-T03`, `P5-T02` | `P1-T04`, `P2-T02` |
| `P1-T06` | `P1-T08`, `P1-T11`, `P2-T01`, `P5-T03` | `P0-D06`, `P0-T08`, `P0-T14`, `P1-T01`, `P1-T03`, `P2-T02` |
| `P1-T07` | `P1-T08`, `P1-T09`, `P3-T11` | `P0-D05`, `P0-T03`, `P0-T08`, `P0-T18` |
| `P1-T08` | `P3-T05` | `P0-T08`, `P1-T07`, `P1-T09` |
| `P1-T09` | `P1-T08`, `P2-T04`, `P3-T03`, `P5-T03` | `P0-T08`, `P0-T18`, `P1-T07` |
| `P1-T10` | `P1-T11`, `P1-T12`, `P5-T11` | `P0-D01`, `P0-T08` |
| `P1-T11` | `P1-T12`, `P2-T04`, `P2-T08`, `P5-T03` | `P0-D01`, `P0-T08`, `P1-T06`, `P1-T08`, `P1-T10` |
| `P1-T12` | `P2-T06`, `P2-T09`, `P4-T15` | `P0-D01`, `P1-T06`, `P1-T10`, `P1-T11`, `P4-T14`, `P4-T15` |
| `P2-T01` | `P2-T02`, `P2-T03`, `P2-T04`, `P2-T08`, `P2-T12`, `P3-T12`, `P5-T03` | `P0-D04`, `P0-D06`, `P0-T06`, `P0-T08`, `P0-T10`, `P1-T06`, `P3-T12` |
| `P2-T02` | `P2-T11`, `P3-T12` | `P0-D04`, `P2-T01`, `P2-T03`, `P3-T12` |
| `P2-T03` | `P2-T08`, `P2-T12`, `P2-T13`, `P2-T15` | `P0-D04`, `P0-D07`, `P0-T08`, `P2-T01` |
| `P2-T04` | `P2-T05`, `P2-T06`, `P2-T07`, `P3-T12`, `P5-T03` | `P0-D01`, `P0-D04`, `P0-D06`, `P0-T08`, `P1-T06`, `P1-T09`, `P1-T10`, `P1-T11`, `P2-T01`, `P3-T12`, `P4-T14`, `P4-T15` |
| `P2-T05` | `P2-T06`, `P2-T07`, `P2-T09` | `P0-D08`, `P0-T14`, `P0-T15`, `P1-T05`, `P2-T04` |
| `P2-T06` | `P2-T07` | `P0-D06`, `P0-T15`, `P1-T12`, `P2-T04`, `P2-T05`, `P4-T14`, `P4-T15` |
| `P2-T07` | — | `P0-D06`, `P0-T20`, `P2-T04`, `P2-T05` |
| `P2-T08` | `P2-T09`, `P2-T10`, `P2-T12`, `P2-T13`, `P2-T15`, `P3-T01`, `P3-T06`, `P5-T04`, `P6-T02` | `P0-D01`, `P0-D02`, `P0-D03`, `P0-D04`, `P0-D08`, `P0-T06`, `P0-T07`, `P0-T08`, `P0-T10`, `P1-T04`, `P1-T05`, `P1-T11`, `P2-T01`, `P2-T03`, `P3-T12` |
| `P2-T09` | `P3-T06`, `P3-T08`, `P4-T01` | `P0-D03`, `P0-D08`, `P0-T08`, `P0-T14`, `P0-T15`, `P1-T12`, `P2-T04`, `P2-T05`, `P2-T06`, `P2-T08` |
| `P2-T10` | `P2-T11`, `P2-T12`, `P2-T13` | `P0-T11`, `P2-T08` |
| `P2-T11` | `P2-T12`, `P2-T14`, `P6-T02` | `P0-T14`, `P2-T02`, `P2-T10` |
| `P2-T12` | `P2-T13`, `P2-T14`, `P3-T02`, `P3-T06`, `P4-T02`, `P6-T02`, `P6-T07` | `P0-D04`, `P0-T07`, `P0-T08`, `P2-T01`, `P2-T03`, `P2-T08`, `P2-T10`, `P2-T11`, `P3-T12` |
| `P2-T13` | `P2-T14`, `P3-T06` | `P0-T08`, `P2-T03`, `P2-T08`, `P2-T10` |
| `P2-T14` | `P4-T02` | `P0-D04`, `P0-T08`, `P2-T11`, `P2-T12`, `P2-T13`, `P3-T12` |
| `P2-T15` | `P3-T06`, `P4-T01` | `P0-D07`, `P0-T08`, `P2-T03`, `P2-T08`, `P2-T13` |
| `P3-T01` | `P3-T02`, `P3-T03`, `P3-T06`, `P5-T02` | `P0-D02`, `P0-T06`, `P0-T07`, `P0-T08`, `P0-T10`, `P0-T18`, `P2-T08` |
| `P3-T02` | `P3-T03`, `P3-T04`, `P3-T06`, `P3-T07`, `P5-T04`, `P6-T07` | `P0-D02`, `P0-T08`, `P2-T12`, `P3-T01` |
| `P3-T03` | `P3-T04`, `P3-T07`, `P3-T11`, `P5-T04`, `P5-T09` | `P0-D05`, `P0-T08`, `P0-T18`, `P1-T09`, `P3-T01` |
| `P3-T04` | `P3-T05`, `P3-T07`, `P3-T10`, `P4-T07`, `P4-T09`, `P4-T11`, `P4-T12`, `P5-T04`, `P5-T09` | `P0-D02`, `P0-D03`, `P0-T06`, `P0-T08`, `P0-T10`, `P3-T02`, `P3-T03` |
| `P3-T05` | — | `P0-D03`, `P0-D05`, `P0-T14`, `P1-T08`, `P3-T04`, `P3-T11` |
| `P3-T06` | `P3-T07`, `P4-T01`, `P4-T02`, `P5-T04`, `P6-T02` | `P0-T08`, `P2-T08`, `P2-T12`, `P2-T13`, `P2-T15`, `P3-T01`, `P3-T02` |
| `P3-T07` | `P3-T08`, `P3-T09`, `P3-T10`, `P3-T12`, `P5-T04`, `P5-T07`, `P6-T06`, `P6-T07` | `P0-D02`, `P0-D03`, `P0-D04`, `P0-T08`, `P3-T01`, `P3-T03`, `P3-T04` |
| `P3-T08` | `P4-T01` | `P0-D03`, `P0-T08`, `P2-T09`, `P3-T07` |
| `P3-T09` | `P4-T02` | `P0-D03`, `P0-D04`, `P3-T07`, `P3-T12` |
| `P3-T10` | `P3-T11`, `P5-T10` | `P0-D02`, `P0-D03`, `P0-D05`, `P0-T08`, `P3-T03`, `P3-T04` |
| `P3-T11` | `P3-T05`, `P5-T03`, `P5-T10`, `P6-T02`, `P6-T07` | `P0-D05`, `P0-D07`, `P0-T08`, `P0-T18`, `P1-T07`, `P1-T09`, `P3-T03`, `P3-T10` |
| `P3-T12` | `P3-T09`, `P5-T03`, `P5-T13` | `P0-D04`, `P0-D07`, `P2-T01`, `P2-T03`, `P3-T07` |
| `P4-T01` | `P4-T06`, `P4-T10`, `P4-T15`, `P5-T04` | `P0-T11`, `P0-T14`, `P0-T15`, `P2-T08`, `P2-T09`, `P2-T12`, `P2-T15`, `P3-T06`, `P4-T14`, `P4-T15` |
| `P4-T02` | `P4-T03`, `P4-T04`, `P4-T07`, `P4-T08`, `P5-T04` | `P0-T11`, `P2-T12`, `P2-T14`, `P3-T06` |
| `P4-T03` | `P4-T04`, `P4-T05`, `P6-T02` | `P0-T08`, `P1-T05`, `P4-T02` |
| `P4-T04` | `P4-T05` | `P0-T08`, `P4-T02`, `P4-T03` |
| `P4-T05` | `P4-T06`, `P4-T07` | `P0-D06`, `P0-D07`, `P0-T03`, `P0-T08`, `P0-T20`, `P4-T03`, `P4-T04` |
| `P4-T06` | — | `P0-D06`, `P0-T15`, `P4-T01`, `P4-T03`, `P4-T05` |
| `P4-T07` | `P4-T08`, `P4-T09`, `P4-T11` | `P0-T06`, `P0-T07`, `P0-T08`, `P4-T04` |
| `P4-T08` | — | `P4-T02`, `P4-T07` |
| `P4-T09` | `P4-T10`, `P4-T11`, `P4-T12`, `P4-T14`, `P5-T04` | `P0-T07`, `P0-T08`, `P3-T04`, `P4-T07` |
| `P4-T10` | `P4-T13` | `P0-T08`, `P0-T14`, `P4-T01`, `P4-T09` |
| `P4-T11` | `P5-T04`, `P5-T05`, `P6-T02`, `P6-T06`, `P6-T07` | `P0-D07`, `P0-T08`, `P3-T04`, `P4-T07`, `P4-T09` |
| `P4-T12` | `P4-T13`, `P5-T01`, `P5-T06`, `P5-T07`, `P6-T02` | `P0-T08`, `P0-T10`, `P4-T09` |
| `P4-T13` | — | `P4-T10`, `P4-T12` |
| `P4-T14` | `P4-T15`, `P5-T02`, `P5-T12`, `P6-T02` | `P0-D08`, `P0-T07`, `P0-T08`, `P0-T10`, `P4-T09` |
| `P4-T15` | — | `P0-D08`, `P1-T12`, `P4-T01`, `P4-T14` |
| `P5-T01` | `P5-T04` | `P0-T08`, `P0-T12`, `P0-T16`, `P0-T17`, `P1-T02` |
| `P5-T02` | `P5-T03` | `P0-T11`, `P0-T17`, `P1-T02`, `P1-T03`, `P1-T04`, `P1-T05` |
| `P5-T03` | `P5-T13` | `P0-D04`, `P0-T17`, `P1-T02`, `P1-T03`, `P1-T06`, `P1-T07`, `P1-T09`, `P1-T11`, `P3-T12` |
| `P5-T04` | `P5-T05`, `P5-T06`, `P6-T08` | `P0-T08`, `P0-T12`, `P0-T17`, `P1-T02`, `P3-T02`, `P3-T06`, `P4-T11` |
| `P5-T05` | — | `P0-T08`, `P5-T04` |
| `P5-T06` | `P5-T07`, `P5-T08`, `P6-T08` | `P0-T17`, `P1-T02`, `P4-T12` |
| `P5-T07` | `P5-T08`, `P6-T02`, `P6-T06`, `P6-T07` | `P0-D02`, `P0-D03`, `P0-D08`, `P0-T08`, `P3-T07`, `P4-T12`, `P4-T14` |
| `P5-T08` | `P6-T08` | `P0-D03`, `P0-T08`, `P5-T06`, `P5-T07` |
| `P5-T09` | `P5-T10` | `P0-D02`, `P0-D03`, `P0-T17`, `P1-T02`, `P3-T02`, `P3-T03`, `P3-T04`, `P3-T07` |
| `P5-T10` | `P6-T02` | `P0-D05`, `P3-T10`, `P3-T11`, `P5-T09` |
| `P5-T11` | — | `P0-D01`, `P0-T17`, `P1-T02`, `P1-T10` |
| `P5-T12` | — | `P0-T08`, `P0-T17`, `P1-T02`, `P4-T14`, `P4-T15` |
| `P5-T13` | `P6-T02` | `P0-D04`, `P0-T08`, `P1-T02`, `P3-T12`, `P5-T03` |
| `P6-T01` | `P6-T02` | `P0-T13`, `P1-T01` |
| `P6-T02` | — | `P0-D05`, `P0-D07`, `P2-T12`, `P3-T02`, `P3-T11`, `P4-T03`, `P4-T09`, `P4-T11`, `P4-T12`, `P5-T13`, `P6-T01` |
| `P6-T03` | — | `P0-T03` |
| `P6-T04` | — | `P0-T03` |
| `P6-T05` | `P6-T07` | — |
| `P6-T06` | `P6-T11` | `P0-D03` |
| `P6-T07` | `P6-T11` | `P0-D03`, `P6-T05` |
| `P6-T08` | — | `P0-T04` |
| `P6-T09` | `P6-T10`, `P6-T11` | `P0-T03`, `P0-T18`, `P0-T20` |
| `P6-T10` | `P6-T11` | `P0-T13`, `P6-T09` |
| `P6-T11` | `P7-T01` | `P0-T18`, `P0-T20`, `P6-T06`, `P6-T09`, `P6-T10` |
| `P7-T01` | `P7-T02` | — |
| `P7-T02` | — | `P7-T01` |

**Blocks nothing and is changed by nothing** (0): —. These are safe to defer.
