import { NextRequest, NextResponse } from "next/server";
import { ensureDbReady } from "@/db";
import { auth } from "@/lib/auth";
import { tapInUserFromSession } from "@/lib/auth-verified-email";
import { getSession } from "@/lib/broadcast";
import { createSignInLink, eventIsLive } from "@/lib/tapin";

export async function GET(request: NextRequest, context: { params: Promise<{ bookingId: string }> }) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id || !session.user.emailIsVerified || !session.user.email) {
    const signInUrl = new URL("/signin", request.url);
    signInUrl.searchParams.set("callbackUrl", request.nextUrl.pathname + request.nextUrl.search);
    return NextResponse.redirect(signInUrl, 303);
  }

  const fallback = new URL("/bookings", request.url);
  const denied = () => {
    fallback.searchParams.set("error", "This session is unavailable. Check your ticket and try again.");
    return NextResponse.redirect(fallback, 303);
  };
  const { bookingId } = await context.params;
  const row = await getSession(bookingId, session.user.id);
  if (!row || row.ticket.deadline <= Date.now()) return denied();
  const { booking, ticket } = row;
  const checkout = request.nextUrl.searchParams.get("mode") === "checkout";
  try {
    if (checkout) {
      if (ticket.phase !== "pending" || !booking.tapinTicketId) return denied();
    } else {
      // Viewer SSO is community scoped. Never mint it on a checkout redirect or
      // another event's room. TapIn rechecks admission when consuming the link.
      const ready = ticket.phase === "scheduled" || (ticket.phase === "live" && ticket.roomId);
      if (!ticket.purchaseId || !ready || !(await eventIsLive(ticket))) return denied();
    }

    const link = await createSignInLink({
      communityHandle: ticket.communityHandle,
      user: tapInUserFromSession(session.user),
      role: "viewer",
      ...(checkout ? { scheduledEventId: ticket.eventId, ticketDefinitionId: booking.tapinTicketId } : {}),
    });
    const current = await getSession(bookingId, session.user.id);
    if (!current || current.ticket.phase !== ticket.phase || current.ticket.roomId !== ticket.roomId ||
        current.ticket.deadline <= Date.now()) return denied();
    const response = NextResponse.redirect(link.url, 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return denied();
  }
}
