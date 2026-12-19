"use client";

import { Check, Sparkles, Tag, X } from "lucide-react";
import { useState } from "react";

import { useCoupon } from "./CouponContext";

export function PromoBanner() {
  const { coupon, applyPromoCode, clearCoupon } = useCoupon();
  const [applying, setApplying] = useState(false);

  const isApplied = coupon?.code === "ACMEFREE";

  const handleApply = async () => {
    setApplying(true);
    await applyPromoCode("ACMEFREE");
    setApplying(false);
  };

  return (
    <div className="bg-neutral-950 text-white border-b border-white/10">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-2 px-4 py-2.5 text-sm">
        {isApplied ? (
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/30">
              <Check className="h-3.5 w-3.5" />
              ACMEFREE applied
            </span>
            <span className="text-neutral-200">
              Every 1:1 celebrity session is <strong className="text-white">$0 today</strong> (100% off).
            </span>
            <button
              type="button"
              onClick={clearCoupon}
              className="inline-flex items-center gap-1 text-xs text-neutral-400 underline-offset-4 hover:text-white hover:underline"
            >
              <X className="h-3.5 w-3.5" />
              Remove
            </button>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
              <Sparkles className="h-4 w-4" />
              Launch Gift
            </span>
            <span className="text-neutral-200">
              Meet your favorite talent 1:1 for <strong className="text-white">$0</strong> with promo code{" "}
              <code className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-xs font-semibold tracking-wider text-white">
                ACMEFREE
              </code>
            </span>
            <button
              type="button"
              onClick={handleApply}
              disabled={applying}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200 disabled:opacity-60"
            >
              <Tag className="h-3.5 w-3.5" />
              {applying ? "Applying..." : "Apply ACMEFREE ($0)"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
