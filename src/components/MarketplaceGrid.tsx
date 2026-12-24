"use client";

import { BadgeCheck, Clock, Search, Sparkles, Star } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useCoupon } from "@/components/CouponContext";
import { formatSlotTime, formatUsd } from "@/lib/format";

export interface MarketplaceCelebrity {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  category: string;
  avatarUrl: string;
  accentColor: string;
  location: string;
  rating: string;
  reviewCount: number;
  sessionDurationMinutes: number;
  priceCents: number;
  isLiveNow: boolean;
  busy: boolean;
  nextSlotIso: string | null;
}

const CATEGORIES = ["All", "Music", "Sports", "Culinary", "Film & TV", "Comedy", "Motorsport"];

export function MarketplaceGrid({ items }: { items: MarketplaceCelebrity[] }) {
  const { coupon, applyPromoCode } = useCoupon();
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategory !== "All" && item.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.tagline.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [items, selectedCategory, query]);

  return (
    <div>
      {/* Search + Category filter bar */}
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {CATEGORIES.map((category) => {
            const active = selectedCategory === category;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setSelectedCategory(category)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
                  active
                    ? "bg-neutral-950 text-white shadow-sm"
                    : "border border-stone-200 bg-white text-neutral-700 hover:border-neutral-400 hover:text-neutral-950"
                }`}
              >
                {category}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search celebrities..."
            className="w-full rounded-full border border-stone-200 bg-white py-2 pl-10 pr-4 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Inline coupon callout if not yet applied */}
      {!coupon && (
        <div className="mb-8 flex flex-col items-start justify-between gap-4 rounded-2xl border border-amber-200/80 bg-gradient-to-r from-amber-50 via-orange-50/60 to-rose-50/50 p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-neutral-950 text-amber-300">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <p className="text-sm font-semibold text-neutral-950">
                Try a live 1:1 session for $0 today
              </p>
              <p className="text-sm text-neutral-600">
                Apply promo code <strong className="font-mono text-neutral-900">ACMEFREE</strong> to drop every
                celebrity&apos;s session price to $0 at checkout.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void applyPromoCode("ACMEFREE")}
            className="shrink-0 rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-800"
          >
            Apply ACMEFREE
          </button>
        </div>
      )}

      {/* Celebrity Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-stone-300 bg-white p-12 text-center">
          <p className="text-base font-medium text-neutral-800">No talent matches &ldquo;{query}&rdquo;</p>
          <p className="mt-1 text-sm text-neutral-500">Try clearing your search or picking another category.</p>
        </div>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((celeb) => {
            const discountCents = coupon ? Math.round((celeb.priceCents * coupon.percentOff) / 100) : 0;
            const finalCents = Math.max(0, celeb.priceCents - discountCents);
            const nextSlot = celeb.nextSlotIso ? formatSlotTime(celeb.nextSlotIso) : null;

            return (
              <Link
                key={celeb.id}
                href={`/talent/${celeb.slug}`}
                className="group flex flex-col overflow-hidden rounded-3xl border border-stone-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition duration-200 hover:-translate-y-0.5 hover:border-stone-300 hover:shadow-lg"
              >
                <div className="relative aspect-[5/4] overflow-hidden bg-stone-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={celeb.avatarUrl}
                    alt={celeb.name}
                    className="h-full w-full object-cover object-top transition duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/65 via-black/20 to-transparent" />

                  <div className="absolute left-3.5 top-3.5 flex items-center gap-2">
                    <span className="rounded-full bg-black/55 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">
                      {celeb.category}
                    </span>
                    {celeb.isLiveNow && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm">
                        <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                        {celeb.busy ? "Busy now" : "Live today"}
                      </span>
                    )}
                  </div>

                  <div className="absolute bottom-3 left-3.5 right-3.5 flex items-end justify-between text-white">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-lg font-semibold tracking-tight">{celeb.name}</h3>
                        <BadgeCheck className="h-4 w-4 text-sky-400 shrink-0" />
                      </div>
                      <p className="text-xs text-white/80">{celeb.location}</p>
                    </div>
                    <div className="inline-flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-xs font-medium backdrop-blur-md">
                      <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                      {celeb.rating}
                    </div>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-5">
                  <div>
                    <p className="line-clamp-2 text-sm text-neutral-600">{celeb.tagline}</p>
                    <div className="mt-3 flex items-center gap-3 text-xs text-neutral-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {celeb.sessionDurationMinutes} min · 1:1 video
                      </span>
                      {nextSlot && (
                        <span className="truncate text-neutral-500">Next: {nextSlot.fullLabel}</span>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-stone-100 pt-4">
                    <div>
                      {coupon ? (
                        <div className="flex items-baseline gap-2">
                          <span className="text-lg font-bold text-emerald-700">{formatUsd(finalCents)}</span>
                          <span className="text-xs text-neutral-400 line-through">
                            {formatUsd(celeb.priceCents)}
                          </span>
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                            {coupon.code}
                          </span>
                        </div>
                      ) : (
                        <div className="flex items-baseline gap-1">
                          <span className="text-lg font-bold text-neutral-950">
                            {formatUsd(celeb.priceCents)}
                          </span>
                          <span className="text-xs text-neutral-500">/ session</span>
                        </div>
                      )}
                    </div>
                    <span className="rounded-full bg-neutral-950 px-4 py-1.5 text-xs font-semibold text-white transition group-hover:bg-neutral-800">
                      {celeb.busy ? "View schedule" : "Book 1:1"}
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
