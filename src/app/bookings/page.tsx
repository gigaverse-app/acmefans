import { desc, eq } from "drizzle-orm";
import { ArrowRight, Calendar, CheckCircle2, Clock, Sparkles, Video } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { CopyHostLinkButton } from "@/components/CopyHostLinkButton";
import { db, ensureDbReady } from "@/db";
import { bookings, celebrities, sessionSlots } from "@/db/schema";
import { auth } from "@/lib/auth";
import { formatSlotTime, formatUsd } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/signin?callbackUrl=/bookings");
  }

  const { error } = await searchParams;

  const rows = await db
    .select({
      booking: bookings,
      celebrity: celebrities,
      slot: sessionSlots,
    })
    .from(bookings)
    .innerJoin(celebrities, eq(bookings.celebrityId, celebrities.id))
    .innerJoin(sessionSlots, eq(bookings.slotId, sessionSlots.id))
    .where(eq(bookings.userId, session.user.id))
    .orderBy(desc(bookings.createdAt));

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-neutral-950">My 1:1 Sessions</h1>
          <p className="mt-1.5 text-sm text-neutral-600">
            Jump straight into your private live video room when it&apos;s time — no extra sign-in required.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-full border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-neutral-900 transition hover:border-neutral-900"
        >
          Browse more talent
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      {error && (
        <div className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="mt-10 rounded-3xl border border-dashed border-stone-300 bg-white p-12 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-neutral-700">
            <Sparkles className="h-5 w-5" />
          </span>
          <h2 className="mt-4 text-lg font-semibold text-neutral-950">No sessions booked yet</h2>
          <p className="mt-1.5 text-sm text-neutral-600">
            Use promo code <strong className="font-mono text-neutral-950">ACMEFREE</strong> from the top
            banner to claim a free $0 1:1 session with any celebrity.
          </p>
          <Link
            href="/"
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-neutral-950 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-800"
          >
            Explore celebrities
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      ) : (
        <div className="mt-8 space-y-4">
          {rows.map(({ booking, celebrity, slot }) => {
            const time = formatSlotTime(slot.startsAt);
            const isConfirmed = booking.status === "confirmed" || booking.status === "live";

            return (
              <div
                key={booking.id}
                className="flex flex-col justify-between gap-5 rounded-3xl border border-stone-200 bg-white p-5 shadow-xs sm:flex-row sm:items-center"
              >
                <div className="flex items-start gap-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={celebrity.avatarUrl}
                    alt={celebrity.name}
                    className="h-16 w-16 shrink-0 rounded-2xl object-cover object-top"
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/talent/${celebrity.slug}`}
                        className="text-base font-semibold text-neutral-950 hover:underline"
                      >
                        {celebrity.name}
                      </Link>
                      {isConfirmed ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Ticket confirmed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
                          Checkout pending
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-sm text-neutral-600">{slot.title}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-neutral-500">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        {time.fullLabel}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {celebrity.sessionDurationMinutes} min
                      </span>
                      <span>
                        Paid:{" "}
                        <strong className="text-neutral-900">{formatUsd(booking.finalPriceCents)}</strong>
                        {booking.couponCode && (
                          <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                            {booking.couponCode}
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-2">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {booking.tapinScheduledEventId && (
                      <a
                        href={`/api/bookings/${booking.id}/join?mode=checkout`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-stone-300 bg-white px-4 py-2.5 text-xs font-semibold text-neutral-900 transition hover:border-neutral-900"
                      >
                        Ticket Checkout
                      </a>
                    )}
                    <a
                      href={`/api/bookings/${booking.id}/join`}
                      className="inline-flex items-center gap-2 rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-neutral-800"
                    >
                      <Video className="h-4 w-4" />
                      Enter Live Room
                    </a>
                  </div>
                  <CopyHostLinkButton celebrityId={celebrity.id} celebrityName={celebrity.name} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
