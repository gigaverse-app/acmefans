import { and, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";

import { SandboxCheckoutClient } from "@/components/SandboxCheckoutClient";
import { db, ensureDbReady } from "@/db";
import { bookings, celebrities, sessionSlots } from "@/db/schema";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function SandboxCheckoutPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/signin");
  }

  const { bookingId } = await params;
  const [row] = await db
    .select({
      booking: bookings,
      celebrity: celebrities,
      slot: sessionSlots,
    })
    .from(bookings)
    .innerJoin(celebrities, eq(bookings.celebrityId, celebrities.id))
    .innerJoin(sessionSlots, eq(bookings.slotId, sessionSlots.id))
    .where(and(eq(bookings.id, bookingId), eq(bookings.userId, session.user.id)))
    .limit(1);

  if (!row) notFound();

  return (
    <div className="mx-auto max-w-lg px-4 py-12 sm:py-16">
      <SandboxCheckoutClient
        bookingId={row.booking.id}
        celebrityName={row.celebrity.name}
        slotTitle={row.slot.title}
        originalPriceCents={row.booking.originalPriceCents}
        discountCents={row.booking.discountCents}
        finalPriceCents={row.booking.finalPriceCents}
        couponCode={row.booking.couponCode}
        alreadyConfirmed={row.booking.status === "confirmed"}
      />
    </div>
  );
}
