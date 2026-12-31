# AcmeFans

An open-source [intro.live](https://intro.live) clone where fans book paid **1:1 live video sessions** with their favorite celebrities — with ticketing, checkout, and live video rooms powered invisibly by the **TapIn Developer API**.

Fans sign in once with **Google** on AcmeFans, apply the page banner promo code (**`ACMEFREE`**) to drop any 1:1 session to **$0**, claim their ticket on TapIn, and enter the 1:1 live room on TapIn — **without ever creating a separate TapIn account**.

---

## Developer API examples

[Send a finished recording to OpusClip with n8n](examples/recording-to-opusclip/README.md) walks through signed webhooks, UTC project names, duplicate deliveries and safe retries. This standalone example is optional.

## Instant demos and scheduled sessions

Google is the only fan sign-in provider. The app rejects unverified Google addresses and older demo sessions.

Each idle **Live today** profile offers one instant slot within the next 15 minutes. The home and profile pages renew unused inventory. A database transaction reserves the slot for one fan and blocks a second instant checkout for that celebrity. **Busy now** profiles still show later scheduled sessions. An owner can resume a reserved checkout in **My Sessions**.

1. Apply `ACMEFREE` and choose the instant session. The app opens TapIn checkout in the same tab using viewer SSO. To resume an interrupted checkout, use **Open ticket checkout** in My Sessions.
2. Claim the zero-price ticket. A sign-in link leaves checkout pending. Only a signed fulfillment for that community, scheduled event, ticket definition and AcmeFans user confirms it.
3. Checkout, resume and entry send the same AcmeFans user ID, username and Google-verified email. TapIn may ask an existing personal account owner for an email code.
4. AcmeFans starts the prerecorded host immediately after fulfillment. Select **Join Live** on the event. My Sessions also provides an explicit **Enter Live Room** link once the worker is ready. Never auto-join from a second tab, since a second connection with the same identity displaces the first one.
5. Later scheduled sessions keep their scheduled host. Studio access requires a Google-verified email listed in `ACME_STUDIO_EMAILS` (comma-separated, disabled by default).

### Bookable checkout

The marketplace renews local offers without publishing TapIn events when someone browses.
Instant offers use whole minutes and skip reserved calendar times, even when a fan
abandons checkout or disconnects before the scheduled start.

1. Studio publishes free windows with `POST /v1/communities/{handle}/bookable-events`.
   For paid listings it checks the calendar with `GET` and waits for checkout to choose the price.
   Each window offers one seat, uses `openStageMode: true` and has a stable idempotency key
   for its community and start time. Sessions crossing midnight UTC use a fixed-offset time zone.
2. Checkout creates the window if needed or reads the saved window at
   `GET /v1/communities/{handle}/bookable-events/{availabilityId}`. It matches the exact
   start, end, capacity and price. The server sends an empty
   `POST /v1/communities/{handle}/bookable-slots/{slotId}/book` using the returned opaque ID.
   A conflicting edit triggers one fresh read and a retry only if the slot ID changed.
3. Preparation returns a scheduled event and ticket definition. It grants no seat.
   AcmeFans saves those IDs with the fan's reservation before returning a one-use viewer
   sign-in link. Retries resume checkout for that same fan. Only TapIn checkout issues
   the ticket. The signed fulfillment webhook starts an instant host with `openStageMode: true`.

### AcmeFans usernames

AcmeFans generates a stable username from the first name only, adding a number on collision. Talent names such as `@chef_kenji_sato` are reserved.

A trusted partner can request a username for a new full account. Existing identities keep their account type and handle. Provision each fictional host once by redeeming a trusted host sign-in link with a verified address controlled by the operator, the preferred username and the ID returned by `talentExternalId`. Studio and broadcast then reuse that ID. The legacy demo guests stay separate.

Use `acmefans_fan_<user ID>` for verified fans at checkout, room entry and webhook matching. In the dev demo, bare user IDs were linked to guests before trusted sign-in was enabled. Changing the ID starts a separate TapIn sign-in and preserves AcmeFans booking history. It does not transfer old tickets. Keep this ID stable across visits. Before changing an existing integration, check for full accounts and outstanding tickets linked to its current IDs.

## Experimental: control a live show from a second device

Set `ACME_LIVE_CONTROLLER=true` to open `/studio/controller`. A studio user can see people, chat and stage cards, invite someone to the stage, publish a poll and end the show. The host keeps broadcasting. The page never joins the room.

It uses `GET` and `POST /v1/communities/{handle}/controller`, which is not in the released Developer API yet and may change. The API key stays on the AcmeFans server.

- **Only the host's own key works.** TapIn accepts these commands from the user who started the show, while they are connected as host. Sessions AcmeFans starts for a celebrity belong to that celebrity, so the partner key cannot control them.
- **One show at a time.** The page keeps the room ID it connected to and stops if another show replaces it. It never resends a command after a failure.
- **Updates every 10 seconds.** Each refresh makes three API requests, and pauses while the tab is hidden.

## Server configuration

Use separate Turso databases and webhook endpoints for each environment. Keep credentials out of browser code, checkout URLs, command arguments and logs.

| Setting | Purpose |
| --- | --- |
| `TAPIN_WEBHOOK_SECRET` | Svix endpoint signing secret for `POST /api/webhooks/tapin`. Subscribe to `ticket.fulfilled`. |
| `ACME_APP_URL` | Public HTTPS origin reachable by workers. Defaults to `AUTH_URL`. |
| `ACME_BROADCAST_SNAPSHOT_ID` | Vercel Sandbox snapshot containing `/vercel/sandbox/.venv/bin/python` and `/vercel/sandbox/broadcast.py`. Configure Vercel OIDC for the project. |
| `ACME_BROADCAST_MEDIA_URL` | Defaults to `snapshot://host.mp4` in the worker. Set a direct HTTPS URL to override the bundled clip. |
| `CRON_SECRET` | Bearer secret for `GET /api/broadcast/recover`. Configure a scheduler to call it regularly, for example once a minute. Scheduling is external to the app. |

### Prepare the media worker

The Poppy demo clip is stored in [broadcaster/media/host.mp4](broadcaster/media/host.mp4). From the linked AcmeFans project, run the tests and build the snapshot with the Vercel CLI installed and signed in.

```sh
uv run --no-project --python 3.12 --with-requirements broadcaster/requirements.txt python -B -m unittest discover -s broadcaster
uv run --no-project --python 3.12 python broadcaster/prepare_snapshot.py
```

The builder copies the worker, its requirements and the MP4 into a fresh sandbox. It checks the uploaded clip against the local SHA-256 digest before saving the snapshot. To change the video, replace the MP4 and rebuild. The worker uses `/vercel/sandbox/host.mp4` unless you configure an HTTPS override.

Set `ACME_BROADCAST_SNAPSHOT_ID` to the returned ID and check its expiry with `vercel sandbox snapshots list`. Replace the snapshot before expiry. Use an MP4 with video and audio, at most 128 MiB, at 1 to 60 fps. Allow two extra minutes of sandbox lifetime for cleanup.

Instant sessions end five minutes after the first verified ticket fulfillment. Retries keep the same deadline. The worker waits for the buyer to arrive. When LiveKit reports a viewer disconnect, it allows ten seconds for a refresh or reconnection. Only standard peers with the Kova `identity` attribute count as viewers. Transcription and recording services can remain connected after the fan leaves. If no viewer returns, the worker stops the camera and microphone, disconnects and sends the authenticated `ended` callback. AcmeFans closes the matching room and releases the host. This uses the private worker callback. The Developer API has no per-viewer departure webhook.

For the development check, point `TAPIN_API_URL` and `TAPIN_WEB_ORIGIN` at the same development universe as the partner key. Use a separate database and callback origin for preview deployments. Keep checkout disabled until the API, signing secret, webhook subscription and recovery schedule are configured. To roll back, stop accepting instant bookings first, let active bookings end and confirm that no cleanup jobs remain before removing the worker.

### Fulfillment, admission and recovery

Svix verifies the raw body and timestamp. Match the community, unique reserved event and ticket definition. Deduplicate on the purchase ID (`data.ticketId`). A non-null `purchaserExternalId` must match the fan. An explicit null can occur for an existing personal TapIn account. For a verified fan’s one-seat reservation it records `ticket_issued` and can start the host without claiming the fan owns the ticket. A missing field, a different buyer or an absent ticket definition cannot trigger fulfillment. TapIn enforces the actual ticket at entry.

The server calls `POST /v1/communities/{handle}/scheduled-events/{eventId}/broadcast/start` with a dedicated celebrity identity. A detached worker receives a short-lived LiveKit token and a per-attempt callback bearer via command environment. It reports `ready`, `ended` or `failed` to `POST /api/broadcast/{bookingId}/callback` with the matching event ID and room SID. The server stores only the callback token hash. Room entry rechecks the exact scheduled event is `STARTED`. Viewer SSO is community scoped, so TapIn must enforce the buyer’s current ticket at room admission.

Unclaimed reservations expire at the slot end. Instant playback has a separate duration starting at fulfillment. A 90-second launch lease fences duplicate deliveries. Owner polling and the recovery sweep retry interrupted launches, stopping the previous worker first. The sweep handles up to ten due sessions per call. Failed cleanup stays pending until the exact room can be closed through `/broadcast/end`. A sandbox has a hard timeout of the remaining session duration plus two minutes.

Use `bun test`, `bun run typecheck` and `bun run build` locally. The route tests use in-memory SQLite, real Svix signing and simulated TapIn and Sandbox APIs. For a live check, verify that an independent viewer receives both audio and video and that the room closes after the session.

> **Why Turso instead of a local SQLite file on Vercel?**
> Serverless deployments have ephemeral disks, so a local `.db` file would vanish on every cold start. Turso runs managed cloud SQLite over HTTPS (`libsql://...`), so every fan who signs up with Google and every booking is stored durably in the cloud — while locally `TURSO_DATABASE_URL=file:./data/acmefans.db` works out of the box with zero cloud setup.

---

## Local setup

Requires Node.js 20+ (or [Bun](https://bun.sh)).

```bash
git clone https://github.com/gigaverse-app/acmefans.git
cd acmefans
cp .env.example .env.local
bun install   # or: npm install
bun run dev   # or: npm run dev
```

Open <http://localhost:3000>:

1. Click **Apply ACMEFREE ($0)** in the top banner — every celebrity's price drops to **$0**.
2. Pick a celebrity (e.g. **Elena Vance** or **Chef Kenji Sato**) and click **Book 1:1**.
3. Sign in with Google using a verified email.
4. Click **Claim Free 1:1 Ticket ($0)** -> complete checkout -> **Enter Live Room**.
5. With an allowlisted Google account, visit **`/studio`** to publish a new bookable 1:1 event or open a celebrity's **Host Green Room**.

---

## Connecting live TapIn ticketing & rooms

Set your TapIn Developer API PAT in `.env.local` (or Vercel Environment Variables):

```bash
TAPIN_API_KEY=gv_live_...
TAPIN_API_URL=https://api.tapin.io
# Optional: point sign-in links at a TapIn dev or preview web build
# TAPIN_WEB_ORIGIN=https://dev.tapin.io
# Optional: isolate communities created by your local/dev instance
# TAPIN_COMMUNITY_PREFIX=acmefans
```

### What a partner must do

1. **Request the right Developer API key permissions from TapIn staff:**
   - Scope covering future communities (`all_owned` or `all_in_universe`).
   - **Create communities** (`POST /v1/communities`).
   - **Bookable events and slots** for the target communities, including permission to publish
     one-seat windows, prepare checkout and issue zero-price tickets. Enable Bookable in the target environment.
   - **Sign in partner users** (`POST /v1/communities/{handle}/sign-in-links`).
   - **Trusted partner** setting (required for TapIn to accept verified emails). Without the **trusted partner** setting enabled on your API key, TapIn ignores the `email` field and creates an anonymous guest account instead.
2. **Only send verified emails:**
   - Verify the user's email address on your side before sending `user.email` to `POST /v1/communities/{handle}/sign-in-links`.
   - AcmeFans checks Google OIDC's `email_verified === true` claim, stores the verification timestamp in the database and session, and sends `user.email` for both fans and studio hosts **only** when Google verified it. Unverified accounts cannot sign in.
   - When your key has **trusted partner** enabled and the address is unused on TapIn, TapIn creates a full account with a verified email (no guest limits, and the user can sign in to TapIn directly later). If the address already belongs to a pre-existing TapIn account that your partner key did not create, TapIn still requires the account owner to confirm via an emailed code.
3. **Handle slow community setup gracefully (`202 Accepted`):**
   - `POST /v1/communities` waits briefly for setup and returns `201 Created` (`setupStatus: "ready"`) when ready, `409 Conflict` if the handle or name is taken, or `202 Accepted` (`setupStatus: "pending"`, `Retry-After: 30`) when setup is still running in the background.
   - On `409`, look for your handle in `GET /v1/communities`. If it is listed, the community is yours and ready to use. If not, another TapIn community has that name or handle, so choose a different one. Community names are unique across TapIn.
   - Treat `202` as normal progress rather than an error: show a calm waiting state, check again every 30 seconds (surviving page reloads), and reuse deterministic idempotency keys so retrying never loses or duplicates bookings or scheduled events.

> **How `$0` coupons work with TapIn:**
> TapIn enforces a `$0.50` minimum on discounted paid tickets. Each Bookable window has one price. `ACMEFREE` creates a genuine zero-price window so the fan can claim the ticket without Stripe. Paid tickets keep their list price and any applicable TapIn coupon. A price mismatch stops checkout before the sign-in link is issued.

---

## Running the full journey against a dev TapIn API

1. **Configure `.env.local`:**
   ```bash
   AUTH_SECRET=$(openssl rand -base64 32)
   AUTH_URL=http://localhost:3000

   # Real Google OAuth (required to test verified-email trusted-partner sign-in)
   GOOGLE_CLIENT_ID=<your-google-oauth-client-id>
   GOOGLE_CLIENT_SECRET=<your-google-oauth-client-secret>

   # Local SQLite database (auto-bootstraps tables + 6 fictional celebrities + ACMEFREE)
   TURSO_DATABASE_URL=file:./data/acmefans.db

   # Point at a dev TapIn Developer API and matching web app origin
   TAPIN_API_KEY=<your-dev-partner-api-key>
   TAPIN_API_URL=https://<your-dev-tapin-api>
   TAPIN_WEB_ORIGIN=https://<your-dev-tapin-web>
   TAPIN_COMMUNITY_PREFIX=acmefans_dev
   ```
   Make sure `http://localhost:3000/api/auth/callback/google` is listed as an Authorized Redirect URI in your Google OAuth client, and confirm with TapIn staff that your dev key has the **trusted partner** setting enabled if you want verified Google emails to create full TapIn accounts.

2. **Install dependencies and run checks:**
   ```bash
   bun install
   bun test
   bun run typecheck
   bun run dev
   ```

3. **Walk the complete fan + host journey on <http://localhost:3000>:**
   - **Sign in with Google** at `/signin` so AcmeFans captures Google's `email_verified` flag.
   - **Apply `ACMEFREE`** in the top banner to drop 1:1 sessions to **$0**.
   - **Book a 1:1** on any talent page (e.g. `/talent/elena-vance`) and click **Claim Free 1:1 Ticket ($0)**.
     - If the celebrity's TapIn community is still being provisioned (`202` / `setupStatus: "pending"`), AcmeFans displays *"This celebrity's room is being set up"*, keeps your booking state across page reloads, checks again every 30 seconds, and opens My Sessions once ready.
   - **Enter the live room** from `/bookings` → **Enter Live Room** to verify invisible SSO back into the same TapIn account with no second sign-up.
   - **Test the host studio** with an allowlisted verified account at `/studio`: publish a new bookable 1:1 event (also idempotent across slow setup) and click **Go Live** to open the celebrity's Host Green Room with your verified host email.

---

## Deploying to Vercel with Turso and Google

1. **Create a free Turso database:**
   ```bash
   turso db create acmefans
   turso db show acmefans --url
   turso db tokens create acmefans
   ```
2. **Create a free Google OAuth Client ID:**
   - Open [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials) -> **Create OAuth client ID** (Web application).
   - Add Authorized Redirect URI: `https://<your-domain>/api/auth/callback/google`.
3. **Deploy to Vercel Hobby:**
   - Import `gigaverse-app/acmefans` in Vercel.
   - Add environment variables: `AUTH_SECRET`, `AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `TAPIN_API_KEY`.
   - Configure the webhook, snapshot, callback origin and recovery schedule above. Check your plan’s sandbox duration and usage limits.
   - Tables and the 6 sample celebrities + `ACMEFREE` coupon bootstrap automatically on first request.

---

## Project structure

```text
src/
├── db/
│   ├── schema.ts          # Auth.js users + celebrities, slots, coupons, bookings
│   ├── seed-data.ts       # 6 fictional celebrities + ACMEFREE 100%-off promo
│   └── index.ts           # Turso / local SQLite client + auto-bootstrap
├── lib/
│   ├── auth.ts            # Auth.js v5 (Google OAuth + DrizzleAdapter)
│   └── tapin.ts           # Server-only TapIn Developer API client (communities, events, SSO)
├── app/
│   ├── page.tsx           # Fan marketplace with category filters & promo pricing
│   ├── talent/[slug]/     # Celebrity profile & 1:1 slot + coupon booking
│   ├── bookings/          # Fan "My Sessions" dashboard + Enter Live Room SSO
│   ├── studio/            # Celebrity POV: publish paid 1:1 events & Go Live
│   ├── signin/            # Google OAuth sign-in
│   └── api/               # Bookings, coupon validation, live room SSO redirect, studio
└── public/avatars/        # Bespoke SVG celebrity portraits (zero external image deps)
```

---

## License

The application code is licensed under [MIT](./LICENSE). The [Poppy demo video](https://www.youtube.com/watch?v=Kb4dd_aWmok) is a separate third-party asset.
