# AcmeFans

An open-source [intro.live](https://intro.live) clone where fans book paid **1:1 live video sessions** with their favorite celebrities — with ticketing, checkout, and live video rooms powered invisibly by the **TapIn Developer API**.

Fans sign in once with **Google** on AcmeFans, apply the page banner promo code (**`ACMEFREE`**) to drop any 1:1 session to **$0**, claim their ticket on TapIn, and enter the 1:1 live room on TapIn — **without ever creating a separate TapIn account**.

---

## Developer API examples

[Send a finished recording to OpusClip with n8n](examples/recording-to-opusclip/README.md) walks through signed webhooks, UTC project names, duplicate deliveries and safe retries. This standalone example is optional.

## How it works

```text
Fan signs in with Google on AcmeFans (email + Google email_verified persisted in Turso/SQLite)
  │
  ├─► Applies promo banner code ACMEFREE ($150 ──► $0)
  │
  ├─► Clicks "Claim Free 1:1 Ticket ($0)"
  │     AcmeFans server ── POST /v1/communities                                  ──► TapIn
  │                         (201/409 ready; 202 pending -> calm wait, recheck every 30s)
  │     AcmeFans server ── POST /v1/communities/{handle}/scheduled-events        ──► TapIn
  │     AcmeFans server ── POST /v1/communities/{handle}/sign-in-links           ──► TapIn
  │                         { user: { id, firstName, lastName, email* },
  │                           role: "viewer", scheduledEventId, ticketId }
  │                         *email is sent only when Google marked it verified
  │     AcmeFans server ── redirects browser to one-time handoff URL             ──► TapIn Checkout ($0)
  │
  └─► Clicks "Enter Live Room" in My Sessions (or "Go Live" in /studio as host)
        AcmeFans server ── POST /v1/communities/{handle}/sign-in-links           ──► TapIn
                            { user: { id, firstName, lastName, email* },
                              role: "viewer" | "host" }
        AcmeFans server ── redirects browser to one-time handoff URL             ──► TapIn Live Room
```

- **Zero separate signup:** TapIn's Partner Sign-In (`POST /v1/communities/{handle}/sign-in-links`) maps AcmeFans' permanent `user.id` to a TapIn account automatically on first visit and reuses it on every future session. When your key has TapIn's **trusted partner** setting enabled and you pass a verified email, TapIn creates a full verified account instead of a guest.
- **Calm slow-setup handling:** Provisioning a brand-new TapIn community can take longer than one request. When `POST /v1/communities` returns `202 Accepted` (`setupStatus: "pending"`, `Retry-After: 30`), AcmeFans shows *"This celebrity's room is being set up"*, preserves your booking or studio slot across reloads with stable idempotency keys, checks again every 30 seconds, and continues automatically once ready.
- **Zero TapIn branding in the fan UI:** Fans browse talent, apply `ACMEFREE`, book, and enter live rooms inside AcmeFans' storefront.
- **100% Free-Tier Cloud Stack:** No paid databases, no paid auth SaaS, no server maintenance.

---

## Free-tier cloud architecture

| Layer | Service | Free Tier & Persistence |
| --- | --- | --- |
| **Web app & API** | [Next.js 15](https://nextjs.org) on [Vercel Hobby](https://vercel.com) | Free forever for open-source / hobby projects |
| **Database** | [Turso](https://turso.tech) (cloud libSQL / SQLite) + Drizzle ORM | 500 DBs, 5 GB storage, **never pauses**, registered users & bookings persist permanently across deploys |
| **Authentication** | [Auth.js v5](https://authjs.dev) + **Google OAuth** | Free forever via Google Cloud Console; users stored in Turso |
| **Ticketing & Live Video** | TapIn Developer API (`communities`, `scheduled-events`, `sign-in-links`) | Single server-side PAT (`TAPIN_API_KEY`) |

> **Why Turso instead of a local SQLite file on Vercel?**
> Serverless deployments have ephemeral disks, so a local `.db` file would vanish on every cold start. Turso runs managed cloud SQLite over HTTPS (`libsql://...`), so every fan who signs up with Google and every booking is stored durably in the cloud — while locally `TURSO_DATABASE_URL=file:./data/acmefans.db` works out of the box with zero cloud setup.

---

## Quick start (local, 30 seconds)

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
3. Sign in (Google OAuth when configured, or 1-click **Demo Fan** locally).
4. Click **Claim Free 1:1 Ticket ($0)** -> complete checkout -> **Enter Live Room**.
5. Visit **`/studio`** to publish a new bookable 1:1 event or open a celebrity's **Host Green Room**.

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
   - **Sign in partner users** (`POST /v1/communities/{handle}/sign-in-links`).
   - **Trusted partner** setting (required for TapIn to accept verified emails). Without the **trusted partner** setting enabled on your API key, TapIn ignores the `email` field and creates an anonymous guest account instead.
2. **Only send verified emails:**
   - Verify the user's email address on your side before sending `user.email` to `POST /v1/communities/{handle}/sign-in-links`.
   - AcmeFans checks Google OIDC's `email_verified === true` claim, stores the verification timestamp in the database and session, and sends `user.email` for both fans and studio hosts **only** when Google verified it. Local demo sign-in accounts and unverified addresses never send `email`.
   - When your key has **trusted partner** enabled and the address is unused on TapIn, TapIn creates a full account with a verified email (no guest limits, and the user can sign in to TapIn directly later). If the address already belongs to a pre-existing TapIn account that your partner key did not create, TapIn still requires the account owner to confirm via an emailed code.
3. **Handle slow community setup gracefully (`202 Accepted`):**
   - `POST /v1/communities` waits briefly for setup and returns `201 Created` (`setupStatus: "ready"`) when ready, `409 Conflict` if the handle or name is taken, or `202 Accepted` (`setupStatus: "pending"`, `Retry-After: 30`) when setup is still running in the background.
   - On `409`, look for your handle in `GET /v1/communities`. If it is listed, the community is yours and ready to use. If not, another TapIn community has that name or handle, so choose a different one. Community names are unique across TapIn.
   - Treat `202` as normal progress rather than an error: show a calm waiting state, check again every 30 seconds (surviving page reloads), and reuse deterministic idempotency keys so retrying never loses or duplicates bookings or scheduled events.

> **How `$0` coupons work with TapIn:**
> TapIn enforces a `$0.50` minimum on discounted paid tickets (`COUPON_PRICE_ERROR`), and supports true `$0` interactive tickets via zero-price ticket claiming. When AcmeFans provisions a celebrity's 1:1 scheduled event on TapIn, it attaches a `$0` promo ticket tier alongside the paid tier so fans who apply `ACMEFREE` claim their 1:1 ticket on TapIn at **$0** with no credit card required.

---

## Running the full journey against a dev TapIn API

1. **Configure `.env.local`:**
   ```bash
   AUTH_SECRET=$(openssl rand -base64 32)
   AUTH_URL=http://localhost:3000

   # Real Google OAuth (required to test verified-email trusted-partner sign-in)
   GOOGLE_CLIENT_ID=<your-google-oauth-client-id>
   GOOGLE_CLIENT_SECRET=<your-google-oauth-client-secret>
   ENABLE_DEMO_AUTH=true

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
   - **Sign in with Google** at `/signin` so AcmeFans captures Google's `email_verified` flag (or use local Demo Fan to verify that unverified emails are withheld and TapIn falls back to a guest session).
   - **Apply `ACMEFREE`** in the top banner to drop 1:1 sessions to **$0**.
   - **Book a 1:1** on any talent page (e.g. `/talent/elena-vance`) and click **Claim Free 1:1 Ticket ($0)**.
     - If the celebrity's TapIn community is still being provisioned (`202` / `setupStatus: "pending"`), AcmeFans displays *"This celebrity's room is being set up"*, keeps your booking state across page reloads, checks again every 30 seconds, and redirects straight to TapIn checkout automatically once ready.
   - **Enter the live room** from `/bookings` → **Enter Live Room** to verify invisible SSO back into the same TapIn account with no second sign-up.
   - **Test the host studio** at `/studio`: publish a new bookable 1:1 event (also idempotent across slow setup) and click **Go Live** to open the celebrity's Host Green Room with your verified host email.

---

## Deploying to free-tier cloud (Vercel + Turso + Google)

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
   - Add environment variables: `AUTH_SECRET`, `AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `TAPIN_API_KEY` (and set `ENABLE_DEMO_AUTH=false` for Google-only production).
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
│   ├── auth.ts            # Auth.js v5 (Google OAuth + DrizzleAdapter + local demo login)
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

[MIT](./LICENSE)
