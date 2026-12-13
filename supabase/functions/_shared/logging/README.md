# Edge Function logs

P6-T05 sends one JSON summary per invocation to Supabase's function logs. Filter by
`correlationId` for a synchronous request or by its verified `bookingId`, `requestId`
or `paymentId` for related invocations. `stripeRequestId` prefers the last Stripe
mutation receipt when present. `lastStripeRequestId` identifies a later provider
receipt if it differs. A verified webhook can supply its original API request ID.
Look up those receipts in Stripe Workbench. [Stripe request IDs](https://docs.stripe.com/api/request_ids)

`serveLogged` creates a server UUID at the function boundary. Only the existing
service credential used by synchronous function calls can inherit one. A webhook
or job started separately gets a fresh UUID. `loggedFetch` forwards the UUID on
outbound requests, including Stripe SDK transport. It keeps credentials, domain
identifiers and any logging proof out of the correlation header. Signing and
idempotency in the owning handlers follow their existing rules.

The summary includes the function name, verified actor and role when available,
HTTP status, outcome, duration and counts of failures and warnings. Only
allowlisted diagnostic codes are retained. Arbitrary arguments, errors and
payloads are discarded. The Supabase gateway may reject authentication before an
Edge handler runs.

## State changes

A migration collects changes to booking, request and payment statuses into a
PostgREST receipt. The receipt contains the actual previous and new statuses
and counts repeated transitions in a batch. The database supplies opaque IDs
when they identify a single object. The Edge transport reads the receipt only
after a successful RPC response. Historical records and audit rows stay the
authoritative evidence.

Service-role RPCs can receive a receipt. A user-authenticated RPC requires a
trace proof from the Edge runtime. The runtime fetches the proof key once per
isolate from a service-role-only RPC and keeps it in memory. It attaches the
proof only to the configured Supabase RPC origin. Direct callers without a
valid proof receive the normal RPC response. App responses omit the internal
receipt. The database generates the key during migration.

A failure to obtain logging details leaves the underlying operation available.
Rows in a batch update a bounded summary without emitting individual log lines.
If an unusually large summary exceeds a transport limit, the log indicates
that detail was omitted.

## Verification

Run `node --test supabase/functions/_shared/logging/test/context.test.mjs` for
the logging, transport and privacy tests. The Stripe webhook test suite covers
verified and rejected webhook receipts.

For a live proof, use a disposable local Supabase project named
`quicktrimr_logging_test` on port `61321`. Apply migrations, serve the Edge
Functions with only the Stripe test key and its sandbox account ID, and save
the Edge Runtime console to a private local log. Run
`node --env-file=<test-env> scripts/db/verify-edge-logging.mjs <workdir> <edge-log>`.
The verifier checks the sandbox account, uses Stripe's test card, and covers
acceptance, capture, duplicate capture, admin dispute and the receipt access
boundary.
