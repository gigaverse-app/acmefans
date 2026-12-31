import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { Webhook } from "svix";
import { z } from "zod";

import { db, ensureDbReady } from "@/db";
import { bookings, celebrities, ticketSessions, users } from "@/db/schema";
import { fanExternalId } from "@/lib/auth-verified-email";
import { reconcile } from "@/lib/broadcast";
import { instantDurationMs, isInstant } from "@/lib/offers";

export const maxDuration = 60;
const identifier = z.string().min(1);
const fulfillment = z.object({
  type: z.literal("ticket.fulfilled"), schemaVersion: z.literal(1),
  community: z.object({ handle: identifier }),
  data: z.object({
    scheduledEventId: identifier, purchaseId: identifier,
    ticketDefinitionId: identifier.nullable(), purchaserExternalId: identifier.nullable(),
  }),
});
const reply = (status = 204) => new Response(null, { status });

export async function POST(request: Request) {
  const secret = process.env.TAPIN_WEBHOOK_SECRET;
  if (!secret) return reply(503);
  let payload: unknown;
  try {
    const raw = await request.text();
    new Webhook(secret).verify(raw, Object.fromEntries(request.headers));
    payload = JSON.parse(raw);
  } catch {
    return reply(401);
  }
  if (z.object({ type: z.string() }).safeParse(payload).data?.type !== "ticket.fulfilled") return reply();
  const parsed = fulfillment.safeParse(payload);
  if (!parsed.success) return reply(400);
  const communityHandle = parsed.data.community.handle;
  const { scheduledEventId, purchaseId, ticketDefinitionId, purchaserExternalId } = parsed.data.data;
  if (!ticketDefinitionId) return reply();

  try {
    await ensureDbReady();
    // Each reservation owns one unique event with a single interactive seat.
    // An existing TapIn account may have no partner ID. A signed null proves
    // the seat sold, not who bought it. TapIn checks the actual ticket on entry.
    const [row] = await db.select({ ticket: ticketSessions, booking: bookings })
      .from(ticketSessions).innerJoin(bookings, eq(bookings.id, ticketSessions.bookingId))
      .innerJoin(celebrities, eq(celebrities.id, bookings.celebrityId))
      .innerJoin(users, eq(users.id, bookings.userId))
      .where(and(
        eq(ticketSessions.communityHandle, communityHandle), eq(celebrities.tapinCommunityHandle, communityHandle),
        eq(ticketSessions.eventId, scheduledEventId), eq(bookings.tapinScheduledEventId, scheduledEventId),
        eq(bookings.tapinTicketId, ticketDefinitionId),
        isNotNull(users.emailVerified),
      ));
    if (!row) return reply();
    const { ticket, booking } = row;
    if (purchaserExternalId !== null && purchaserExternalId !== fanExternalId(booking.userId)) return reply();
    if (ticket.purchaseId && ticket.purchaseId !== purchaseId) return reply();
    if (ticket.phase === "pending") {
      const instant = isInstant(booking.slotId);
      await db.transaction(async tx => {
        // Only the first verified fulfillment starts the timer. Retries reuse its deadline.
        const now = Date.now();
        const [won] = await tx.update(ticketSessions).set({
          purchaseId, phase: instant ? "queued" : "scheduled",
          deadline: instant ? now + instantDurationMs : ticket.deadline,
        }).where(and(eq(ticketSessions.bookingId, booking.id), isNull(ticketSessions.purchaseId),
          eq(ticketSessions.phase, "pending"), gt(ticketSessions.deadline, now))).returning();
        if (won) await tx.update(bookings).set({
          status: purchaserExternalId === null ? "ticket_issued" : "confirmed",
        }).where(eq(bookings.id, booking.id));
      });
    }
    await reconcile(booking.id);
    return reply();
  } catch {
    // Svix retries transient failures. Never echo credentials or SDK error bodies.
    return reply(503);
  }
}
