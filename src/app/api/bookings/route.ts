import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { db, ensureDbReady } from "@/db";
import { bookings, celebrities, coupons, sessionSlots } from "@/db/schema";
import { auth } from "@/lib/auth";
import { tapInUserFromSession } from "@/lib/auth-verified-email";
import { communitySetupPendingResponse } from "@/lib/community-setup-response";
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

  const idempotencyKey =
    parsed.data.idempotencyKey?.trim() || request.headers.get("idempotency-key")?.trim() || null;
  const bookingId = idempotencyKey
    ? deterministicId("bkg", `${session.user.id}:${slot.id}:${idempotencyKey}`, 14)
    : `bkg_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

  const tapInUser = tapInUserFromSession(session.user);

  try {
    if (idempotencyKey) {
      const [existingBooking] = await db
        .select()
        .from(bookings)
        .where(and(eq(bookings.id, bookingId), eq(bookings.userId, session.user.id)))
        .limit(1);

      if (existingBooking?.tapinScheduledEventId) {
        const tapinCouponCode =
          existingBooking.finalPriceCents > 0
            ? appliedCoupon?.tapinCouponCode ?? celebrity.tapinCouponCode
            : null;
        const signInLink = await createSignInLink({
          communityHandle: celebrity.tapinCommunityHandle,
          user: tapInUser,
          role: "viewer",
          scheduledEventId: existingBooking.tapinScheduledEventId,
          ticketId: existingBooking.tapinTicketId,
          couponCode: tapinCouponCode,
        });

        return NextResponse.json(
          {
            bookingId: existingBooking.id,
            checkoutUrl: signInLink.url,
            finalPriceCents: existingBooking.finalPriceCents,
          },
          { status: 200, headers: { "Cache-Control": "no-store" } },
        );
      }
    }

    const community = await ensureCommunity({
      handle: celebrity.tapinCommunityHandle,
      name: celebrity.name,
      description: celebrity.tagline,
    });

    if (community.setupStatus === "pending") {
      return communitySetupPendingResponse(community.retryAfterSeconds, celebrity.name);
    }

    let scheduledEventId = slot.tapinScheduledEventId;
    let paidTicketId = slot.tapinPaidTicketId;
    let freeTicketId = slot.tapinFreeTicketId;

    // Ensure the slot start time is in the near future when provisioning on TapIn
    const nowPlus2m = new Date(Date.now() + 2 * 60 * 1000);
    const slotStart = new Date(slot.startsAt) > nowPlus2m ? new Date(slot.startsAt) : nowPlus2m;
    const durationMs = Math.max(
      15 * 60 * 1000,
      new Date(slot.endsAt).getTime() - new Date(slot.startsAt).getTime(),
    );
    const slotEnd = new Date(slotStart.getTime() + durationMs);

    const provisionSlotEvent = async (suffix = "") => {
      let provisioned: Awaited<ReturnType<typeof ensureScheduledOneOnOneEvent>>;
      try {
        provisioned = await ensureScheduledOneOnOneEvent({
          communityHandle: celebrity.tapinCommunityHandle,
          idempotencyKey: `acmefans-slot-${celebrity.tapinCommunityHandle}-${slot.id}${suffix}`,
          title: slot.title,
          description: slot.description,
          startTime: slotStart.toISOString(),
          endTime: slotEnd.toISOString(),
          timezone: slot.timezone,
          priceCents: slot.priceCents,
          freeOnly: slot.priceCents === 0,
        });
      } catch (err) {
        if (finalPriceCents === 0 && err instanceof TapInError && err.status === 400) {
          provisioned = await ensureScheduledOneOnOneEvent({
            communityHandle: celebrity.tapinCommunityHandle,
            idempotencyKey: `acmefans-slot-${celebrity.tapinCommunityHandle}-${slot.id}${suffix}-free`,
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

      await db
        .update(sessionSlots)
        .set({
          tapinScheduledEventId: provisioned.scheduledEventId,
          tapinPaidTicketId: provisioned.paidTicketId,
          tapinFreeTicketId: provisioned.freeTicketId,
        })
        .where(eq(sessionSlots.id, slot.id));

      return provisioned;
    };

    const hadCachedEvent = Boolean(scheduledEventId);
    if (!scheduledEventId) {
      const provisioned = await provisionSlotEvent();
      scheduledEventId = provisioned.scheduledEventId;
      paidTicketId = provisioned.paidTicketId;
      freeTicketId = provisioned.freeTicketId;
    }

    let chosenTicketId = finalPriceCents === 0 ? freeTicketId ?? paidTicketId : paidTicketId;
    const tapinCouponCode = finalPriceCents > 0 ? appliedCoupon?.tapinCouponCode ?? celebrity.tapinCouponCode : null;

    let signInLink: Awaited<ReturnType<typeof createSignInLink>>;
    try {
      signInLink = await createSignInLink({
        communityHandle: celebrity.tapinCommunityHandle,
        user: tapInUser,
        role: "viewer",
        scheduledEventId,
        ticketId: chosenTicketId,
        couponCode: tapinCouponCode,
      });
    } catch (err) {
      if (hadCachedEvent && err instanceof TapInError && err.status === 404) {
        const provisioned = await provisionSlotEvent(`-r${Date.now()}`);
        scheduledEventId = provisioned.scheduledEventId;
        paidTicketId = provisioned.paidTicketId;
        freeTicketId = provisioned.freeTicketId;
        chosenTicketId = finalPriceCents === 0 ? freeTicketId ?? paidTicketId : paidTicketId;
        signInLink = await createSignInLink({
          communityHandle: celebrity.tapinCommunityHandle,
          user: tapInUser,
          role: "viewer",
          scheduledEventId,
          ticketId: chosenTicketId,
          couponCode: tapinCouponCode,
        });
      } else {
        throw err;
      }
    }

    await db
      .insert(bookings)
      .values({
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
      })
      .onConflictDoNothing();

    return NextResponse.json(
      {
        bookingId,
        checkoutUrl: signInLink.url,
        finalPriceCents,
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof TapInError ? error.message : "Could not start checkout right now.";
    const status = error instanceof TapInError && error.status >= 400 && error.status < 600 ? error.status : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
