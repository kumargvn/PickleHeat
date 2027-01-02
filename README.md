<p align="center"><img src="design/logo.png" width="140" alt="PickleHeat logo"></p>

# PickleHeat

Pickleball leagues, tournaments and DUPR form, for iPhone and the web.

- **One-time DUPR connect**, then two-way sync: ratings and match history come in (webhooks + refresh), confirmed PickleHeat match scores wait in the organizer's review queue and go to DUPR only when the organizer submits them (single or bulk; edit, delete and take-back supported).
- **Form score (0–100)** from the last 8 DUPR matches: actual point share vs what the rating gap predicts, recency-weighted. Plus insights: record, point share, close games, results vs higher-rated teams, Player DNA and a tip.
- **Leagues and tournaments**: DUPR rating range, round robins, snake-seeded pools, standings, score report + confirm, playoff seeding.
- **Entry fees** through Stripe Connect, paid straight to the organizer's linked account (PickleHeat can keep a platform fee).
- **Tournament finder**: nearby events that fit your rating, with a "move up a bracket" nudge when you're hot. Feeds from PickleHeat, pickleball.com (PickleballTournaments) and FluidPB plug in as each grants API access.
- **Demo mode** everywhere: with no API configured, the iPhone app and the web app run on built-in sample data. TestFlight works on day one.

## Layout

```
ios/            SwiftUI app (XcodeGen project.yml), unit tests
  PickleHeat/Engine     Form, recommendations, schedules (pure Swift, mirrors server/src/domain)
  PickleHeat/Services   API client, demo backend, app state, Keychain, location, web sign-in sheets
  PickleHeat/Views      Screens
server/         API: TypeScript on standard Request/Response (no framework)
  src/domain         Form, recommendations, schedules
  src/ports.ts       Interfaces for every outside service
  src/adapters       Postgres + memory store, Apple sign-in, DUPR (real + stand-in), Stripe (real + mock), tournament feeds
  src/services       DUPR sync, events, payments
  src/entry          Cloudflare Workers entry, Bun/container entry
  db/migrations      Plain PostgreSQL schema
docs/           GitHub Pages: landing, privacy, support, and the web app (docs/app)
shared/         sample-data.json and test vectors both platforms must agree on
fastlane/       App Store text and review notes
```

## Swapping vendors (nothing is locked in)

The apps only talk to the PickleHeat API. Inside the API, each outside service is an interface in `server/src/ports.ts`, and `server/src/deps.ts` is the only file that picks the vendor.

| Need | Today | To switch |
| --- | --- | --- |
| Hosting | Cloudflare Workers (`src/entry/worker.ts`) | Any JS runtime: Bun, Node 20+, Deno, a container (`src/entry/bun.ts`) |
| Database | Neon Postgres | Any PostgreSQL. Write a new `Store` for a non-Postgres database |
| Sign-in | Sign in with Apple, Sign in with Google (web), email + password (web and iPhone) | Add an `IdentityVerifier` |
| Payments | Stripe Connect | Add a `PaymentProvider` |
| Ratings | DUPR Partner API | `RatingProvider` |
| Tournament feeds | pickleball.com, FluidPB, sample | Add a `TournamentSource` |

## Run locally

```
cd server && bun install && bun run dev      # API on :8787 with memory store, DUPR stand-in, mock payments
bun test                                       # API tests
npx http-server docs                           # web app at /app (demo mode)
```

## TestFlight (same setup as Sudoku Kids)

Uses your existing paid Apple Developer account and the same App Store Connect API key.

1. **Bundle ID**: Certificates, IDs & Profiles → Identifiers → + → App ID `com.gudivada.pickleheat`. Tick **Sign in with Apple**.
2. **App record**: App Store Connect → Apps → + New App, name **PickleHeat**, that bundle ID. This also reserves the name.
3. **Repository secrets** (Settings → Secrets and variables → Actions): `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY`, `APPLE_TEAM_ID`. The same values as the sudoku-kids repo.
4. **Repository variable**: `ENABLE_TESTFLIGHT` = `true`. Optional: `PICKLEHEAT_API_URL` = your deployed API (leave empty for a demo-mode build).
5. Push to `main` or run the **iOS** workflow. The build shows up in TestFlight after Apple processes it.

## Deploy the API (optional for TestFlight)

1. Create a free Neon project; copy its connection string.
2. Cloudflare: create an API token (Edit Workers), note the account ID.
3. Repository secrets (Settings → Secrets and variables → Actions): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DATABASE_URL`, `JWT_SECRET` (32+ random characters), `DUPR_CLIENT_KEY`, `DUPR_CLIENT_SECRET`. The deploy copies the last four to the Worker. Set `PICKLEBALL_COM_API_TOKEN` later with `npx wrangler secret put NAME`. Stripe has its own workflow (see below).
4. Set `PUBLIC_BASE_URL` in `server/wrangler.toml`, then run the **API** workflow with "deploy" ticked.
5. Set the repo variable `PICKLEHEAT_API_URL` to the API URL, and `PICKLEHEAT_API_URL` in `docs/app/config.js`.

Without DUPR or Stripe keys the API uses the stand-in DUPR login and mock payments, so the whole flow can be tested end to end.

## Still to do with partners

- **DUPR (UAT keys issued Dec 27, 2026)**. Keys go in `server/.env` for local use (`DUPR_ENV=uat`, `DUPR_CLIENT_KEY`, `DUPR_CLIENT_SECRET`; see `server/.env.example`) and in repository secrets for the deployed API (the deploy copies them to the Worker). Never commit them. `cd server && bun run dupr:check` tests the keys. Once the API is deployed, run `bun run dupr:webhook https://<api>/v1/webhooks/dupr` once so ratings stay current. An event can be linked to a DUPR club by one of its directors or organizers; its results then go to DUPR as club matches. Before production keys: DUPR reviews the integration (email tech@mydupr.com with the link, test logins and how each requirement is met).
- **pickleball.com / PickleballTournaments**: ask for a PPA API token; set `PICKLEBALL_COM_API_TOKEN`. Field mapping is in `server/src/adapters/tournamentSources.ts`.
- Until then the Events page links to both sites. Their terms (checked Dec 29, 2026) forbid extracting listings without written permission, so do not scrape them.
- **FluidPB**: no public API found. Ask them for one; the adapter is stubbed and off.
- **Stripe** (the account is a setting, not code):
  1. In Stripe, register as a Connect platform (**platform**, not marketplace) and complete the platform profile. Do it once in test mode and once live.
  2. Add a webhook for events from **Connected accounts** to `https://<api>/v1/webhooks/payments` with `checkout.session.completed`, `.async_payment_succeeded`, `.async_payment_failed` and `.expired`.
  3. Save the keys as repository secrets: `STRIPE_TEST_SECRET_KEY` and `STRIPE_TEST_WEBHOOK_SECRET`, later `STRIPE_LIVE_SECRET_KEY` and `STRIPE_LIVE_WEBHOOK_SECRET`.
  4. Actions → **Stripe account** → Run workflow → pick `test`, `live` or `off`. It checks the keys first and changes nothing if they're wrong. PickleHeat's fee (percent plus cents) is set there too.

  Organizers choose how players pay them under Profile → Payment settings: cards through their own Stripe account (they pay Stripe's card fee), directly (Venmo, cash), or both.

  To change accounts, replace the two secrets and run it again. Organizers connect Stripe once more, and payments taken on the old one are refunded in its Stripe dashboard. Until Stripe is connected, the live site allows free events only.
- **Password reset and email confirmation**: create a [Resend](https://resend.com) account, verify a sending domain, then set the secret `RESEND_API_KEY` and `EMAIL_FROM` (for example `PickleHeat <hello@yourdomain.com>`). Until both are set no email goes out, so "Forgot password" answers normally but nothing arrives.
- **Reminders and chat reports**: the hourly job sends heat and open play reminders (in the app, as iPhone pushes, and by email to confirmed addresses without the iPhone app). Reported chat messages are saved, shown to the organizer and emailed to `SUPPORT_EMAIL`. The emails need Resend, like password reset.
- **iPhone push notifications**: Apple Developer → Keys → + → tick **Apple Push Notifications service (APNs)** and download the `.p8`. Set `APNS_KEY_ID`, `APNS_TEAM_ID`, and the secret `APNS_PRIVATE_KEY` (the file's contents). On the App ID `com.gudivada.pickleheat`, tick **Push Notifications**. TestFlight and App Store builds use Apple's production push service.
- **Join links and QR codes**: every published event has a link (`…/app/#/join/<id>`) that shows the event to anyone and brings them back to it after they sign up. The QR code is drawn in the browser and on the phone; nothing to configure.
- **Sign in with Google (web)**: Google Cloud → APIs & Services → Credentials → Create OAuth client ID → Web application. Add the site's origin (for example `https://thepickleheat.com`) under Authorized JavaScript origins. Put the client ID in `GOOGLE_CLIENT_ID` in `docs/app/config.js` and in `GOOGLE_CLIENT_IDS` on the API. The button stays hidden until both are set. A Google sign-in joins an existing Sign in with Apple account with the same email; an email that already has a password keeps signing in with the password.
- **Sign in with Apple on the web**: create a Services ID (`com.gudivada.pickleheat.web`), add the web app's domain and return URL, and add it to `APPLE_AUDIENCES`.

## Keeping iOS and the API in agreement

The Form, recommendation and schedule math exists in TypeScript (API, web) and Swift (iOS demo + display). `server/scripts/make-vectors.ts` writes `shared/vectors/*.json` from the TypeScript code; the Swift tests replay them, and CI fails if they drift. After changing the math: `cd server && bun run vectors && bun run web/build.ts` from the repo root.
