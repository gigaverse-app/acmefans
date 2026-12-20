import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db, ensureDbReady } from "@/db";
import { bookings, celebrities } from "@/db/schema";
import { auth } from "@/lib/auth";
import { createSignInLink, TapInError } from "@/lib/tapin";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> },
) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    const signInUrl = new URL("/signin", request.url);
    signInUrl.searchParams.set("callbackUrl", request.nextUrl.pathname);
    return NextResponse.redirect(signInUrl, 303);
  }

  const { bookingId } = await context.params;
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.userId, session.user.id)))
    .limit(1);

  if (!booking) {
    return NextResponse.redirect(new URL("/bookings", request.url), 303);
  }

  const [celebrity] = await db
    .select()
    .from(celebrities)
    .where(eq(celebrities.id, booking.celebrityId))
    .limit(1);

  if (!celebrity) {
    return NextResponse.redirect(new URL("/bookings", request.url), 303);
  }

  const mode = request.nextUrl.searchParams.get("mode");

  try {
    const link = await createSignInLink({
      communityHandle: celebrity.tapinCommunityHandle,
      user: {
        id: session.user.id,
        name: session.user.name || session.user.email || "AcmeFan",
      },
      role: "viewer",
      ...(mode === "checkout" && booking.tapinScheduledEventId
        ? {
            scheduledEventId: booking.tapinScheduledEventId,
            ticketId: booking.tapinTicketId,
          }
        : {}),
    });

    const response = NextResponse.redirect(link.url, 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const message = error instanceof TapInError ? error.message : "Could not open live room.";
    const fallback = new URL("/bookings", request.url);
    fallback.searchParams.set("error", message);
    return NextResponse.redirect(fallback, 303);
  }
}
