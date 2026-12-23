import { asc } from "drizzle-orm";
import { ShieldCheck, Sparkles, Video } from "lucide-react";

import { MarketplaceGrid, type MarketplaceCelebrity } from "@/components/MarketplaceGrid";
import { db, ensureDbReady } from "@/db";
import { availableSlots, instantMinutes, isInstant } from "@/lib/offers";
import { celebrities } from "@/db/schema";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  await ensureDbReady();

  const allCelebrities = await db.select().from(celebrities).orderBy(asc(celebrities.name));
  const allSlots = await availableSlots();

  const instant = new Set(allSlots.filter(s => isInstant(s.id)).map(s => s.celebrityId));
  const nextSlotByCelebrity = new Map<string, string>();
  for (const slot of allSlots) {
    if (!nextSlotByCelebrity.has(slot.celebrityId)) {
      nextSlotByCelebrity.set(slot.celebrityId, slot.startsAt);
    }
  }

  const items: MarketplaceCelebrity[] = allCelebrities
    .sort((a, b) => Number(b.featured) - Number(a.featured) || Number(b.isLiveNow) - Number(a.isLiveNow))
    .map((celeb) => ({
      id: celeb.id,
      slug: celeb.slug,
      name: celeb.name,
      tagline: celeb.tagline,
      category: celeb.category,
      avatarUrl: celeb.avatarUrl,
      accentColor: celeb.accentColor,
      location: celeb.location,
      rating: celeb.rating,
      reviewCount: celeb.reviewCount,
      sessionDurationMinutes: instant.has(celeb.id) ? instantMinutes : celeb.sessionDurationMinutes,
      priceCents: celeb.priceCents,
      isLiveNow: celeb.isLiveNow,
      busy: celeb.isLiveNow && !instant.has(celeb.id),
      nextSlotIso: nextSlotByCelebrity.get(celeb.id) ?? null,
    }));

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      {/* Editorial Hero */}
      <section className="mb-12 max-w-3xl">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-3.5 py-1 text-xs font-medium text-neutral-700 shadow-xs">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          Private 1:1 live video sessions · Instant access
        </div>
        <h1 className="text-4xl font-semibold tracking-tight text-neutral-950 sm:text-5xl leading-[1.08]">
          Meet your favorite celebrities,{" "}
          <span className="text-neutral-500">live one-on-one.</span>
        </h1>
        <p className="mt-4 text-base text-neutral-600 sm:text-lg leading-relaxed">
          Try a {instantMinutes}-minute instant demo with a prerecorded host or book a 15- or 20-minute private
          session for later. Claim your ticket, then return to this tab to join your room.
        </p>

        <div className="mt-6 flex flex-wrap gap-5 text-xs font-medium text-neutral-600">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-neutral-900" />
            Verified talent only
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Video className="h-4 w-4 text-neutral-900" />
            1-click private HD video room
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-neutral-900" />
            100% off launch promo available
          </span>
        </div>
      </section>

      <MarketplaceGrid items={items} />
    </div>
  );
}
