# AcmeFans

An open-source [intro.live](https://intro.live) clone where fans book paid **1:1 live video sessions** with their favorite celebrities — with ticketing, checkout, and live video rooms powered invisibly by the **TapIn Developer API**.

Fans sign in once with **Google** on AcmeFans, apply the page banner promo code (**`ACMEFREE`**) to drop any 1:1 session to **$0**, claim their ticket on TapIn, and enter the 1:1 live room on TapIn — **without ever creating a separate TapIn account**.

---

## How it works

```text
Fan signs in with Google on AcmeFans (persisted in Turso cloud SQLite)
  │
  ├─► Applies promo banner code ACMEFREE ($150 ──► $0)
  │
  ├─► Clicks "Claim Free 1:1 Ticket ($0)"
  │     AcmeFans server ── POST /v1/communities                                  ──► TapIn
  │     AcmeFans server ── POST /v1/communities/{handle}/scheduled-events        ──► TapIn
  │     AcmeFans server ── POST /v1/communities/{handle}/sign-in-links           ──► TapIn
  │                         { user: { id, name }, role: "viewer",
  │                           scheduledEventId, ticketId }
  │     AcmeFans server ── redirects browser to one-time handoff URL             ──► TapIn Checkout ($0)
  │
  └─► Clicks "Enter Live Room" in My Sessions
        AcmeFans server ── POST /v1/communities/{handle}/sign-in-links           ──► TapIn
                            { user: { id, name }, role: "viewer" }
        AcmeFans server ── redirects browser to one-time handoff URL             ──► TapIn Live Room
```

- **Zero separate signup:** TapIn's Partner Sign-In (`POST /v1/communities/{handle}/sign-in-links`) maps AcmeFans' permanent `user.id` to a TapIn account automatically on first visit and reuses it on every future session.
- **Zero TapIn branding in the fan UI:** Fans browse talent, apply `ACMEFREE`, book, and enter live rooms inside AcmeFans' storefront.
- **100% Free-Tier Cloud Stack:** No paid databases, no paid auth SaaS, no server maintenance.

---

## Free-tier cloud architecture

| Layer | Service | Free Tier & Persistence |
| --- | --- | --- |
| **Web app & API** | [Next.js 15](https://nextjs.org) on [Vercel Hobby](https://vercel.com) | Free forever for open-source / hobby projects |
| **Database** | [Turso](https://turso.tech) (cloud libSQL / SQLite) + Drizzle ORM | 500 DBs, 5 GB storage, **never pauses**, registered users & bookings persist permanently across deploys |
| **Authentication** | [Auth.js v5](https://authjs.dev) + **Google OAuth** | Free forever via Google Cloud Console; users stored in Turso |
| **Ticketing & Live Video** | TapIn Developer API (`communities`, `scheduled-events`, `sign-in-links`) | Single server-side PAT (`TAPIN_API_KEY`); built-in local sandbox mode when unset |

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
```

Required PAT permissions (enabled by TapIn staff on your Developer API key):
- Scope covering future communities (`all_owned` or `all_in_universe`)
- **Create communities** (`POST /v1/communities`)
- **Sign in partner users** (`POST /v1/communities/{handle}/sign-in-links`)

> **How `$0` coupons work with TapIn:**
> TapIn enforces a `$0.50` minimum on discounted paid tickets (`COUPON_PRICE_ERROR`), and supports true `$0` interactive tickets via zero-price ticket claiming. When AcmeFans provisions a celebrity's 1:1 scheduled event on TapIn, it attaches a `$0` promo ticket tier alongside the paid tier so fans who apply `ACMEFREE` claim their 1:1 ticket on TapIn at **$0** with no credit card required.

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
