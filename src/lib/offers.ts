import { and, asc, eq, gt, ne, notExists, or, sql } from "drizzle-orm";
import { db, libsqlClient } from "@/db";
import { bookings, celebrities, sessionSlots, ticketSessions } from "@/db/schema";

const minute = 60_000;
export const instantMinutes = 5;
export const instantDurationMs = instantMinutes * minute;
export const isInstant = (id: string) => id.startsWith("instant-");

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
  const start = Math.ceil(now / minute) * minute + 4 * minute;
  await libsqlClient.batch([
    {
      sql: `DELETE FROM session_slots WHERE status = 'open' AND id GLOB 'instant-*'
            AND (starts_at <= ? OR starts_at > ? OR starts_at NOT LIKE '%:00.000Z'
                 OR ends_at <> strftime('%Y-%m-%dT%H:%M:%fZ', starts_at, ?))
            AND NOT EXISTS (SELECT 1 FROM bookings WHERE slot_id = session_slots.id)`,
      args: [new Date(now + 2 * minute).toISOString(), new Date(now + 15 * minute).toISOString(), `+${instantMinutes} minutes`],
    },
    {
      // A short room may end before its reserved calendar slot. Find the earliest
      // non-overlapping window, including checkouts the buyer has abandoned.
      sql: `WITH RECURSIVE candidates(t) AS (
              SELECT ? UNION ALL SELECT t + 60 FROM candidates WHERE t + 60 <= ?
            ), offers AS (
              SELECT c.id, c.name, c.price_cents, min(t) AS start
              FROM celebrities c CROSS JOIN candidates
              WHERE c.is_live_now = 1 AND NOT EXISTS (
                SELECT 1 FROM session_slots s JOIN bookings b ON b.slot_id = s.id
                WHERE s.celebrity_id = c.id AND unixepoch(s.starts_at) < t + ?
                  AND unixepoch(s.ends_at) > t
              ) GROUP BY c.id
            )
            INSERT OR IGNORE INTO session_slots (id, celebrity_id, title, description, starts_at, ends_at, price_cents)
            SELECT 'instant-' || lower(hex(randomblob(16))), id, 'Instant 1:1 with ' || name,
              'Demo session with a prerecorded host', strftime('%Y-%m-%dT%H:%M:%fZ', start, 'unixepoch'),
              strftime('%Y-%m-%dT%H:%M:%fZ', start + ?, 'unixepoch'), price_cents FROM offers`,
      args: [start / 1000, Math.floor((now + 15 * minute) / 1000), instantDurationMs / 1000, instantDurationMs / 1000],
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
