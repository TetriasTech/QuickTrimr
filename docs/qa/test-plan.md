# QuickTrimr manual QA plan

Use this plan to check a release candidate on the customer app, barber app and
admin dashboard. Record results against the exact build and backend tested.
[TRIMR-108](https://tetrias-tech.atlassian.net/browse/TRIMR-108)

[Setup](#test-setup-and-evidence) · [Stripe figures](#stripe-reconciliation-for-money-cases) ·
[Booking cases](#requests-and-payments) · [Dashboard and API](#dashboard-operations-and-api-access-control) ·
[Release regression](#release-regression-subset)

## Test setup and evidence

- Use a disposable Supabase project with the candidate's migrations, Edge
  Functions and versioned schedules. Confirm its URL and database project
  before starting. Use synthetic accounts, test addresses, consented test
  photos and public test routes. Use the approved Stripe sandbox and Stripe
  test data for provider cases. [Local Supabase setup](P0-T09.md) ·
  [Environment setup](../architecture/environment-variables.md) ·
  [Stripe testing](https://docs.stripe.com/testing)
- Prepare a customer and a barber for fresh signup. Reserve Customer A and
  Barber A for bookings. Use Customer B and Barber B for cross-account checks.
  Prepare a signed-in dashboard admin, a signed-in admin without an active
  dashboard session and an authenticated account without a marketplace
  profile. Use a separate synthetic barber still awaiting Connect eligibility.
- For mobile checks, record the device, OS, app build and backend. Use an iOS
  and Android development or release-candidate build. Use physical devices for
  locked-screen delivery and travel tests. Expo Go and emulators can cover
  other flows where supported. Verify that the build points to the test
  backend before signing in. Use the local confirmation inbox when testing
  locally. Preview registration is enabled only in a development build with a
  loopback backend. Keep the current release gate in place.
  [Mobile launch and email setup](../../apps/mobile/README.md) ·
  [Push setup](P6-T01.md)
- For clock cases, read the persisted deadlines and evaluate against server
  time. Record them in UTC and show the corresponding Sydney time when
  checking the payout schedule. Seed due and just-before-deadline fixtures
  using the referenced local verifiers. Keep the original business config
  for the boundary checks. Use any shortened window only for a separately
  labelled disposable smoke test with the approved settings restored.
- For each case, record the case ID, build, device or browser, environment,
  fixture alias, observed result, evidence link and **Pass**, **Fail**,
  **Blocked** or **Not run**. On a failure, include the step, expected and
  observed results, and the Jira defect reference. Store provider receipts
  and raw API evidence in restricted QA storage. Redact credentials,
  addresses, contact details, precise locations, card and bank fields, tokens
  and raw provider objects before sharing screenshots or PR evidence.
- Use **Reset password**, sign-out and fixture cleanup procedures from the
  local setup guides as applicable. Cancel uncaptured test holds, stop
  temporary workers and remove the disposable test database after evidence
  is saved.

## Stripe reconciliation for money cases

Compare **integer AUD cents** from the booking's saved price and financial
snapshots with the same synthetic payment or payout in the Stripe sandbox.
Use the platform account for the charge and transfer. Switch to the linked
test connected account for the bank payout. Match references privately to
avoid comparing two different test bookings.

| Operation | Dashboard and API figures to record |
| --- | --- |
| Authorisation and capture | In Payments, open the payment and its charge. Record PaymentIntent status, `amount_capturable` and `amount_received`. Record Charge `captured` and `amount_captured` and count successful charges for the intent. Follow the charge's Balance Transaction and record `amount`, `fee`, `net` and `currency`. |
| Refund | In that payment's refund timeline, record each linked refund's status and `amount`, the Charge's cumulative `amount_refunded`, and the charge and refund Balance Transactions' fees and net entries. Count settled refunds only. Use the actual retained processing cost from the entries and the app's reconciliation record. Any absent provider fee evidence requires a pending or incomplete reconciliation result. |
| Transfer and payout | In the platform's Transfers, record the transfer's `amount`, currency and destination account reference. In the connected account's Payouts, record the linked bank payout's `amount`, currency, `status` and `arrival_date`. For failures also check the returned payout balance transaction, if present. Count transfers and payouts by the same obligation or attempt. Use known account references and exclude bank details. |

[PaymentIntent fields](https://docs.stripe.com/api/payment_intents/object) ·
[Charge fields](https://docs.stripe.com/api/charges/object) ·
[Refund fields](https://docs.stripe.com/api/refunds/object) ·
[Balance transaction fields](https://docs.stripe.com/api/balance_transactions/object) ·
[Transfer fields](https://docs.stripe.com/api/transfers/object) ·
[Payout fields](https://docs.stripe.com/api/payouts/object)

## Signup, onboarding and discovery

### ON-01 Customer signup

- **Preconditions.** Loopback development build, fresh customer, local confirmation inbox and a resolvable test address. Also have the release candidate with registration disabled.
- **Steps.** Choose Customer on Create account. Open the privacy notice from the registration screen. Submit details, resend the code, then try an incorrect code and the actual code. Continue once without accepting Terms, then tick and continue. Enter profile details and save the address. Deny location permission once and use address search. Sign out and sign in again. Try opening Create account on the release candidate.
- **Expected.** The privacy notice is available before details are submitted. The wrong code keeps the user out. Terms appear first after authentication and block profile creation until accepted. A saved address completes onboarding. Returning customers land on Discover with their saved address. Manual search works after permission denial. The release candidate blocks new signup while allowing existing users to sign in.
- **Verify.** Compare the mail delivery timestamp and app route. Check the versioned Terms receipt with the server acceptance time and confirm the profile was created once. Verify no auth user was created by the blocked registration. Confirm the saved address belongs only to this account. [Auth](P1-T01.md) · [Customer profile](P1-T04.md) · [Addresses](P1-T05.md)

### ON-02 Barber setup

- **Preconditions.** Fresh barber with a synthetic photo and a launch service.
- **Steps.** Choose Barber, complete the same email and Terms gate, save Profile & travel area and reopen it after signing out. Edit the radius with the slider and set a valid service price. Try a price outside the category bounds. Upload a profile photo, service photo and one gallery image. Return to Identity & payouts.
- **Expected.** Saved steps resume. Out-of-range prices are rejected. Photo changes persist. The barber remains outside paid discovery until eligible in Connect. The public display exposes the approved area and media.
- **Verify.** Compare role and onboarding steps to the server. Inspect the customer-facing photo and gallery projections for private centre and contact data. Check the approved image constraints and the rejected price response. [Barber setup](P1-T06.md) · [Service prices](P1-T11.md) · [Service form](P1-T12.md)

### ON-03 Connect identity and payouts

- **Preconditions.** Barber from ON-02 and the approved QuickTrimr Stripe sandbox. Use a synthetic connected account.
- **Steps.** Open Identity & payouts during onboarding. Follow the actual hosted Stripe flow using test identity and payout values. Exit once before eligibility, restart the link and finish. Return to QuickTrimr and refresh status. Test a known restricted fixture afterward.
- **Expected.** Initial and restricted states block paid requests and discovery. A verified account can finish onboarding once profile and service setup are complete. Further Stripe restrictions block new paid requests while signed-in settings stay accessible.
- **Verify.** In Stripe Connect, check the test account linkage, required capabilities, `charges_enabled` and `payouts_enabled`. Compare to QuickTrimr's recorded status and try a customer request before and after eligibility. Record the callback result and use the existing bank-update test procedure if relevant. [Connect flow](P1-T08.md) · [Verification status](P1-T10.md)

### DISC-01 Discover and selection

- **Preconditions.** Customer A with two saved synthetic addresses. Include eligible and restricted barbers and at least one rated public profile.
- **Steps.** Switch the Discover address, search by barber name and service, apply a service tile and switch When between Now and Later. Open the matching public profile and choose a service there. Try a search with no matches and recover by changing or clearing it.
- **Expected.** Coverage and mode determine eligibility. Search and filters return the intended service and barber. Restricted Connect accounts cannot receive paid requests. Rated and nearby sections use their existing ordering. A search filter does not make the booking choice for the customer.
- **Verify.** Use app results and the raw owner-scoped discovery response. Inspect returned profile and gallery fields. Compare server results across address and mode switches using the same fixtures. [Discovery](P2-T06.md) · [Public barber profile](P2-T08.md)

## Requests and payments

### NOW-01 Available Now journey

- **Preconditions.** Customer A with a covered test address, eligible Barber A with no active immediate job, test payment enabled.
- **Steps.** Start an Available Now session from the barber home screen, set radius and end time, and find the barber under Discover's Now option. Select a service, submit the request with a sandbox card, open the barber inbox and slide to accept. Mark On the way, Arrived, then finish with COMP-01. End Available Now and refresh discovery.
- **Expected.** Only a live covering session can receive the request. Acceptance enters pending payment until verified capture. The app shows the paid booking and valid travel statuses afterward. Stopping the session removes future Now availability.
- **Verify.** Inspect session state, request history, booking history and the paired inbox and booking screens. Verify hold and capture with PAY-01. Confirm that the booking persists when the session stops. [Available Now](P2-T02-available-now-toggle.md) · [Barber inbox](P2-T11.md)

### SCH-01 Scheduled journey

- **Preconditions.** Eligible barber with Scheduled coverage and no Available Now session. Customer has a covered address and test payment enabled.
- **Steps.** Pick Later and a service. Try a past date, an invalid time or a stale slot, then pick a server-eligible date and time. Review the local time and service amount, submit and authorise. Accept on the barber account, then check both bookings lists and open the detail. Exercise the scheduled travel window when eligible.
- **Expected.** Invalid slots are rejected server-side. The accepted slot matches the customer's selection in both views. Scheduled booking succeeds independently of Available Now activation. Verified capture is required for the confirmed state.
- **Verify.** Compare persisted `scheduled_for` with both devices' local display, booking history and PAY-01 figures. Recheck privacy before active travel and use CAN-02 or COMP-03 on a separate booking. [Scheduling](P2-T09.md) · [Customer booking](P4-T01.md) · [Barber booking](P4-T02.md)

### REQ-01 Decline

- **Preconditions.** Own barber and unrelated barber signed in. A pending, authorised request has time remaining.
- **Steps.** Open the request on the unrelated barber and try the normal detail/action API. Decline on the owner with an approved reason, then repeat the decline. Inspect the customer's notification and request.
- **Expected.** Only the assigned barber can decline. One decline persists; any internal reason stays in audit. The original authorisation is released and no booked service or earned amount is created.
- **Verify.** Check server status and audit, owner inbox and customer inbox. In Stripe compare PaymentIntent status and received/capturable amounts after the release. Confirm zero captured cents and no Refund object. [Decline](P2-T13.md) · [Payment lifecycle](P3-T06.md)

### REQ-02 Expiry

- **Preconditions.** Versioned expiry and payment jobs active. One pending authorised request of each booking type. Record their saved `expires_at`.
- **Steps.** Leave the request untouched, background both apps and observe before and at the deadline. Reopen, try accepting the expired request, and compare the inbox and customer notifications. In a disposable run also pause the primary job and allow reconciliation to catch due work.
- **Expected.** The request stays pending before the deadline. Server work expires it at or after the deadline. It stays closed even if a phone is asleep. The hold releases once, with no capture. A missed primary run can be recovered.
- **Verify.** Check the saved server deadline, expiry run, terminal status, audit and release evidence. Stripe shows no captured amount and the original hold cancelled. Hard refresh confirms both apps reflect persisted status. [Expiry worker](P2-T15.md) · [Payment lifecycle](P3-T06.md)

### REQ-03 Accept once

- **Preconditions.** Pending authorised request. Open it on two sessions for the same barber. For Now, include another eligible pending immediate request to exercise the active-job guard.
- **Steps.** Drag the arrow partly and release, then accept in both sessions with overlapping requests. Attempt another concurrent immediate acceptance. For Scheduled, confirm valid unrelated pending slots remain open after one acceptance.
- **Expected.** A partial drag has no effect. Exactly one acceptance wins the same request and the active-job constraint prevents a second immediate job. Both clients reconcile their visible request state with the durable outcome.
- **Verify.** Check one accepted request, one booking, one acceptance audit and one amount captured for the winning intent. Compare affected sibling requests and releases. Reuse the concurrent API proof for overlap evidence. [Acceptance](P2-T12.md)

### PAY-01 Authorisation and capture

- **Preconditions.** Clean sandbox booking, successful sandbox card and a known snapshotted service price.
- **Steps.** Submit and stop before acceptance. Inspect the payment. Accept and observe the pending-payment state until verified capture. Repeat delivery of the existing capture request or its verified webhook using the isolated verifier.
- **Expected.** The hold covers the snapshot and has zero received cents before acceptance. Only one captured outcome confirms the booking. Duplicate processing leaves the same capture and earning.
- **Verify.** On the PaymentIntent compare `requires_capture` and the capturable snapshot before acceptance, then `succeeded` and received/captured cents afterward. Count one successful Charge. Reconcile its associated Balance Transaction fee and net against the stored fee and snapshots. Match one paid history transition and original earning. [Authorisation](P3-T01.md) · [Capture](P3-T02.md) · [Replay and recovery](P3-T06.md)

### PAY-02 Capture failure and recovery

- **Preconditions.** Valid test authorisation. Use the existing capture verifier on a disposable backend and configure its confirmed provider-boundary failure. Open both participants' booking screens.
- **Steps.** Accept, let the selected fixture return the simulated capture failure, then inspect both screens and audit. Retry with the owning customer's recovery action, verify the replacement, and repeat its capture. Also check a separate recovery-window expiry in the verifier.
- **Expected.** Payment records `capture_failed` and the booking remains `accepted_pending_payment`. Both parties see the committed failure. The earning does not release. Eligible recovery uses the original booking and price. An exhausted unpaid recovery closes without a refund or a barber offence.
- **Verify.** Record the simulated response and DB outcome. On Stripe check zero received/captured cents for the original intent at failure and cancellation of its hold during recovery. Compare one captured replacement to the saved snapshot and record one paid history entry. Use the injected failure proof rather than a test card rejection. [Failure and recovery proof](P3-T06.md) · [Existing verifier](../../scripts/stripe/verify-payment-capture.mjs)

## Cancellation and refund cases

Each captured case uses a separate $45.03 fixture. Let `F` be the **actual**
retained processing fee in cents. For a captured cancellation with service
price `S`, verify

```text
client refund + barber inconvenience + QuickTrimr after processing + F = S
retained commission = 0
QuickTrimr after processing = -F
```

Read the stored cancellation terms and server time. Expected cents below use
the approved snapshot of 75% for late Scheduled and 50% for accepted Available
Now. Apply `ceil(S × refund percentage / 100)` to the refund only. The
inconvenience amount is the exact remainder. Use the existing controlled-time
fixtures for the exact Scheduled boundary, including one millisecond on each
side. [Cancellation rules](P3-T07.md) ·
[Server fixture and sandbox reconciliation](../../scripts/stripe/verify-booking-cancellations.mjs)

### CAN-01 Client cancels before acceptance

- **Preconditions.** Pending, authorised request on each booking type.
- **Steps.** Read the preview, cancel as the owning client, refresh the barber inbox and repeat the same cancellation.
- **Expected.** The request closes with no capture, no settled refund, no earning and no barber offence.
- **Verify.** Stripe PaymentIntent is cancelled with zero received/capturable cents. The payment has no captured Charge and no linked refund. Check history, audit and cancellation replay.

### CAN-02 Early Scheduled cancellation

- **Preconditions.** Paid Scheduled fixtures. The server cancellation time is strictly more than the snapshotted window before the appointment.
- **Steps.** Test customer and barber on independent fixtures, including one millisecond before the late window opens. Inspect the preview and confirm.
- **Expected.** Each client gets a full 4,503-cent refund. Barber entitlement and commission are zero. Early barber cancellation records no offence. Booking stays cancelled and its earning is reversed.
- **Verify.** Stripe Charge captured 4,503 and cumulative settled refund 4,503. Balance Transactions show the actual retained fee, so platform position is `-F`. Compare preview, audit and reversed earning.

### CAN-03 Late client cancellation

- **Preconditions.** Paid Scheduled and Available Now fixtures. Scheduled uses equality at the saved cut-off (currently 12 hours before the appointment) and one millisecond inside it.
- **Steps.** Review and confirm each case as Customer A. Observe pending refund, settled refund and a deliberately failed or uncertain provider result in the existing verifier. Replay confirmation and try a normal payout cut-off after settling.
- **Expected.** Scheduled refunds 3,378 cents and leaves 1,125 cents for inconvenience. Available Now refunds 2,252 cents and leaves 2,251 cents. The same adjusted earning stays pending during uncertain or failed refunds and while a dispute is open. It becomes normally payout-eligible after verified refund success with no dispute. Booking stays cancelled.
- **Verify.** Stripe Charge captured 4,503 and has one settled refund for the expected amount. Record actual retained `F`, zero commission and `-F` platform position. Match the original earning ID, original snapshot, adjusted amount and one payout item when eligible. Confirm zero additional service earning and no completion history used to release it.

### CAN-04 Barber cancels inside window

- **Preconditions.** Paid Scheduled at the late boundary and paid Available Now. Record existing reliability and payout state.
- **Steps.** Read the financial and standing preview, cancel as the assigned barber, wait for verified refund and repeat the operation.
- **Expected.** Each customer receives 4,503 cents. No barber entitlement remains. One qualifying reliability offence and one refund persist per booking. Cancellation status is retained.
- **Verify.** Check the same captured and refunded cents, actual retained `F`, `-F` platform position and reversed earning. Inspect reliability and audit by booking. Compare against CAN-02's no-offence control.

## Completion and disputes

### COMP-01 Customer confirms

- **Preconditions.** Eligible paid booking with no open dispute. Use two fixtures for customer-first and post-barber confirmation.
- **Steps.** Confirm completion first as Customer A on one booking. On the other, Barber A marks complete, then Customer A confirms strictly before the stored deadline. Tap confirm again.
- **Expected.** The customer-first path completes immediately. The other path shows the response window and completes once confirmed. Each original pending earning becomes available once.
- **Verify.** Compare app confirmation, status history actor, verified capture and one earning release audit. In Stripe match the captured amount to the payment snapshot and verify completion itself has no additional charge, refund, transfer or payout. [Customer completion](P4-T09.md)

### COMP-02 Barber timeout

- **Preconditions.** Paid booking and active worker. Barber completed it and the server persisted `client_respond_by`.
- **Steps.** Leave the customer app backgrounded. Observe just before the deadline and at or after it using the controlled due fixture. Reopen the app. Repeat the due call and test a separate disputed booking.
- **Expected.** No release before the deadline. At or after it, the still-eligible booking completes without the customer, once. The disputed booking stays held.
- **Verify.** Compare persisted deadline, system history, original earning release and audit. Verify the capture receipt in Stripe and confirm auto-completion does not create a second charge or a transfer. [Auto-completion proof](P4-T11.md)

### COMP-03 Neither acts, final prompt first

- **Preconditions.** Separate paid Now and Scheduled bookings. Verified capture time for Now and saved appointment for Scheduled. Versioned worker and reconciliation active.
- **Steps.** Take no completion action. Inspect just before the warning is due and at publication. Check the owner booking and notification intent. At the saved final deadline, let the automatic pass run. Repeat with missing publication evidence, a late recovered warning and a dispute before cutoff.
- **Expected.** The final prompt is visible and durable before any release. The full configured response window begins at actual publication, even when late. Without the matching publication event or with an open dispute, no automatic release. The successful case completes at or after its saved final deadline once.
- **Verify.** Record anchor, due time, actual warning publication, saved deadline, completion timestamp and earning release in order. Check one prompt intent and system audit. Compare existing capture in Stripe and no new payment or payout. Confirm the app shows the warning and then Completed. [Worker setup and proof](P4-T11.md)

### DISP-01 Report an issue

- **Preconditions.** Paid booking in a customer response window, with an unreleased earning.
- **Steps.** Open Report an issue from the owning booking and from a direct link. Submit a valid category and synthetic description before cutoff. Repeat the submission, then attempt another customer's booking and a separate expired window. Open the case as active admin.
- **Expected.** The owner submits one dispute during the window. Earning stays pending and the completion worker does not release it. The wrong owner and closed window cannot submit. Admin queue and detail contain their approved fields only.
- **Verify.** Check saved dispute, booking history, hold and one audit event. Compare captured amount in Stripe and confirm submission caused no refund, transfer or payout. [Client dispute](P4-T13.md) · [Admin creation](P4-T12.md) · [Admin case view](P5-T06.md)

### DISP-02 Admin settlement and refunds

- **Preconditions.** Active dashboard admin. Separate captured cases for full, partial, barber-paid and operational outcomes, plus an eligible non-disputed completed booking and a failed cancellation refund.
- **Steps.** Resolve each dispute using an explicit reason and the required financial decision. Submit a standalone partial and then full remaining refund on an eligible completed booking. Test replacement of a confirmed failed cancellation obligation, over-refund, an in-flight or queued earning, and a duplicate confirmation. Simulate provider uncertainty using the existing verifier.
- **Expected.** Full refund reverses the earning. Partial resolution adjusts the eligible original earning and retains only the proportional service commission. Barber-paid preserves the original split where eligible. Operational closure records the selected allocation and stays ineligible for reviews. Pending provider results keep the case active and earning on hold. Cancellation replacement preserves cancelled status, zero commission and original obligation.
- **Verify.** In Stripe verify captured cents, each settled refund amount, cumulative `amount_refunded`, and retained fee from the Balance Transactions. For the KB's 4,500-cent capture and 2,000-cent service refund example, compare 2,000-cent barber entitlement, 500-cent commission before actual processing cost, and 2,000-cent client refund. Reconcile the app's durable outcome and timestamp, one refund per authorised operation, holds and audit reasons. [Admin refunds and sandbox proof](P5-T07.md) · [Operator workflow](P5-T08.md)

## Payouts

### OUT-01 Weekly cut-off and success

- **Preconditions.** Disposable worker and approved Stripe sandbox. Use eligible Connect accounts with settled test funds. Seed earnings just before, exactly at and just after the Monday cut-off, including a one-cent eligible amount. Add another barber with an open dispute or missing payout eligibility. Keep a disputed fixture separate from the account hold control.
- **Steps.** Run the scheduled period and rerun it after the cut-off. Repeat a payout call and replay the verified provider event. Compare the scheduled UTC instant on both sides of Sydney daylight saving. Open the barber balance and the admin batch and item detail.
- **Expected.** The global batch freezes the scheduled 10:00 am Sydney cut-off. Only eligible amounts strictly before it join, grouped by barber. Ineligible amounts stay out and any account block shows its reason. Transfer success and a pending bank payout leave earnings queued. Stripe-confirmed bank payment settles only the mapped earnings.
- **Verify.** Match the frozen period and sum of queued cents to the platform Transfer amount and the linked connected account Payout amount. Compare amount, destination alias, status and `arrival_date` when provided. Check one funding transfer and one successful payout per obligation. The UI distinguishes QuickTrimr balance, processing date and estimated bank arrival. Compare actual fees separately. [Cut-off fixtures](P3-T10.md) · [Stripe and scheduling checks](P3-T11.md)

### OUT-02 Failed payout and recovery

- **Preconditions.** Separate sandbox barbers for paid and failed items in one test batch. Use an approved test failure fixture and existing payout runbook.
- **Steps.** Observe the isolated failed bank payout alongside the paid one. Replay worker and event deliveries before reconciliation. Compare the hold and next action as barber and admin. In a fresh eligible weekly period, verify a Stripe-confirmed correction and returned funds, then retry the original obligation. Exercise uncertain outcomes and late failure through the linked local verifier.
- **Expected.** Paid items stay paid. The affected item retains its queued entitlement and shows the failure or hold. Retry occurs on the eligible weekly run after the provider facts allow it. A replacement uses the original funding transfer and failed payout history. A late failure preserves previous audit records.
- **Verify.** Match Stripe Balance Transactions for the returned funds, original Transfer amount and original and replacement Payout amounts and statuses. Confirm one successful bank payment of the original cents, linked to the same item. Check the action-required notice, hold age, safe audit and no manual payout control. [Failure and replacement evidence](P3-T11.md) · [Admin payout records](P5-T10.md)

## Travel and notifications

### ETA-01 Consent and fresh ETA

- **Preconditions.** Paid active booking within its travel window. Two connected physical test phones, safe public route, a consenting tester and test Routes configuration.
- **Steps.** As the assigned barber, mark On the way and grant location access at point of use. Leave the active screen foregrounded while the barber travels safely. Look before and after the configured refresh interval. Mark Arrived and reopen both views.
- **Expected.** The client can see On the way independently of ETA. A fresh sample drives a server estimate, rounded up to whole minutes, with calculation time and Google Maps attribution. Refresh respects `CFG-ETA-REFRESH-MIN`. Arrival ends live ETA and hides its display.
- **Verify.** Compare both views and the server's attempt timestamps. Verify an early refresh makes no new Routes call. Inspect the private transport for estimate and timing fields only. Verify no precise origin, route, moving marker or persisted estimate. [Barber refresh](P4-T05.md) · [Client view](P4-T06.md) · [Arrival](P4-T07.md)

### ETA-02 Permission denial and unavailable

- **Preconditions.** Separate eligible paid bookings and an OS location permission that can be reset. One other customer and one other barber are signed in.
- **Steps.** Deny permission on first use. Repeat with revocation after an estimate, disconnect or background a phone, and simulate a failed Routes response. Try the booking read and private channel as each other user. Exercise closed and disputed states.
- **Expected.** On the way persists while ETA is unavailable. No location is collected after denial or while ineligible. Foreground return waits for a fresh delivery. Closed states end ETA. Only the assigned parties can receive the relevant views or signals.
- **Verify.** Confirm no stale estimate after reconnection or a provider failure. Inspect attempt metadata, raw role denials and absence of replayed messages and location values. [Consent and stop conditions](P4-T05.md) · [Direct Realtime checks](P4-T06.md)

### NOTIF-01 Locked-phone delivery and routing

- **Preconditions.** One signed candidate on a physical iPhone and one on physical Android with development push credentials. Allow notifications on two test recipients and prepare a permission-denied control.
- **Steps.** Sign in, lock the phones and transition owned bookings through request received, accepted, declined, expired, cancelled, on the way, barber completion prompt, final warning, dispute opened and resolved, review prompt, and payout or balance change using separate fixtures. Tap each actionable notification. Repeat a representative transition with the app open. Test after signing out or denying permission. Compare in-app history and date sections.
- **Expected.** Each supported event reaches the correct recipient once and opens the intended authorized screen. Foreground history refreshes without requiring an app restart. A denied permission does not break booking or in-app inbox use. Lock-screen text stays generic. A revoked session or other account cannot read the booking via a notification link.
- **Verify.** Record each physical device and OS, receipt, successful foreground update and link result. Compare the durable event and dispatch receipts. Verify payloads omit address, card or contact details. Fresh ETA appears only in the booking. [Push setup and platform evidence](P6-T01.md) · [Booking inbox and delivery](P6-T02.md)

## Reviews

### REV-01 Submit and publish

- **Preconditions.** Separate owned completed bookings and eligible admin resolutions within the configured review window. Also prepare another customer's booking, an expired window, a full refund and operational closure.
- **Steps.** Select 4.5 stars and submit text with photos up to the configured limit. Submit rating-only from a second booking. Check a duplicate, unsupported rating and the ineligible fixtures. Open the public profile as Customer B.
- **Expected.** The owner can submit once per eligible booking. Shows the selected half-star rating. By default the card is anonymous. Reviews that are ineligible or rejected do not affect the aggregate.
- **Verify.** Compare the rating, trimmed text and approved media with the visible newest-first feed and the rating count/mean in public profile and Discover. Test equality at the review deadline from the server. Raw cards omit private identifiers and booking fields. [Creation and aggregate](P4-T14.md) · [Client form and profile](P4-T15.md)

### REV-02 Identity, media and moderation

- **Preconditions.** A visible review with photos, a profile with an avatar and an active dashboard admin.
- **Steps.** Opt in on the saved review. Confirm as a signed-in customer. Return to anonymous and reload. Opt in again and then hide and restore as admin after previewing the aggregate and supplying a reason. Confirm another user cannot alter the publication setting.
- **Expected.** Opt-in shows first name, last initial and a copy of the profile photo if one was provided. Returning to anonymous removes identity. Hiding removes the card, its photos and its aggregate contribution. Restoring returns the approved content. Existing media links expire under the configured lifetime.
- **Verify.** Compare author and public projections before and after each change. Check the hidden review never obtains a fresh public media URL. Match the preview and resulting rank, count and mean and one reasoned audit row for each actual visibility change. [Moderation](P5-T12.md)

## Dashboard operations and API access control

Before each case, prepare a populated owner or admin control. Perform the operation once through
the normal application as the authorised actor. Then repeat each read or action directly at the
API, using the same resource and a valid request shape, while signed in as Customer B, Barber B,
an account without a marketplace profile, or signed out. For dashboard-only reads and actions also
use an admin session that has never been opened or has been closed, expired or revoked. Keep
application users separate from the setup session used to inspect database state.

Use the RPCs and Edge Functions exercised by the linked verifiers. Send authenticated requests
with the actual wrong actor's test access token. Reuse the correctly shaped request captured from
the matching version of the app or documented test. Retain a redacted status and response for
each role. A malformed request alone does not establish an authorisation denial. Check raw
responses for protected fields and sentinels. A denied mutation must leave financial records,
visibility, history and the subject unchanged. For a filtered read compare the result with a known
missing ID and confirm the populated authorised control returns the record.

### ADM-01 Auth, overview and notices

- **Preconditions.** Active admin, inactive/revoked admin sessions, wrong roles and populated analytics and notices.
- **Steps.** Sign in, check session, open the overview, dispute and payout notice surfaces, sign out and retry the protected reads. Call the session gate, analytics and each notice RPC directly as the denied actors.
- **Expected.** Only a verified active dashboard session sees admin projections. Wrong roles return denial or the documented forbidden/expired state.
- **Verify.** Compare raw response and browser routes. No protected data can be fetched before the gate or after session expiry. [Dashboard auth verifier](P0-T16.md) · [Overview](P5-T01.md) · [Admin notices](P6-T02.md)

### ADM-02 Customers and barbers

- **Preconditions.** Both directories populated with paginated and missing records. Include a barber with a Connect requirement and a reliability event.
- **Steps.** Search, filter, page and open both record types and their histories. Call each list and detail RPC as the wrong roles.
- **Expected.** Only active admin sees the allowed projections. Histories are bounded and directories read-only.
- **Verify.** Inspect the raw fields, page boundaries and safe audit. Private addresses, identity documents and bank fields remain withheld. [Customers](P5-T02.md) · [Barbers](P5-T03.md)

### ADM-03 Booking detail and override

- **Preconditions.** Bookings at eligible and ineligible transitions with payment snapshots and history.
- **Steps.** Filter and page bookings, open detail, check cancellation impact. Complete once as admin after the barber-completed response deadline and once after the durable final-prompt response deadline. Supply a reason for each. Try an early override, a duplicate and stale confirmation. Call list, detail, impact and override RPCs as the denied roles.
- **Expected.** Admin sees approved state and history. Each eligible override completes the booking once and releases only its existing earning. A conflicting or denied request leaves the booking unchanged.
- **Verify.** Check history and audit reason. Match the original captured amount in Stripe and confirm the override produces no additional Charge, Refund, Transfer or Payout. [Bookings](P5-T04.md) · [Override](P5-T05.md)

### ADM-04 Disputes, resolution and refunds

- **Preconditions.** Open and resolved cases and bookings prepared for DISP-01 and DISP-02.
- **Steps.** Open an allowed admin dispute. List, filter and view cases, then resolve one with the required reason. Use the standalone refund screen. Make the same calls directly as wrong roles, including direct financial claim and finalise RPCs. For dispute creation use someone else's booking when acting as a customer.
- **Expected.** Only admin can list, read or resolve someone else's dispute or authorise an admin refund. Only the approved worker path can claim or finalise provider work.
- **Verify.** Compare raw responses, audit and unchanged forbidden-case records. Reconcile successful authorisations to the exact refund cents and receipts in DISP-02. [Creation](P4-T12.md) · [Cases](P5-T06.md) · [Settlement and refund](P5-T07.md) · [Workflows](P5-T08.md)

### ADM-05 Payments, earnings and payouts

- **Preconditions.** Populated payments, refund, earning, batch, item and attention projections from money cases.
- **Steps.** Open, page and filter the finance and payout screens. Open each record type, including linked refunds and held items. Try each detail kind, list and attention RPC as wrong roles. Call queue and processing functions as ordinary user roles.
- **Expected.** Admin views are audited and read-only aside from the separately allowed refund workflow. Queueing and bank processing require the authorized worker.
- **Verify.** Compare stored gross, refund and net amounts and separate transfer and bank-payout states to provider figures in PAY-01, DISP-02 and OUT-01. Confirm neither forbidden call creates a batch or payment. [Payout statuses](P3-T09.md) · [Admin payments and earnings](P5-T09.md) · [Admin payouts](P5-T10.md)

### ADM-06 Service category operations

- **Preconditions.** Active category with an in-range barber price and one archived service.
- **Steps.** List and open category, create, edit price range/order and preview archive impact. Try narrowing beyond an active price, then archive through the valid flow. Call reads, impact and all three operations as denied roles.
- **Expected.** Category changes are allowed only for authorized admins. Active prices block invalid bounds. Archived category stops new use and retains booking snapshots.
- **Verify.** Compare catalogue, discovery, old snapshot and audit after a valid mutation and after each denial. [Category verifier](P5-T11.md)

### ADM-07 Review moderation

- **Preconditions.** Visible and hidden reviews and another review able to change the public average concurrently.
- **Steps.** List reviews and preview hide or restore. Supply a reason, change the aggregate before one confirmation and refresh the preview. Perform both directions and repeat. Directly call list, preview, confirm and the legacy visibility operation as the wrong roles.
- **Expected.** Stale confirmation requires a new preview. Confirmed actual change updates the public aggregate once and appends one audit.
- **Verify.** Compare raw role responses, visible review and aggregate per REV-02. Check for no write on stale, denied or no-op confirmation. [Review moderation verifier](P5-T12.md)

### ADM-08 Reliability

- **Preconditions.** Test barbers with reliability events and different allowed states, one with suspension evidence.
- **Steps.** Read context and history. Use authorized actions to adjust, suspend, correct a supported offence or reinstate on fixtures where allowed. Try a missing reason and a stale state. Call the context RPC, admin transition, alias and direct transition RPC as wrong roles.
- **Expected.** Only verified admin can apply the allowed changes. Effective eligibility matches the recorded state. Corrections append evidence.
- **Verify.** Compare raw denials, original and appended events, unchanged financial records and Discover eligibility in both booking modes. [Reliability controls](P5-T13.md)

## Cross-account reads

Use the same direct API procedure with a populated authorized control.

### ACL-01 Direct profile, address and discovery reads

- **Preconditions.** Two customers with distinct saved addresses. Two barbers with active service and availability data. Private avatar and public gallery/service fixtures.
- **Steps.** Query profiles, client addresses, services, availability and owner gallery/asset reads as the other owner and opposite role. Try Customer A's saved address ID in discovery as Customer B. Use each private object path directly under another login. Compare owner and approved public profile and discovery reads.
- **Expected.** RLS and server projections deny private rows and asset bytes. Public profile/discovery show only approved profile, gallery, service, review and approximate area fields.
- **Verify.** Inspect rows, signed URL issuance and responses for the saved address, exact locations, avatar, internal requirements and IDs. Use a missing asset as control. Public signed links are short-lived bearer URLs and their issuance is gated. [Customer profiles](P1-T04.md) · [Addresses](P1-T05.md) · [Barber profiles](P1-T06.md) · [Discovery](P2-T04.md)

### ACL-02 Booking, contact and inbox reads

- **Preconditions.** Known requests and bookings with unique synthetic address, unit, phone and access notes. Include pending, accepted awaiting payment, eligible active, future Scheduled, disputed and terminal fixtures.
- **Steps.** Read request detail, inbox, customer and barber list/detail, notifications and direct table projections as owners and non-participants. Attempt each party's private booking channel as the other user of that same role. Read as the assigned barber before, during and after permitted contact access.
- **Expected.** Filtered lists omit someone else's records. Foreign detail and unknown detail reveal no record. Even the assigned barber receives full contact only for an eligible active booking.
- **Verify.** Assert on raw fields, paid-status controls and transport. Check no address/phone in request inbox, ineligible and completed/cancelled reads or user-facing notification payloads. [Request inbox](P2-T11.md) · [Customer bookings](P4-T01.md) · [Barber contacts and Realtime](P4-T02.md) · [Updates](P6-T02.md)

### ACL-03 Financial, review and dispute reads

- **Preconditions.** Populated booking payment, earning, payout/hold, dispute and review for a known owner. Author opt-in enabled on one visible review.
- **Steps.** Call direct payment view, barber earning, payout list/detail, dispute and review ownership reads with foreign IDs. Query audit/history tables with client sessions. Try consent-state and review upload paths under the other account. Open the approved published review feed as a permitted customer.
- **Expected.** Payment, earning and payout records are scoped to their owners. Cross-user details, review consent and draft media stay private. Approved review cards stay visible without private identifiers.
- **Verify.** Compare raw responses against the owner controls and missing IDs. Inspect denials for worker/admin service-only data and media origins. Verify no unauthorized workflow changes. [Client payments](P3-T06.md) · [Earnings](P3-T08.md) · [Payouts](P3-T09.md) · [Disputes](P4-T13.md) · [Reviews](P4-T15.md)

## Release regression subset

Run this subset for every release candidate and attach the case-level results to the
production release checklist (P6-T11). A failed, blocked or unrun check stays visible with
its owner and supporting evidence. Run the full plan on the first release candidate and
re-run related cases when a change touches their flow. When only an automated or isolated
sub-check ran, record that result alongside the manual step it supports.

| Area | Required cases for each release |
| --- | --- |
| Onboarding and discovery | ON-01 through ON-03 and DISC-01 |
| Booking and capture | NOW-01, SCH-01, REQ-01 through REQ-03 and PAY-01 through PAY-02 |
| Cancellation | CAN-01 through CAN-04, including both late splits and the exact Scheduled boundary |
| Completion, disputes and payouts | COMP-01 through COMP-03, DISP-01 through DISP-02 and OUT-01 through OUT-02 |
| Phone experience and reviews | ETA-01 through ETA-02, NOTIF-01 and REV-01. Run REV-02 when review, profile or moderation behavior changes. |
| Access control | ACL-01 through ACL-03 and the direct API portions of ADM-01 through ADM-08. Run the full dashboard walkthrough for a changed dashboard area. |

## Deliberately manual checks

- **Stripe-hosted Connect onboarding.** A tester sees the current hosted verification and
  bank setup using Stripe test data, returns to QuickTrimr and compares provider eligibility
  with what the barber can do. A backend status fixture only proves the app's response to
  that status.
- **Locked-phone push.** A physical-device check covers OS permissions, lock-screen
  presentation, tap routing and foreground recovery. A delivery receipt provides separate
  evidence that Expo accepted or delivered the message to the platform service.
- **Live travel and location permission.** A consenting tester follows a public route and
  can observe permission prompts, loss of foreground, poor connectivity and the way ETA
  clears between estimates. Synthetic location samples test routing rules without proving
  device and human behavior.
- **Provider reconciliation and human review.** The tester matches the app's money labels
  against the correct Stripe account, amounts, status and cost entries. Read the disclosure,
  cancellation, dispute and payout copy on device and make sure the amount and next action
  are clear on a small screen.

Use the linked verifiers for deterministic boundaries, authorisation, concurrency, retries,
provider simulation and worker timing. Run them alongside the relevant manual cases. The
consolidated backend and mobile suites are separate Phase 6 tickets, P6-T07 and P6-T08.
