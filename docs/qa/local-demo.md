# QuickTrimr local demo

The demo runs in its own Docker project, `quicktrimr_demo`. Its API is on port 60321 and its
iPhone preview is on port 8097. It uses fictional Sydney-area addresses, generated portraits
and sample booking history. The 100 barber profiles, five client profiles, and 400 written
reviews are stored in the demo database and private photo buckets.

## Walkthrough

1. Sign in as `client1@demo.quicktrimr.invalid`. Open Discover to see Sydney, the top-rated
   barbers and nearby results. Try **Skin Fade**, or search for **Alex Bennett**.
2. Use **When → Now** to browse active barbers and **Later** to browse scheduled services.
   Open a barber to see their photo, menu, prices and written reviews.
3. Open Notifications from the bell. Sample acceptance, decline and on-the-way updates link
   to their request or booking. Profile shows the client’s portrait.
4. Use `barber1@demo.quicktrimr.invalid` to demonstrate the barber side. Both logins use the
   password stored in `.quicktrimr-demo/.env.demo-login`.

The walkthrough includes request review and seeded bookings. Checkout requires a Stripe test
setup. The demo contains no production customer records or provider credentials.

## Resume on this Mac

Run the following from the repository. Keep the functions and mobile commands running in
their own Terminal tabs.

```bash
node scripts/db/demo.mjs start
node scripts/db/demo.mjs refresh
node scripts/db/demo.mjs serve
node scripts/db/demo.mjs mobile
```

Open the preview in the booted iPhone Simulator.

```bash
xcrun simctl openurl booted 'exp+quicktrimr://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8097'
```

**Refresh** extends expired seeded Available Now sessions for an eight-hour demo window.
**Stop** preserves the demo’s Docker volumes. **Verify** checks both logins, fixture counts,
signed photos, reviews, filters and notification history.

## Recreate the demo

Keep the five portrait sheets in `.quicktrimr-demo/sheets`. One sheet contains nine fictional
client portraits. Each of the four barber sheets contains 25 fictional portraits. They were
generated as photoreal editorial contact sheets with distinct adults, centred faces, muted
studio backdrops, and square tiles without gaps. The source sheets and individual JPEGs stay
in the ignored demo workspace.

Run `node scripts/db/demo.mjs prepare` to copy the current backend into the demo workspace.
Run `portraits` to extract the avatars. Start the demo database and functions, then run `seed`
and `verify`. Rerunning the seed reuses demo logins and fixture identifiers.
