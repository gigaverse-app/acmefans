import { sql } from "drizzle-orm";
import { index, uniqueIndex, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { AdapterAccountType } from "next-auth/adapters";

// ---------------------------------------------------------------------------
// Auth.js v5 tables (persisted in Turso cloud SQLite or local SQLite)
// ---------------------------------------------------------------------------

export const users = sqliteTable("user", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: integer("emailVerified", { mode: "timestamp_ms" }),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const fanUsernames = sqliteTable("fan_usernames", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  username: text("username").notNull().unique(),
});

export const accounts = sqliteTable(
  "account",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => [
    primaryKey({
      columns: [account.provider, account.providerAccountId],
    }),
  ],
);

export const sessions = sqliteTable("session", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: integer("expires", { mode: "timestamp_ms" }).notNull(),
});

export const verificationTokens = sqliteTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: integer("expires", { mode: "timestamp_ms" }).notNull(),
  },
  (verificationToken) => [
    primaryKey({
      columns: [verificationToken.identifier, verificationToken.token],
    }),
  ],
);

// ---------------------------------------------------------------------------
// AcmeFans marketplace tables
// ---------------------------------------------------------------------------

export const celebrities = sqliteTable("celebrities", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  tagline: text("tagline").notNull(),
  category: text("category").notNull(),
  bio: text("bio").notNull(),
  avatarUrl: text("avatar_url").notNull(),
  accentColor: text("accent_color").notNull(),
  location: text("location").notNull(),
  rating: text("rating").notNull().default("5.0"),
  reviewCount: integer("review_count").notNull().default(24),
  sessionDurationMinutes: integer("session_duration_minutes").notNull().default(15),
  priceCents: integer("price_cents").notNull(),
  isLiveNow: integer("is_live_now", { mode: "boolean" }).notNull().default(false),
  featured: integer("featured", { mode: "boolean" }).notNull().default(false),
  topicsJson: text("topics_json").notNull().default("[]"),
  reviewsJson: text("reviews_json").notNull().default("[]"),
  tapinCommunityHandle: text("tapin_community_handle").notNull(),
  tapinCouponCode: text("tapin_coupon_code"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sessionSlots = sqliteTable("session_slots", {
  id: text("id").primaryKey(),
  celebrityId: text("celebrity_id")
    .notNull()
    .references(() => celebrities.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description").notNull(),
  startsAt: text("starts_at").notNull(),
  endsAt: text("ends_at").notNull(),
  timezone: text("timezone").notNull().default("America/New_York"),
  priceCents: integer("price_cents").notNull(),
  status: text("status").notNull().default("open"), // open | booked | live | completed
  tapinScheduledEventId: text("tapin_scheduled_event_id"),
  tapinPaidTicketId: text("tapin_paid_ticket_id"),
  tapinFreeTicketId: text("tapin_free_ticket_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
}, table => [
  uniqueIndex("instant_offer").on(table.celebrityId).where(sql`status = 'open' AND id GLOB 'instant-*'`),
]);

// Bookable slot IDs may change on edits. Only the window and local start are durable.
export const bookableWindows = sqliteTable("bookable_windows", {
  slotId: text("slot_id").primaryKey().references(() => sessionSlots.id, { onDelete: "cascade" }),
  communityHandle: text("community_handle").notNull(),
  availabilityId: text("availability_id").notNull(),
});

export const coupons = sqliteTable("coupons", {
  code: text("code").primaryKey(),
  description: text("description").notNull(),
  percentOff: integer("percent_off").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  tapinCouponCode: text("tapin_coupon_code"),
});

export const bookings = sqliteTable("bookings", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  celebrityId: text("celebrity_id")
    .notNull()
    .references(() => celebrities.id, { onDelete: "cascade" }),
  slotId: text("slot_id")
    .notNull()
    .references(() => sessionSlots.id, { onDelete: "cascade" }),
  originalPriceCents: integer("original_price_cents").notNull(),
  discountCents: integer("discount_cents").notNull().default(0),
  finalPriceCents: integer("final_price_cents").notNull(),
  couponCode: text("coupon_code"),
  status: text("status").notNull().default("pending_checkout"), // pending_checkout | ticket_issued | confirmed | live | completed
  tapinScheduledEventId: text("tapin_scheduled_event_id"),
  tapinTicketId: text("tapin_ticket_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
}, table => [index("bookings_slot").on(table.slotId)]);

export type Celebrity = typeof celebrities.$inferSelect;
export type SessionSlot = typeof sessionSlots.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type Coupon = typeof coupons.$inferSelect;

// Extra state only exists for checkouts created under the verified fulfillment contract.
// Legacy "confirmed" rows are retained but cannot serve as proof of a fulfilled ticket.
export const ticketSessions = sqliteTable("ticket_sessions", {
  bookingId: text("booking_id").primaryKey().references(() => bookings.id, { onDelete: "cascade" }),
  communityHandle: text("community_handle").notNull(),
  eventId: text("event_id").notNull().unique(),
  purchaseId: text("purchase_id").unique(),
  phase: text("phase", { enum: ["pending", "scheduled", "queued", "starting", "live", "ending", "ended"] }).notNull().default("pending"),
  deadline: integer("deadline").notNull(),
  leaseUntil: integer("lease_until").notNull().default(0),
  callbackHash: text("callback_hash"),
  sandbox: text("sandbox"),
  // The TapIn `eventId` of the livestream that `broadcast/start` returned.
  roomId: text("room_id"),
});

export type TicketSession = typeof ticketSessions.$inferSelect;
