import fs from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { and, count, eq, notExists } from "drizzle-orm";

import * as schema from "./schema";
import { buildUpcomingSlots, communityHandleFor, PROMO_COUPON_CODE, SEED_CELEBRITIES } from "./seed-data";

const databaseUrl = process.env.TURSO_DATABASE_URL || "file:./data/acmefans.db";

if (databaseUrl.startsWith("file:")) {
  const filePath = databaseUrl.slice("file:".length);
  const dir = path.dirname(path.resolve(process.cwd(), filePath));
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export const libsqlClient = createClient({
  url: databaseUrl,
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

export const db = drizzle(libsqlClient, { schema });

let initializedPromise: Promise<void> | null = null;

async function bootstrapDatabase(): Promise<void> {
  await libsqlClient.executeMultiple(`
    CREATE TABLE IF NOT EXISTS "user" (
      "id" text PRIMARY KEY NOT NULL,
      "name" text,
      "email" text UNIQUE,
      "emailVerified" integer,
      "image" text,
      "created_at" integer NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS fan_usernames (
      user_id text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
      username text NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS "account" (
      "userId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
      "type" text NOT NULL,
      "provider" text NOT NULL,
      "providerAccountId" text NOT NULL,
      "refresh_token" text,
      "access_token" text,
      "expires_at" integer,
      "token_type" text,
      "scope" text,
      "id_token" text,
      "session_state" text,
      PRIMARY KEY("provider", "providerAccountId")
    );

    CREATE TABLE IF NOT EXISTS "session" (
      "sessionToken" text PRIMARY KEY NOT NULL,
      "userId" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
      "expires" integer NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "verificationToken" (
      "identifier" text NOT NULL,
      "token" text NOT NULL,
      "expires" integer NOT NULL,
      PRIMARY KEY("identifier", "token")
    );

    CREATE TABLE IF NOT EXISTS "celebrities" (
      "id" text PRIMARY KEY NOT NULL,
      "slug" text NOT NULL UNIQUE,
      "name" text NOT NULL,
      "tagline" text NOT NULL,
      "category" text NOT NULL,
      "bio" text NOT NULL,
      "avatar_url" text NOT NULL,
      "accent_color" text NOT NULL,
      "location" text NOT NULL,
      "rating" text NOT NULL DEFAULT '5.0',
      "review_count" integer NOT NULL DEFAULT 24,
      "session_duration_minutes" integer NOT NULL DEFAULT 15,
      "price_cents" integer NOT NULL,
      "is_live_now" integer NOT NULL DEFAULT 0,
      "featured" integer NOT NULL DEFAULT 0,
      "topics_json" text NOT NULL DEFAULT '[]',
      "reviews_json" text NOT NULL DEFAULT '[]',
      "tapin_community_handle" text NOT NULL,
      "tapin_coupon_code" text,
      "created_at" integer NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS "session_slots" (
      "id" text PRIMARY KEY NOT NULL,
      "celebrity_id" text NOT NULL REFERENCES "celebrities"("id") ON DELETE CASCADE,
      "title" text NOT NULL,
      "description" text NOT NULL,
      "starts_at" text NOT NULL,
      "ends_at" text NOT NULL,
      "timezone" text NOT NULL DEFAULT 'America/New_York',
      "price_cents" integer NOT NULL,
      "status" text NOT NULL DEFAULT 'open',
      "tapin_scheduled_event_id" text,
      "tapin_paid_ticket_id" text,
      "tapin_free_ticket_id" text,
      "created_at" integer NOT NULL DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS bookable_windows (
      slot_id text PRIMARY KEY NOT NULL REFERENCES session_slots(id) ON DELETE CASCADE,
      community_handle text NOT NULL,
      availability_id text NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "coupons" (
      "code" text PRIMARY KEY NOT NULL,
      "description" text NOT NULL,
      "percent_off" integer NOT NULL,
      "active" integer NOT NULL DEFAULT 1,
      "tapin_coupon_code" text
    );

    CREATE TABLE IF NOT EXISTS "bookings" (
      "id" text PRIMARY KEY NOT NULL,
      "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
      "celebrity_id" text NOT NULL REFERENCES "celebrities"("id") ON DELETE CASCADE,
      "slot_id" text NOT NULL REFERENCES "session_slots"("id") ON DELETE CASCADE,
      "original_price_cents" integer NOT NULL,
      "discount_cents" integer NOT NULL DEFAULT 0,
      "final_price_cents" integer NOT NULL,
      "coupon_code" text,
      "status" text NOT NULL DEFAULT 'pending_checkout',
      "tapin_scheduled_event_id" text,
      "tapin_ticket_id" text,
      "created_at" integer NOT NULL DEFAULT (unixepoch() * 1000)
    );
    CREATE TABLE IF NOT EXISTS "ticket_sessions" (
      booking_id text PRIMARY KEY NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      community_handle text NOT NULL,
      event_id text NOT NULL UNIQUE,
      purchase_id text UNIQUE,
      phase text NOT NULL DEFAULT 'pending',
      deadline integer NOT NULL,
      lease_until integer NOT NULL DEFAULT 0,
      callback_hash text,
      sandbox text,
      room_id text
    );
    CREATE INDEX IF NOT EXISTS bookings_slot ON bookings(slot_id);
    CREATE UNIQUE INDEX IF NOT EXISTS instant_offer ON session_slots(celebrity_id)
      WHERE status = 'open' AND id GLOB 'instant-*';
  `);

  const [{ value: celebCount }] = await db.select({ value: count() }).from(schema.celebrities);
  if (celebCount === 0) {
    for (const celeb of SEED_CELEBRITIES) {
      await db
        .insert(schema.celebrities)
        .values({
          id: celeb.id,
          slug: celeb.slug,
          name: celeb.name,
          tagline: celeb.tagline,
          category: celeb.category,
          bio: celeb.bio,
          avatarUrl: celeb.avatarUrl,
          accentColor: celeb.accentColor,
          location: celeb.location,
          rating: celeb.rating,
          reviewCount: celeb.reviewCount,
          sessionDurationMinutes: celeb.sessionDurationMinutes,
          priceCents: celeb.priceCents,
          isLiveNow: celeb.isLiveNow,
          featured: celeb.featured,
          topicsJson: JSON.stringify(celeb.topics),
          reviewsJson: JSON.stringify(celeb.reviews),
          tapinCommunityHandle: communityHandleFor(celeb.handleSuffix),
        })
        .onConflictDoNothing();

      for (const slot of buildUpcomingSlots(celeb)) {
        await db.insert(schema.sessionSlots).values(slot).onConflictDoNothing();
      }
    }
  } else {
    // Keep seeded community handles in sync with TAPIN_COMMUNITY_PREFIX when switching universes/environments.
    for (const celeb of SEED_CELEBRITIES) {
      const expectedHandle = communityHandleFor(celeb.handleSuffix);
      const [existing] = await db
        .select({ handle: schema.celebrities.tapinCommunityHandle })
        .from(schema.celebrities)
        .where(eq(schema.celebrities.id, celeb.id))
        .limit(1);

      if (existing && existing.handle !== expectedHandle) {
        await db
          .update(schema.celebrities)
          .set({ tapinCommunityHandle: expectedHandle })
          .where(eq(schema.celebrities.id, celeb.id));
        await db
          .update(schema.sessionSlots)
          .set({
            tapinScheduledEventId: null,
            tapinPaidTicketId: null,
            tapinFreeTicketId: null,
          })
          .where(and(
            eq(schema.sessionSlots.celebrityId, celeb.id),
            eq(schema.sessionSlots.status, "open"),
            notExists(db.select().from(schema.bookings).where(eq(schema.bookings.slotId, schema.sessionSlots.id))),
          ));
      }
    }
  }

  await db
    .insert(schema.coupons)
    .values({
      code: PROMO_COUPON_CODE,
      description: "Launch promo — 100% off any 1:1 celebrity session ($0 today)",
      percentOff: 100,
      active: true,
    })
    .onConflictDoNothing();
}

export async function ensureDbReady(): Promise<void> {
  if (!initializedPromise) {
    initializedPromise = bootstrapDatabase().catch((err) => {
      initializedPromise = null;
      throw err;
    });
  }
  await initializedPromise;
}
