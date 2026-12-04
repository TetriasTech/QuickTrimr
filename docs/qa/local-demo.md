# QuickTrimr local demo

The demo runs in its own Docker project, `quicktrimr_demo`. Its API is on port 60321 and its
iPhone preview is on port 8097. It uses fictional Sydney-area addresses, generated portraits
and sample booking history. The 100 barber profiles, five client profiles, and 400 written
reviews are stored in the demo database and private photo buckets. The seed adds a photo to every active service, five Gallery photos per barber, and a mix of named and anonymous reviews with sample attachments.

## Walkthrough

1. Sign in as `client1@demo.quicktrimr.invalid`. Open Discover to see Sydney, the top-rated
   barbers and nearby results. Try **Skin Fade**, or search for **Alex Bennett**.
2. Use **When → Now** to browse active barbers and **Later** to browse scheduled services.
   Open a barber to see their Gallery, service photos, prices and reviews. Tap **Book service** on the service you want.
3. Open Notifications from the bell. Acceptance, decline and on-the-way updates are grouped by date and link to their request or booking. In the completed bookings list, open the completed demo appointment with Alex Bennett to try submitting a review.
4. Use `barber1@demo.quicktrimr.invalid` to demonstrate the barber side. Open **Profile → Gallery** to add or remove work photos. Both logins use the
   password stored in `.quicktrimr-demo/.env.demo-login`.

The walkthrough includes request review and seeded bookings. Checkout requires a Stripe test
setup. The demo contains no production customer records or provider credentials.

## Switch previews on this Mac

With the iPhone Simulator booted, run the command for the preview you want from the
repository. Each uses its own database and saved sign-in session.

| Preview | Launch in the iPhone Simulator | Preview address |
| --- | --- | --- |
| Demo | `node scripts/db/demo.mjs mobile --ios` | `http://127.0.0.1:8097` |
| Regular local development | `node scripts/db/demo.mjs mobile-dev --ios` | `http://127.0.0.1:8089` |

The same commands reopen a running preview. Keep both running in separate Terminal tabs
to switch without restarting either preview.

## Resume the demo database

Run the following from the repository. Keep the functions and mobile commands running in
their own Terminal tabs.

```bash
node scripts/db/demo.mjs start
node scripts/db/demo.mjs refresh
node scripts/db/demo.mjs serve
node scripts/db/demo.mjs mobile --ios
```

**Refresh** extends expired seeded Available Now sessions for an eight-hour demo window.
**Stop** preserves the demo’s Docker volumes. **Verify** checks both logins, fixture counts,
signed photos, reviews, filters and notification history.

If the regular local development database is stopped, run `pnpm db:start` from the repo
and `pnpm functions:serve` in a separate tab, then run `mobile-dev --ios`.

## Recreate the demo

Keep the five portrait sheets in `.quicktrimr-demo/sheets`. One sheet contains nine fictional
client portraits. Each of the four barber sheets contains 25 fictional portraits. They were
generated as photoreal editorial contact sheets with distinct adults, centred faces, muted
studio backdrops, and square tiles without gaps. The source sheets and individual JPEGs stay
in the ignored demo workspace.

Run `node scripts/db/demo.mjs prepare` to copy the current backend into the demo workspace.
Run `portraits` to extract the avatars. Start the demo database and functions, then run `seed`
and `verify`. Rerunning the seed reuses demo logins and fixture identifiers.

Keep `service-looks-a.png` and `service-looks-b.png` alongside the portrait sheets. Each
contains a 5-by-5 grid of haircuts and beard styles in the launch service order. The seed
rotates these original demo photos across service menus, galleries and review attachments.
On an existing demo, run `node scripts/db/demo.mjs service-photos` and
`node scripts/db/demo.mjs profile-media` to fill missing media.
