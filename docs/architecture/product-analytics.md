# Product analytics

P6-T04 sends explicit marketplace events from committed database writes and successful reads.
Mobile, admin and scheduled writes are covered by the same capture module. PostHog delivery runs
after the transaction commits. An unavailable provider cannot change a booking result.

## Event dictionary

`distinct_id` is the verified account UUID for account events and the customer's UUID for
discovery and booking events. This keeps barber, admin and worker actions in the same customer
funnel. No app supplies an analytics identity. `service_category` is the catalogue UUID, and
`booking_type` is the existing `available_now` or `scheduled` value. Omit missing dimensions.

| Event | When it fires | Optional dimensions | Outcome |
| --- | --- | --- | --- |
| `signup_completed` | First marketplace profile is created after the verified account passes signup gates. | — | — |
| `onboarding_completed` | Marketplace profile first records completed onboarding. | — | — |
| `search_performed` | Discovery returns a search for a saved address or the first nearby-results page. Empty results count. | `booking_type`, `service_category` | — |
| `barber_viewed` | An eligible barber profile returns successfully on its first services page. | `service_category` | — |
| `request_submitted` | Payment authorisation makes the pending request bookable. | `booking_type`, `service_category` | `submitted` |
| `request_accepted` | The request first commits the accepted outcome. | `booking_type`, `service_category` | `accepted` |
| `request_declined` | The request first commits the declined outcome. | `booking_type`, `service_category` | `declined` |
| `request_expired` | The request expires in the database, including when the app is closed. | `booking_type`, `service_category` | `expired` |
| `payment_captured` | The verified payment capture success event is persisted. | `booking_type`, `service_category` | `captured` |
| `booking_on_the_way` | The booking first records the on-the-way transition. | `booking_type`, `service_category` | `on_the_way` |
| `booking_completed` | The booking first records completion, including an eligible admin override. | `booking_type`, `service_category` | `completed` |
| `booking_disputed` | The booking first records a dispute. | `booking_type`, `service_category` | `disputed` |
| `review_submitted` | The review is inserted for the booking. | `booking_type`, `service_category` | `submitted` |

Outcome is fixed by event type. The capture object is constructed inside the database and sets
`$process_person_profile` and `$geoip_disable` for PostHog. It never forwards request payloads,
URLs, booking IDs, profile data, prices, distance, photos, review text, or Stripe references.

## Isolated development setup

Use an empty project in the customer-owned PostHog account with the project ingestion token
(prefix `phc_`). Pair it with the project's US or EU ingestion host. Turn off autocapture and
session recording. Enable **Discard client IP data** under the project's privacy settings so
PostHog omits the worker's request IP from newly stored events.
[PostHog data storage controls](https://posthog.com/docs/privacy/data-storage)

The deployed apps share the backend capture path. Configure runtime collection in Vault on the
isolated development database with Supabase Vault and `pg_net` enabled. With no entry, all capture
is off. Keep `private`, `vault` and `net` outside the schemas exposed by the app API.

Create the Vault entry `quicktrimr_product_analytics_development` with this JSON shape. Replace the
example ID with the explicitly identified synthetic auth user UUID. To verify signup, add that ID
after creating the auth account and before accepting Terms or creating the marketplace profile.

```json
{
  "environment": "development",
  "host": "https://us.i.posthog.com",
  "projectKey": "phc_ExampleOnly",
  "syntheticAccountIds": ["d8b4fa0a-037c-4772-bb93-51a9715eb51f"]
}
```

Keep the allowlist empty until synthetic accounts are ready. Use only disposable data and inspect
the stored events in PostHog. The project ingestion token is a public ingestion credential.
Project-management credentials are unnecessary. The Vault entry controls capture eligibility;
keep its account list and setup out of public evidence. Real-account collection remains a launch
privacy decision under `RULE-ANALYTICS-DEVELOPMENT`.

Capture is best effort. The database deduplicates booking milestones before queueing. A failed
delivery does not replay the milestone or change its marketplace outcome.

Run the database proof with `node scripts/db/verify-product-analytics.mjs` on the local
QuickTrimr Docker stack. The test replays migrations in a disposable database and inspects the
actual queued request bodies in a transaction that rolls back.

## Staging

Use the `quicktrimr_product_analytics_staging` Vault entry on the verified staging database.
Use the same JSON fields as development with `environment` set to `staging`, the dedicated
staging project's ingestion key and host, and the explicitly approved synthetic user IDs. Apply
the same project privacy settings. The capture function requires exactly one environment entry
and a matching environment label. An absent entry, conflicting development and staging entries,
mislabelled payload or unlisted user disables capture. Verify a resulting stored event and the
absence of records from a second, unlisted synthetic account. See `RULE-ANALYTICS-STAGING`.
