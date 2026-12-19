"use client";

import { ArrowRight, CheckCircle2, Lock, Sparkles, Video } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { formatUsd } from "@/lib/format";

interface SandboxCheckoutClientProps {
  bookingId: string;
  celebrityName: string;
  slotTitle: string;
  originalPriceCents: number;
  discountCents: number;
  finalPriceCents: number;
  couponCode: string | null;
  alreadyConfirmed: boolean;
}

export function SandboxCheckoutClient({
  bookingId,
  celebrityName,
  slotTitle,
  originalPriceCents,
  discountCents,
  finalPriceCents,
  couponCode,
  alreadyConfirmed,
}: SandboxCheckoutClientProps) {
  const [confirmed, setConfirmed] = useState(alreadyConfirmed);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/bookings/${bookingId}/confirm`, { method: "POST" });
      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        setError(data.error || "Could not complete checkout.");
        setLoading(false);
        return;
      }
      setConfirmed(true);
    } catch {
      setError("Network error while confirming your ticket.");
    } finally {
      setLoading(false);
    }
  };

  if (confirmed) {
    return (
      <div className="rounded-3xl border border-emerald-200 bg-white p-8 text-center shadow-sm">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
          <CheckCircle2 className="h-8 w-8" />
        </span>
        <h1 className="mt-4 text-2xl font-semibold text-neutral-950">You&apos;re booked with {celebrityName}!</h1>
        <p className="mt-1.5 text-sm text-neutral-600">
          Your private 1:1 ticket is confirmed ({formatUsd(finalPriceCents)}). You&apos;re already signed in and
          ready to enter the live room.
        </p>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <a
            href={`/api/bookings/${bookingId}/join`}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-neutral-950 px-6 py-3 text-sm font-semibold text-white transition hover:bg-neutral-800"
          >
            <Video className="h-4 w-4" />
            Enter Live Room Now
          </a>
          <Link
            href="/bookings"
            className="inline-flex items-center justify-center rounded-full border border-stone-300 bg-white px-6 py-3 text-sm font-medium text-neutral-900 transition hover:border-neutral-900"
          >
            Go to My Sessions
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-stone-200 bg-white p-8 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-3 py-1 text-xs font-semibold text-neutral-700">
          <Lock className="h-3.5 w-3.5" />
          Ticket Checkout (Local Sandbox)
        </span>
        {finalPriceCents === 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
            <Sparkles className="h-3.5 w-3.5" />
            No card needed
          </span>
        )}
      </div>

      <h1 className="mt-4 text-2xl font-semibold text-neutral-950">{slotTitle}</h1>
      <p className="mt-1 text-sm text-neutral-600">Private 1:1 video session with {celebrityName}</p>

      <div className="mt-6 space-y-2.5 rounded-2xl bg-stone-50 p-4 text-sm">
        <div className="flex justify-between text-neutral-600">
          <span>1:1 Interactive Ticket</span>
          <span>{formatUsd(originalPriceCents)}</span>
        </div>
        {discountCents > 0 && couponCode && (
          <div className="flex justify-between font-medium text-emerald-700">
            <span>Promo code ({couponCode})</span>
            <span>-{formatUsd(discountCents)}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-stone-200 pt-2.5 text-base font-bold text-neutral-950">
          <span>Total</span>
          <span>{formatUsd(finalPriceCents)}</span>
        </div>
      </div>

      {error && (
        <p className="mt-4 rounded-xl bg-rose-50 px-3.5 py-2 text-xs text-rose-700 ring-1 ring-rose-200">{error}</p>
      )}

      <button
        type="button"
        disabled={loading}
        onClick={() => void handleConfirm()}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-neutral-950 px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-60"
      >
        {loading
          ? "Issuing ticket..."
          : finalPriceCents === 0
            ? "Claim $0 Ticket & Unlock Live Room"
            : `Pay ${formatUsd(finalPriceCents)} (Sandbox) & Unlock Live Room`}
        <ArrowRight className="h-4 w-4" />
      </button>

      <p className="mt-3 text-center text-xs text-neutral-500">
        Running in local sandbox mode because no live ticketing key is configured in <code className="font-mono">.env</code>.
      </p>
    </div>
  );
}
