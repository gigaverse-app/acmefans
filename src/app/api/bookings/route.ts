import { and, eq, gt, notExists } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { db, ensureDbReady } from "@/db";
import { bookings, celebrities, coupons, sessionSlots, ticketSessions } from "@/db/schema";
import { auth } from "@/lib/auth";
import { tapInUserFromSession } from "@/lib/auth-verified-email";
import { communitySetupPendingResponse } from "@/lib/community-setup-response";
import { communityIdle, instantDurationMs, isInstant } from "@/lib/offers";
import { deterministicId } from "@/lib/idempotency";
import {
  createSignInLink,
  ensureCommunity,
  ensureScheduledOneOnOneEvent,
  TapInError,
} from "@/lib/tapin";

// Creating a community can take about 10 seconds before the calls that follow it.
export const maxDuration = 60;

const createBookingSchema = z.object({
  slotId: z.string().min(1),
  couponCode: z.string().trim().max(64).optional().nullable(),
  idempotencyKey: z.string().trim().min(1).max(128).optional().nullable(),
});

export async function POST(request: NextRequest) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id || !session.user.emailIsVerified || !session.user.email) {
    return NextResponse.json({ error: "Please sign in to book a 1:1 session." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = createBookingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid booking details." }, { status: 400 });
  }

  const [slot] = await db
    .select()
    .from(sessionSlots)
    .where(eq(sessionSlots.id, parsed.data.slotId))
    .limit(1);

  if (!slot) {
    return NextResponse.json({ error: "Session slot not found." }, { status: 404 });
  }

  const [celebrity] = await db
    .select()
    .from(celebrities)
    .where(eq(celebrities.id, slot.celebrityId))
    .limit(1);

  if (!celebrity) {
    return NextResponse.json({ error: "Talent profile not found." }, { status: 404 });
  }

  let appliedCoupon: typeof coupons.$inferSelect | null = null;
  const normalizedCode = parsed.data.couponCode?.trim().toUpperCase() || null;
  if (normalizedCode) {
    const [found] = await db.select().from(coupons).where(eq(coupons.code, normalizedCode)).limit(1);
    if (!found || !found.active) {
      return NextResponse.json({ error: `Promo code "${normalizedCode}" is not valid.` }, { status: 400 });
    }
    appliedCoupon = found;
  }

  const originalPriceCents = slot.priceCents;
  const discountCents = appliedCoupon ? Math.round((originalPriceCents * appliedCoupon.percentOff) / 100) : 0;
  const finalPriceCents = Math.max(0, originalPriceCents - discountCents);

  const idempotencyKey =
    parsed.data.idempotencyKey?.trim() || request.headers.get("idempotency-key")?.trim() || null;
  const bookingId = idempotencyKey
    ? deterministicId("bkg", `${session.user.id}:${slot.id}:${idempotencyKey}`, 14)
    : `bkg_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

  const handle = celebrity.tapinCommunityHandle;
  const conflict = () => NextResponse.json(
    { error: "This slot is no longer available. Refresh to pick another session." }, { status: 409 },
  );
  const checkout = async (scheduledEventId: string, ticketId: string, status: number) => {
    const link = await createSignInLink({
      communityHandle: handle,
      user: tapInUserFromSession(session.user),
      role: "viewer",
      scheduledEventId,
      ticketId,
      couponCode: finalPriceCents > 0 ? appliedCoupon?.tapinCouponCode ?? celebrity.tapinCouponCode : null,
    });
    return NextResponse.json(
      { bookingId, checkoutUrl: link.url, finalPriceCents },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  };

  try {
    const [existing] = await db.select({ booking: bookings, ticket: ticketSessions })
      .from(bookings).innerJoin(ticketSessions, eq(bookings.id, ticketSessions.bookingId))
      .where(eq(bookings.id, bookingId));
    if (existing) {
      const { booking, ticket } = existing;
      if (booking.userId !== session.user.id || booking.slotId !== slot.id ||
          booking.finalPriceCents !== finalPriceCents || booking.couponCode !== (appliedCoupon?.code ?? null) ||
          ticket.communityHandle !== handle || ticket.phase !== "pending" || ticket.deadline <= Date.now() ||
          !booking.tapinTicketId) return conflict();
      return await checkout(ticket.eventId, booking.tapinTicketId, 200);
    }

    if (slot.status !== "open" || Date.parse(slot.startsAt) <= Date.now()) return conflict();
    // A tab left open across a duration change must refresh before using a cached TapIn event.
    if (isInstant(slot.id) && Date.parse(slot.endsAt) - Date.parse(slot.startsAt) !== instantDurationMs) return conflict();
    const community = await ensureCommunity({ handle, name: celebrity.name, description: celebrity.tagline });
    if (community.setupStatus === "pending") {
      return communitySetupPendingResponse(community.retryAfterSeconds, celebrity.name);
    }

    // Only issue the selected price tier on a new private event. Never substitute
    // a paid ticket when TapIn didn't provision the zero-price definition.
    const free = finalPriceCents === 0;
    let cachedResponse: NextResponse | undefined;
    const cachedTicket = free ? slot.tapinFreeTicketId : slot.tapinPaidTicketId;
    if (slot.tapinScheduledEventId && cachedTicket) {
      try {
        cachedResponse = await checkout(slot.tapinScheduledEventId, cachedTicket, 201);
      } catch (error) {
        if (!(error instanceof TapInError && error.status === 404)) throw error;
      }
    }
    const provisioned = cachedResponse && slot.tapinScheduledEventId ? {
      scheduledEventId: slot.tapinScheduledEventId,
      paidTicketId: slot.tapinPaidTicketId,
      freeTicketId: slot.tapinFreeTicketId,
    } : await ensureScheduledOneOnOneEvent({
      communityHandle: handle,
      idempotencyKey: `acmefans-${handle}-${slot.id}-${free ? "free" : "paid"}`,
      title: slot.title, description: slot.description,
      startTime: slot.startsAt, endTime: slot.endsAt, timezone: slot.timezone,
      priceCents: slot.priceCents, freeOnly: free, paidOnly: !free,
    });
    const { scheduledEventId, paidTicketId, freeTicketId } = provisioned;
    const ticketId = free ? freeTicketId : paidTicketId;
    if (!scheduledEventId || !ticketId) throw new TapInError(502, "Requested ticket unavailable.");

    // One transaction fences competing fans and stores correlation before the
    // one-use checkout link can leave this server. No network calls inside it.
    const reserved = await db.transaction(async tx => {
      const [claimed] = await tx.update(sessionSlots).set({
        status: "booked", tapinScheduledEventId: scheduledEventId,
        tapinPaidTicketId: paidTicketId, tapinFreeTicketId: freeTicketId,
      }).where(and(
        eq(sessionSlots.id, slot.id), eq(sessionSlots.status, "open"),
        isInstant(slot.id) ? communityIdle(celebrity.id) : undefined,
        gt(sessionSlots.startsAt, new Date().toISOString()),
        notExists(tx.select().from(bookings).where(eq(bookings.slotId, slot.id))),
      )).returning({ id: sessionSlots.id });
      if (!claimed) return false;
      await tx.insert(bookings).values({
        id: bookingId, userId: session.user.id, celebrityId: celebrity.id, slotId: slot.id,
        originalPriceCents, discountCents, finalPriceCents, couponCode: appliedCoupon?.code,
        status: "pending_checkout", tapinScheduledEventId: scheduledEventId, tapinTicketId: ticketId,
      });
      await tx.insert(ticketSessions).values({
        bookingId, communityHandle: handle, eventId: scheduledEventId, deadline: Date.parse(slot.endsAt),
      });
      return true;
    });
    if (!reserved) return conflict();
    return cachedResponse ?? await checkout(scheduledEventId, ticketId, 201);
  } catch (error) {
    const status = error instanceof TapInError ? error.status : 502;
    return NextResponse.json({ error: "Could not start checkout. Check My Sessions to resume." }, { status });
  }
}
