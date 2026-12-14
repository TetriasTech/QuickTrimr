# Environment contract — P0-T03 / TRIMR-12

Owner: Tony. Implements `ADR-001`, `ADR-008`, `RULE-PAY-10`, `RULE-ETA-02`.
The templates define names and permitted readers, **not credentials**. Blank values are
intentional. Account provisioning, deployment and monitoring integrations are separate tickets.

## Where your `.env` goes

| File | Reader | Contents |
|---|---|---|
| `apps/mobile/.env.local` | Expo bundler | Only the public mobile template |
| `apps/admin/.env.local` | Next build/dev process | Only the public admin template |
| `supabase/.env.local` | Explicitly selected local Edge Function process | Custom backend values only |
| `scripts/jira/.env` | Jira operator script | Jira values only; your existing file stays here |
| Root `.env.example` | Humans/operator tooling reference | Jira inventory and runtime-owned inputs; not an app config |

Do not put an all-in-one `.env` at the root. Never source a backend/operator file into an app
build. All real env files are git-ignored; only `.env.example` is tracked. Do not force-add them.
Create files only if absent; do not overwrite an existing local configuration:

```sh
test -e apps/mobile/.env.local || cp apps/mobile/.env.example apps/mobile/.env.local
test -e apps/admin/.env.local || cp apps/admin/.env.example apps/admin/.env.local
test -e supabase/.env.local || cp supabase/.env.example supabase/.env.local
test -e scripts/jira/.env || cp scripts/jira/.env.example scripts/jira/.env
```

Current mobile/admin shells and quality checks still need **no credentials**. Future integrations
read a getter only when they actually need its configuration. An unset/blank required value throws
a name-only error, not a silent default or the supplied value. Do not spread or log the accessor.

## Public values: app-specific names, shared validation

Use `mobileEnv` from `apps/mobile/src/lib/env.ts` and `adminEnv` from
`apps/admin/src/lib/env.ts`. No arbitrary-name lookup or private properties are exported.
Validation is pure and reused from `@quicktrimr/validation`; each app explicitly reads its own
static names. App code must use these accessors; ESLint rejects direct reads elsewhere,
environment aliasing/destructuring/spreading and dynamic/computed access. The only current
non-accessor exception is the runner's `CI` flag in the Playwright configuration.

| Public purpose / getter | Mobile variable | Admin variable |
|---|---|---|
| Supabase endpoint / `supabaseUrl` | `EXPO_PUBLIC_SUPABASE_URL` | `NEXT_PUBLIC_SUPABASE_URL` |
| Supabase anon credential / `supabaseAnonKey` | `EXPO_PUBLIC_SUPABASE_ANON_KEY` | `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| Android map rendering / `googleMapsAndroidApiKey` | `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY` | — |
| iOS map rendering / `googleMapsIosApiKey` | `EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY` | — |
| Browser map rendering / `googleMapsApiKey` | — | `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` |
| Stripe payment SDK / `stripePublishableKey` | `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` | — |
| Sentry ingestion / `sentryDsn` | `EXPO_PUBLIC_SENTRY_DSN` | `NEXT_PUBLIC_SENTRY_DSN` |
| Sentry build commit / `buildRevision` | `EXPO_PUBLIC_BUILD_REVISION` | `NEXT_PUBLIC_BUILD_REVISION` |
| Reserved PostHog project ingestion / `posthogKey` | `EXPO_PUBLIC_POSTHOG_KEY` | `NEXT_PUBLIC_POSTHOG_KEY` |
| Reserved PostHog ingestion endpoint / `posthogHost` | `EXPO_PUBLIC_POSTHOG_HOST` | `NEXT_PUBLIC_POSTHOG_HOST` |
| Deployment label / `appEnvironment` | `EXPO_PUBLIC_APP_ENV` | `NEXT_PUBLIC_APP_ENV` |

Supabase anon values are public **because RLS is the access boundary**, not because the key is
hidden. A Sentry ingestion DSN and a PostHog project ingestion key are public, not management
credentials. The Sentry SDKs use the public DSN, deployment label and full Git commit SHA.
See [app error monitoring](#app-error-monitoring) for project and source-map setup.
For EAS builds, use the matching development, preview or production environment from the
[mobile build runbook](../qa/P6-T10.md). A native Maps key is needed for the platform being built.
P6-T04 uses the backend capture path for both apps. Configure its development destination and
synthetic-account allowlist as described in [Product analytics](product-analytics.md).

Expo requires literal `process.env.EXPO_PUBLIC_NAME` access to inline values; destructuring or
bracket lookup will not work. Its public values are readable from the shipped bundle. Load
`.env.local` from the app directory, restart when changing configuration, and do not use
`NODE_ENV` to choose staging versus production. [Expo environment guide](https://docs.expo.dev/guides/environment-variables/)

Next's `NEXT_PUBLIC_` values are also build-time client configuration. Build separately for each
target environment; changing a runtime server variable does not retarget an already-built
browser bundle. Never use `next.config`'s `env` option to export a private value.
[Next environment guide](https://nextjs.org/docs/app/guides/environment-variables)

## Backend and operator values

| Name | Permitted reader and meaning |
|---|---|
| `SUPABASE_URL` | Edge Functions: runtime-provided project endpoint |
| `SUPABASE_ANON_KEY` | Edge Functions: runtime-provided anon credential for caller-scoped requests |
| `SUPABASE_SERVICE_ROLE_KEY` | Edge Functions only: runtime-provided privileged credential; bypasses RLS |
| `STRIPE_SECRET_KEY` | Edge Functions only: Stripe API credential |
| `STRIPE_CONNECT_SANDBOX_ACCOUNT_ID` | Edge Functions only: expected customer-owned sandbox for Connect |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Edge Functions only: signing secret for the Accounts v2 thin-event destination, if separate from the snapshot listener |
| `STRIPE_WEBHOOK_SECRET` | Edge Functions only: signing secret for the exact endpoint/listener |
| `GOOGLE_MAPS_SERVER_API_KEY` | Edge Functions only: Google Routes and Places credential |
| `DISCOVERY_CURSOR_KEY` | Edge Functions only: base64-encoded random 32-byte AES key for authenticated, opaque search cursors. Keep one stable value per environment across function instances; rotating it invalidates existing pages. Never reuse a provider key. See [discovery setup](discovery.md). |
| `STRIPE_CONNECT_RETURN_URL` | Edge Functions only: approved Connect return destination, not client input |
| `STRIPE_CONNECT_REFRESH_URL` | Edge Functions only: approved Connect refresh destination, not client input |
| `SENTRY_WORKER_DSN` | Backend operator only: dedicated P2-T03 server monitoring credential. The worker installer reads this one value and stores it in Supabase Vault for post-commit pg_net check-ins. It is separate from public app Sentry DSNs and never uploaded with the whole backend environment file. |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_URL` | Source-map upload only: organization and project slugs for the app and deployment being built, plus `https://sentry.io/` for the mobile upload tool. |
| `SENTRY_AUTH_TOKEN` | Secret source-map upload credential. Supply through the private build environment or operator shell only. Keep it out of app env files and public PR CI. |
| `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_PROJECT_KEY` | Operator script only: site, service account and fixed `TRIMR` project |
| `JIRA_API_TOKEN` | Operator script only: password-manager-held service-account token |
| `JIRA_AC_FIELD` | Operator script only: optional custom field; blank uses description |
| `JIRA_ACCOUNT_TONY`, `JIRA_ACCOUNT_ANDREW` | Operator script only: assignee IDs, not secrets |

The Supabase template leaves runtime-provided names commented out so blank assignments do not
override injected credentials. A local file must be passed explicitly:

```sh
pnpm functions:serve --env-file supabase/.env.local
```

Supabase supplies its own `SUPABASE_*` variables in Edge Functions. Do not upload those names
as custom secrets, and do not assume a root `.env` automatically reaches functions. Hosted
custom values belong in the selected project's Edge Function secret store, not app settings.
[Supabase function environment reference](https://supabase.com/docs/guides/functions/secrets)

The [local Supabase workflow](local-supabase.md) needs no hosted credentials. Its command runner
does not forward inherited `SUPABASE_*` overrides such as `SUPABASE_ACCESS_TOKEN`,
`SUPABASE_DB_PASSWORD`, `SUPABASE_DB_URL` or `SUPABASE_PROJECT_REF` from an operator shell.
Those are CLI/operator inputs for
deliberate hosted work only, never app or local-function configuration. Local private keys are
not printed by the wrappers or live verifier.

Runtime-owned `CI`, `PATH`, `EXPO_OS`, `NODE_ENV` and the historical spike's `INNGEST_DEV`
are explained in the root template; engineers do not copy values for them. `MODULE` in the
quality test is intentional synthetic source used to prove dynamic imports fail, not configuration.
New integrations must add their own variable to the appropriate template, this contract and
tests before use. Any new server-only credential name must also extend the client guard.

## App error monitoring

Use separate Sentry projects for each app and deployment (`development`, `staging`, `production`).
Match the public DSN to the build's deployment. Local and demo builds can omit the DSN.
App events follow `RULE-SENTRY-JS-ERROR-PRIVACY`. The browser and mobile integrations report
JavaScript exceptions, and the admin server reports Next request errors without request data.

The development destinations in the customer-owned `quicktrimr` organization are
`quicktrimr-mobile-dev` and `quicktrimr-admin-dev`. In each project's **Security & Privacy**
settings, keep **Prevent Storing of IP Addresses** enabled and add the advanced data scrubbing
rule **Remove** **Anything** from `$user.geo.**` for errors. Sentry derives location on receipt
independently of whether it stores the IP address. Verify both settings for each new destination.

Set the public build revision to the output of `git rev-parse HEAD` from a clean checkout.
Events include `quicktrimr-mobile@<sha>` or `quicktrimr-admin@<sha>`. For a development smoke test,
use a deliberate synthetic exception in a disposable build. Supply the synthetic values at runtime
so source-map context cannot reproduce them from compiled code. Inspect the received event JSON
for the expected release, an original source frame and the absence of the synthetic address, card
reference, auth token, IP address and any populated location fields. Remove the test throw before
committing or shipping.

- **Mobile.** Run `pnpm --filter @quicktrimr/mobile exec expo export --platform android --source-maps --output-dir dist/android`.
  Use the same export for testing and upload with `pnpm --filter @quicktrimr/mobile exec sentry-expo-upload-sourcemaps dist/android`.
  Repeat for iOS with `ios` and `dist/ios`. Upload the maps from the exact artifacts distributed to devices.
  For a local Gradle APK, Hermes composition can drop the debug ID from the combined map.
  Copy it from the same build's `index.android.bundle.packager.map` into a copy of
  `index.android.bundle.map` with the SDK's `scripts/copy-debugid.js`. Upload that copy alongside
  the exact APK bundle, using matching `.hbc` and `.hbc.map` filenames for the Expo upload tool.
- **Admin.** Supply the private build inputs and run `pnpm --filter @quicktrimr/admin build`.
  The Sentry build integration injects debug IDs, uploads maps to the selected project and removes
  public browser maps. Review upload output before deploying the build.

See the [Expo source-map guide](https://docs.sentry.io/platforms/react-native/guides/expo/sourcemaps/)
and [Next.js build integration](https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/build/).

## Google key restrictions

There are **two trust tiers**, not one reusable key. Within the public tier use separate keys:
Android package plus signing SHA-1, iOS bundle ID, and browser referrers. Restrict each to its
map-rendering SDK/API. The backend key is API-restricted to Routes/Places, never to a mobile
bundle or website referrer. Add an IP restriction only with verified stable server egress;
do not assume serverless outbound IPs are fixed. Provisioning must verify restrictions, quotas
and alerts. Never fall back to an unrestricted key to make a client call work.
[Google key security guidance](https://developers.google.com/maps/api-security-best-practices)

`ADR-008` means **Places as well as Routes stays server-side**. The public maps keys do not
authorize client-side autocomplete or routing. P0-T20 provisions separate platform keys within the client tier and a distinct server key.
The [Google development verification record](../qa/P0-T20.md) records the saved restrictions,
provider checks, and project budget.

## Local, staging and production

1. **Local:** each engineer generates their own files from templates and obtains values through
   approved provider access/password-manager entries. Use the local Supabase instance or an
   explicitly designated development project, Stripe test mode with a local listener secret,
   and individually restricted development Google keys. No production data or credentials.
   P0-T09 owns starting Supabase, P0-T18 owns the Stripe sandbox setup, and P0-T20 owns
   Google development billing and restricted keys. Never reuse a different project's values
   just because variable names match.
2. **Staging:** select the isolated resources recorded in `CFG-STAGING-RESOURCES`. Scope each
   environment to its staging project and give Stripe's staging destination its own signing
   secret. Set `EXPO_PUBLIC_APP_ENV=staging` and `NEXT_PUBLIC_APP_ENV=staging`. The native
   build uses the app identity in `CFG-STAGING-MOBILE-IDENTITY`. Supply only public values to
   the mobile/admin builds and keep backend values in the staging secret stores. Verify the
   credential boundary under `RULE-OPS-STAGING-ISOLATION`. [Staging runbook](../qa/P6-T09.md)
3. **Production:** authorized release operators select production-only resources and approved live
   Stripe credentials in the production function secret store. Build clients with production public
   values; use release signing/bundle/referrer restrictions and separate telemetry projects.
   Verify project selection, webhook destination and key mode before deployment. Live mode and
   launch remain P6-T11; this ticket neither provisions nor deploys anything.

Do not send `.env` files in chat, email or PRs. Engineers maintain separate ignored files; a
provider credential may be centrally managed without sharing the file. In particular the existing
Jira bot identity stays the same, but each engineer retrieves its token from the password manager.
Use protected, environment-scoped secret stores and least access for any future deployment
automation. CI quality checks require no secrets. If a secret enters Git or a bundle, revoke/rotate
it; removing a working-tree line does not remove history or an already-distributed credential.

## Enforcement and handoff

```sh
pnpm check:client-env
node --test scripts/environment/*.test.mjs
pnpm lint
pnpm typecheck
git check-ignore apps/mobile/.env.local apps/admin/.env.local supabase/.env.local scripts/jira/.env
```

The `client-env` job in `ci.yml` runs on every PR to `main` and push to `main`, without secrets
or dependency installation. It scans authored files under `apps/`, including hidden env files, templates,
docs, native source and tests, rejecting private names even with a public prefix. Diagnostics
contain only path, line and rule, never source values. Source symlinks fail closed. Dependencies
and generated output directories are excluded (listed explicitly in the script).

This is a **source-reference guard**, not a proof of a key's privileges or a general-purpose
secret scanner. In particular, putting a Google server key value under a permitted public name
cannot be recognized by its shape. Correct provisioning, value review and future integration
bundle checks remain necessary. It does not inspect old Git history or third-party packages.

| Consumer ticket | Contract handoff |
|---|---|
| P0-T04 | Run `check-client-env.mjs` alongside root lint/typecheck/tests; retain the standalone check or consolidate without losing coverage. Add branch protection separately. |
| P0-T09 | Use the backend template and explicit `--env-file`; never require production credentials locally. |
| P0-T18 | Populate Stripe provider values in secret stores or ignored local environment files; confirm endpoint/return/refresh values. |
| P0-T20 | Populate Google development keys in their respective ignored local environment files or approved secret stores; verify the platform-specific restrictions. |
| P1-T07 | Read Stripe API and approved Connect URLs in the Edge Function only. |
| P4-T05 | Read the backend Google key only in the Edge Function; add delivered-bundle evidence with the actual integration. |
| P6-T03 | Public Sentry DSNs, labels and commit SHAs go through accessors. The source-map upload credential stays in the private build environment. |
| P6-T04 | Public project-ingestion keys/hosts/labels go through accessors; no personal API key in clients. |
| P6-T09 | Supply the same names with separate staging values; prove environment isolation before release. |

No KB business rule, ticket metadata, or generated index changed. These names are now the
handoff contract; rename them only with coordinated consumer updates.
