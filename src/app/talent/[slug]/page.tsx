import { eq } from "drizzle-orm";
import { publicUsername } from "@/lib/usernames";
import { ArrowLeft, BadgeCheck, CheckCircle2, Clock, MapPin, Star, Video } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BookingPanel } from "@/components/BookingPanel";
import { db, ensureDbReady } from "@/db";
import { isInstant, availableSlots, instantMinutes } from "@/lib/offers";
import { celebrities } from "@/db/schema";
import type { CelebrityReview } from "@/db/seed-data";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function TalentDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await ensureDbReady();
  const { slug } = await params;

  const [celeb] = await db.select().from(celebrities).where(eq(celebrities.slug, slug)).limit(1);
  if (!celeb) notFound();

  const slots = await availableSlots(celeb.id);

  const hasInstant = slots.some(slot => isInstant(slot.id));
  const busy = celeb.isLiveNow && !hasInstant;
  const session = await auth();
  const topics = JSON.parse(celeb.topicsJson || "[]") as string[];
  const reviews = JSON.parse(celeb.reviewsJson || "[]") as CelebrityReview[];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <Link
        href="/"
        className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-neutral-600 transition hover:text-neutral-950"
      >
        <ArrowLeft className="h-4 w-4" />
        All talent
      </Link>

      <div className="grid gap-10 lg:grid-cols-12">
        {/* Left column: Celebrity profile */}
        <div className="lg:col-span-7 space-y-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
            <div className="relative h-44 w-44 shrink-0 overflow-hidden rounded-3xl border border-stone-200 bg-stone-100 shadow-sm">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={celeb.avatarUrl} alt={celeb.name} className="h-full w-full object-cover object-top" />
              {celeb.isLiveNow && (
                <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                  <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                  {busy ? "Busy now" : "Live today"}
                </span>
              )}
            </div>

            <div className="flex-1">
              <span className="inline-block rounded-full border border-stone-200 bg-white px-3 py-1 text-xs font-medium text-neutral-700">
                {celeb.category}
              </span>
              <div className="mt-2.5 flex items-center gap-2">
                <h1 className="text-3xl font-semibold tracking-tight text-neutral-950 sm:text-4xl">
                  {celeb.name}
                </h1>
                <BadgeCheck className="h-6 w-6 text-sky-500 shrink-0" />
              </div>
              <p className="text-sm text-neutral-500">@{publicUsername(celeb.name)}</p>
              <p className="mt-1.5 text-base text-neutral-600">{celeb.tagline}</p>

              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-medium text-neutral-600">
                <span className="inline-flex items-center gap-1">
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                  <strong className="text-neutral-950">{celeb.rating}</strong> ({celeb.reviewCount} fan reviews)
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 text-neutral-400" />
                  {celeb.location}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-neutral-400" />
                  {hasInstant ? `${instantMinutes} min instant · ${celeb.sessionDurationMinutes} min scheduled` : `${celeb.sessionDurationMinutes} min · 1:1 video`}
                </span>
              </div>
            </div>
          </div>

          <section className="rounded-3xl border border-stone-200 bg-white p-6">
            <h2 className="text-base font-semibold text-neutral-950">About this 1:1 session</h2>
            <p className="mt-2.5 text-sm leading-relaxed text-neutral-600">{celeb.bio}</p>

            {topics.length > 0 && (
              <div className="mt-5 border-t border-stone-100 pt-5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  Popular things fans book for
                </h3>
                <ul className="mt-3 space-y-2.5">
                  {topics.map((topic) => (
                    <li key={topic} className="flex items-start gap-2.5 text-sm text-neutral-700">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <span>{topic}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* How it works */}
          <section className="rounded-3xl border border-stone-200 bg-white p-6">
            <h2 className="text-base font-semibold text-neutral-950">How your 1:1 works</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl bg-stone-50 p-4">
                <span className="text-xs font-bold text-neutral-400">01</span>
                <p className="mt-1 text-sm font-semibold text-neutral-900">Pick a slot</p>
                <p className="mt-1 text-xs text-neutral-600">
                  Choose a time that works and apply a promo code if you have one.
                </p>
              </div>
              <div className="rounded-2xl bg-stone-50 p-4">
                <span className="text-xs font-bold text-neutral-400">02</span>
                <p className="mt-1 text-sm font-semibold text-neutral-900">Claim your ticket</p>
                <p className="mt-1 text-xs text-neutral-600">
                  Confirm instantly with your AcmeFans account — no extra signup needed.
                </p>
              </div>
              <div className="rounded-2xl bg-stone-50 p-4">
                <span className="text-xs font-bold text-neutral-400">03</span>
                <p className="mt-1 text-sm font-semibold text-neutral-900">Join the live room</p>
                <p className="mt-1 text-xs text-neutral-600">
                  For an instant demo, select Join Live after checkout. Your host is prerecorded.
                </p>
              </div>
            </div>
          </section>

          {/* Fan reviews */}
          {reviews.length > 0 && (
            <section className="rounded-3xl border border-stone-200 bg-white p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-neutral-950">Verified fan reviews</h2>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500">
                  <Video className="h-3.5 w-3.5" />
                  1:1 sessions
                </span>
              </div>
              <div className="mt-4 space-y-4">
                {reviews.map((review, index) => (
                  <div key={index} className="rounded-2xl bg-stone-50/80 p-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-neutral-900">{review.author}</span>
                      <span className="text-neutral-400">{review.date}</span>
                    </div>
                    <p className="mt-2 text-sm text-neutral-700 leading-relaxed">&ldquo;{review.text}&rdquo;</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right column: Booking panel */}
        <div className="lg:col-span-5">
          {busy && (
            <p className="mb-4 rounded-2xl bg-stone-100 p-4 text-sm">
              This instant session is reserved. Already checking out?{" "}
              <Link className="underline" href="/bookings">Resume in My Sessions</Link>
            </p>
          )}
          {slots.length > 0 && <BookingPanel
            celebrityName={celeb.name}
            celebritySlug={celeb.slug}
            slots={slots.map((s) => ({
              id: s.id,
              instant: isInstant(s.id),
              durationMinutes: isInstant(s.id) ? instantMinutes : celeb.sessionDurationMinutes,
              title: s.title,
              startsAt: s.startsAt,
              endsAt: s.endsAt,
              priceCents: s.priceCents,
              status: s.status,
            }))}
            isSignedIn={Boolean(session?.user?.id)}
          />}
        </div>
      </div>
    </div>
  );
}
