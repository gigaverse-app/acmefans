import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { db, ensureDbReady } from "@/db";
import { bookings, celebrities, coupons, sessionSlots } from "@/db/schema";
import { auth } from "@/lib/auth";
import {
  createSignInLink,
  ensureCommunity,
  ensureScheduledOneOnOneEvent,
  isTapInConfigured,
  TapInError,
} from "@/lib/tapin";

const createBookingSchema = z.object({
  slotId: z.string().min(1),
  couponCode: z.string().trim().max(64).optional().nullable(),
});

export async function POST(request: NextRequest) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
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

  const bookingId = `bkg_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

  if (!isTapInConfigured()) {
    await db.insert(bookings).values({
      id: bookingId,
      userId: session.user.id,
      celebrityId: celebrity.id,
      slotId: slot.id,
      originalPriceCents,
      discountCents,
      finalPriceCents,
      couponCode: appliedCoupon?.code ?? null,
      status: "pending_checkout",
    });

    return NextResponse.json(
      {
        bookingId,
        checkoutUrl: `/sandbox/checkout/${bookingId}`,
        finalPriceCents,
        mode: "sandbox",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    await ensureCommunity({
      handle: celebrity.tapinCommunityHandle,
      name: celebrity.name,
      description: celebrity.tagline,
    });

    let scheduledEventId = slot.tapinScheduledEventId;
    let paidTicketId = slot.tapinPaidTicketId;
    let freeTicketId = slot.tapinFreeTicketId;

    // Ensure the slot start time is in the future when provisioning on TapIn
    const nowPlus5m = new Date(Date.now() + 5 * 60 * 1000);
    const slotStart = new Date(slot.startsAt) > nowPlus5m ? new Date(slot.startsAt) : nowPlus5m;
    const durationMs = Math.max(
      15 * 60 * 1000,
      new Date(slot.endsAt).getTime() - new Date(slot.startsAt).getTime(),
    );
    const slotEnd = new Date(slotStart.getTime() + durationMs);

    if (!scheduledEventId) {
      let provisioned: Awaited<ReturnType<typeof ensureScheduledOneOnOneEvent>>;
      try {
        provisioned = await ensureScheduledOneOnOneEvent({
          communityHandle: celebrity.tapinCommunityHandle,
          idempotencyKey: `acmefans-slot-${slot.id}`,
          title: slot.title,
          description: slot.description,
          startTime: slotStart.toISOString(),
          endTime: slotEnd.toISOString(),
          timezone: slot.timezone,
          priceCents: slot.priceCents,
          freeOnly: finalPriceCents === 0,
        });
      } catch (err) {
        // If paid ticketing isn't yet enabled on the community's Stripe account,
        // still allow $0 coupon sessions to proceed with a zero-price ticket.
        if (finalPriceCents === 0 && err instanceof TapInError && err.status === 400) {
          provisioned = await ensureScheduledOneOnOneEvent({
            communityHandle: celebrity.tapinCommunityHandle,
            idempotencyKey: `acmefans-slot-${slot.id}-free`,
            title: slot.title,
            description: slot.description,
            startTime: slotStart.toISOString(),
            endTime: slotEnd.toISOString(),
            timezone: slot.timezone,
            priceCents: 0,
            freeOnly: true,
          });
        } else {
          throw err;
        }
      }

      scheduledEventId = provisioned.scheduledEventId;
      paidTicketId = provisioned.paidTicketId;
      freeTicketId = provisioned.freeTicketId;

      await db
        .update(sessionSlots)
        .set({
          tapinScheduledEventId: scheduledEventId,
          tapinPaidTicketId: paidTicketId,
          tapinFreeTicketId: freeTicketId,
        })
        .where(eq(sessionSlots.id, slot.id));
    }

    const chosenTicketId = finalPriceCents === 0 ? freeTicketId ?? paidTicketId : paidTicketId;
    const tapinCouponCode = finalPriceCents > 0 ? appliedCoupon?.tapinCouponCode ?? celebrity.tapinCouponCode : null;

    const signInLink = await createSignInLink({
      communityHandle: celebrity.tapinCommunityHandle,
      user: {
        id: session.user.id,
        name: session.user.name || session.user.email || "AcmeFan",
      },
      role: "viewer",
      scheduledEventId,
      ticketId: chosenTicketId,
      couponCode: tapinCouponCode,
    });

    await db.insert(bookings).values({
      id: bookingId,
      userId: session.user.id,
      celebrityId: celebrity.id,
      slotId: slot.id,
      originalPriceCents,
      discountCents,
      finalPriceCents,
      couponCode: appliedCoupon?.code ?? null,
      status: "confirmed",
      tapinScheduledEventId: scheduledEventId,
      tapinTicketId: chosenTicketId,
    });

    return NextResponse.json(
      {
        bookingId,
        checkoutUrl: signInLink.url,
        finalPriceCents,
        mode: "live",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof TapInError ? error.message : "Could not start checkout right now.";
    const status = error instanceof TapInError && error.status >= 400 && error.status < 500 ? error.status : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
