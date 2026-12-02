# Booking auto-completion

P4-T11 uses the saved response deadline for barber completion and the final prompt,
and a separate deadline for publishing the warning. The warning is due six hours
after the Scheduled appointment or verified Available Now capture. It commits an
owner-visible status and the matching response deadline and notification event
together. Automatic completion after the final prompt requires the matching event
and system history. Completion and earning release use the existing atomic write.

## Install and verify

Apply migrations, then install the two named pg_cron jobs using the operator
connection to the intended database. For the local test stack, use:

```sh
docker exec -i supabase_db_quicktrimr_completion_test psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < supabase/operations/booking-auto-completion.sql
```

The installer reads the approved primary and reconciliation cadence from platform
config. Rerun it after a cadence change. Both jobs share one execution slot and a
combined limit of 500 bookings per pass across all due stages. Reconciliation also
looks for bookings missing timing evidence. It repairs a missing warning deadline
from the accepted request and verified capture. If the evidence is unavailable,
leave the earning pending and investigate the reported failure. Never backdate
the final response deadline or synthesize proof of a previously published prompt.

The three protected Edge Functions implement the same transitions for a specific
booking. Each accepts a booking ID and requires a verified service role. Cron runs
in Postgres without an HTTP request. Stripe is outside this flow.

## Monitor and recover

Run the monitor in a process independent of pg_cron. The approved test receiver
uses loopback and receives only aggregate reasons:

```sh
node scripts/auto-completion/monitor.mjs "$test_root" http://127.0.0.1:PORT
```

The monitor polls at the configured interval and reports a failed run, stale
primary heartbeat, overdue stage, or database connection failure. Use the
operator query `select private.booking_auto_completion_health();` to inspect the
latest primary run, last failure and oldest outstanding deadline. Reconciliation
prunes owned operational records after the configured 30 days. It preserves
booking history, audit logs and notification intents.

After restoring a stopped schedule, check that due work is caught up and the
monitor reports recovery. A delayed warning starts a full window at publication.
A transaction interrupted before commit leaves the same work discoverable.
An event with no matching saved deadline or system history cannot authorize
automatic release. Investigate those records before taking corrective action.

P6-T02 consumes `private.booking_final_prompt_events` after commit using the
booking ID as the event identity. Push delivery happens independently of the
in-app publication and response window.
