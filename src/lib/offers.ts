import { and, asc, eq, gt, ne, notExists, or, sql } from "drizzle-orm";
import { tapInUserFromSession, type TapInSessionUserLike } from "@/lib/auth-verified-email";
import { db, libsqlClient } from "@/db";
import { bookings, celebrities, sessionSlots, ticketSessions } from "@/db/schema";

const minute = 60_000;
export const instantMinutes = 5;
export const instantDurationMs = instantMinutes * minute;
export const isInstant = (id: string) => id.startsWith("instant-");

// A verified email that belongs to an independent TapIn account can select
// that account without a partner identity. Instant fulfillment must be able
// to correlate the same external ID for checkout, resume and viewer entry.
export function bookingViewer(user: TapInSessionUserLike, slotId: string) {
  return tapInUserFromSession(isInstant(slotId) ? { id: user.id, name: user.name, username: user.username } : user);
}

// TapIn allows one room per community. Use the same predicate for presentation
// and the transactional slot claim. Only an unfulfilled reservation can expire
// locally. A host must positively finish cleanup before another can be sold.
export function communityIdle(celebrityId: string | typeof celebrities.id, now = Date.now()) {
  return notExists(db.select().from(ticketSessions)
    .innerJoin(bookings, eq(bookings.id, ticketSessions.bookingId))
    .where(and(eq(bookings.celebrityId, celebrityId),
      sql`${bookings.slotId} GLOB 'instant-*'`,
      ne(ticketSessions.phase, "ended"),
      or(ne(ticketSessions.phase, "pending"), gt(ticketSessions.deadline, now)),
    )));
}

// insert-or-ignore and the partial unique index serialize simultaneous home/profile
// refreshes. Replace only unused inventory. A checkout always keeps its own event.
export async function availableSlots(celebrityId?: string, now = Date.now()) {
  const start = now + 10 * minute;
  await libsqlClient.batch([
    {
      sql: `DELETE FROM session_slots WHERE status = 'open' AND id GLOB 'instant-*'
            AND (starts_at <= ? OR starts_at > ? OR ends_at <> strftime('%Y-%m-%dT%H:%M:%fZ', starts_at, ?))
            AND NOT EXISTS (SELECT 1 FROM bookings WHERE slot_id = session_slots.id)`,
      args: [new Date(now + 2 * minute).toISOString(), new Date(now + 15 * minute).toISOString(), `+${instantMinutes} minutes`],
    },
    {
      sql: `INSERT OR IGNORE INTO session_slots (id, celebrity_id, title, description, starts_at, ends_at, price_cents)
            SELECT 'instant-' || lower(hex(randomblob(16))), id, 'Instant 1:1 with ' || name,
              'Demo session with a prerecorded host', ?, ?, price_cents
            FROM celebrities WHERE is_live_now = 1`,
      args: [new Date(start).toISOString(), new Date(start + instantDurationMs).toISOString()],
    },
  ], "write");

  return db.select({ slot: sessionSlots }).from(sessionSlots)
    .innerJoin(celebrities, eq(celebrities.id, sessionSlots.celebrityId))
    .where(and(
      celebrityId ? eq(celebrities.id, celebrityId) : undefined,
      eq(sessionSlots.status, "open"),
      gt(sessionSlots.startsAt, new Date(now).toISOString()),
      or(eq(celebrities.isLiveNow, false),
        and(sql`${sessionSlots.id} GLOB 'instant-*'`, communityIdle(celebrities.id, now)),
        gt(sessionSlots.startsAt, new Date(now + 15 * minute).toISOString())),
      notExists(db.select().from(bookings).where(eq(bookings.slotId, sessionSlots.id))),
    )).orderBy(asc(sessionSlots.startsAt)).then(rows => rows.map(({ slot }) => slot));
}
