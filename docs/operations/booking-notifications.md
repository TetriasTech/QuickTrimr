# Booking push delivery

The booking transaction writes the notification intent. A single `pg_cron`
schedule wakes the service-role worker every 10 seconds. Each pass expands due
intents, checks eligibility and current registration revisions, and submits up
to 100 device notifications. The worker also checks due Expo receipts. The
authoritative booking deadline limits time-sensitive delivery, including the
barber's incoming request and the client's completion response window.

## Install and monitor

Deploy the migrations and the `process-booking-notifications` Edge Function
before installing the schedule. As the database operator, configure these
project-specific Vault entries using a private prompt or the project's secret
management workflow.

- `booking_push_worker_url` holds the project's Edge Function URL ending in
  `/functions/v1/process-booking-notifications`.
- `booking_push_worker_jwt` holds that project's service JWT.

Apply [the schedule installer](../../supabase/operations/booking-notifications.sql)
as the database operator. It reads the cadence from platform config. If Expo
push access-token protection is enabled, set
`QUICKTRIMR_EXPO_PUSH_ACCESS_TOKEN` in the Edge Function's secret storage.

Poll `select private.booking_push_health();` from monitoring infrastructure
independent of the database scheduler. Send aggregate failure, stale-heartbeat
and overdue-work alerts without user IDs, booking IDs, registration tokens or
provider payloads. The [local monitor](../../scripts/booking-notifications/monitor.mjs)
reproduces the health checks in the disposable verification project. It targets
a loopback receiver. Configure production alert delivery before activating the
schedule there.

## Interpret and recover

- A due intent survives an interrupted worker. Restart the schedule and verify
  that the backlog clears. Pending deliveries recheck the registration during
  each attempt.
- A submission accepted by Expo becomes receipt work. A successful receipt
  means FCM or APNs accepted the handoff. It cannot prove the person saw an alert.
- A confirmed transient rejection retries within the event deadline. An
  interrupted submission after the send was prepared, or an Expo request whose
  outcome is unknown, is recorded as `unknown`. Investigate it and the latest
  health status. A blind resend can duplicate an alert.
- `DeviceNotRegistered` invalidates only the registration revision that was
  used. A replacement registration survives a delayed provider result.
- The admin dashboard shows the latest active dispute and latest recorded
  payout alert. Review the existing payout attention queue for the live
  corrective actions. In-app booking status and earning release remain
  independent of push.
