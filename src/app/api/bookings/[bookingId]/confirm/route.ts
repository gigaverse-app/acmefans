import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db, ensureDbReady } from "@/db";
import { bookings, sessionSlots } from "@/db/schema";
import { auth } from "@/lib/auth";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ bookingId: string }> },
) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { bookingId } = await context.params;
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.userId, session.user.id)))
    .limit(1);

  if (!booking) {
    return NextResponse.json({ error: "Booking not found." }, { status: 404 });
  }

  await db
    .update(bookings)
    .set({ status: "confirmed" })
    .where(eq(bookings.id, booking.id));

  await db
    .update(sessionSlots)
    .set({ status: "booked" })
    .where(eq(sessionSlots.id, booking.slotId));

  return NextResponse.json({
    ok: true,
    bookingId: booking.id,
    joinUrl: `/api/bookings/${booking.id}/join`,
  });
}
