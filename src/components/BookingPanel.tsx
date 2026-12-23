"use client";

import { ArrowRight, Calendar, Check, Lock, Sparkles, Tag, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
  CommunitySetupNotice,
  createClientIdempotencyKey,
  usePendingCommunityRetry,
} from "@/components/CommunitySetupNotice";
import { CopyHostLinkButton } from "@/components/CopyHostLinkButton";
import { useCoupon } from "@/components/CouponContext";
import {
  COMMUNITY_SETUP_TIMED_OUT_MESSAGE,
  isCommunitySetupPendingResponse,
} from "@/lib/community-setup";
import { formatSlotTime, formatUsd } from "@/lib/format";

export interface BookableSlotOption {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  priceCents: number;
  status: string;
}

interface PendingBookingPayload {
  slotId: string;
  couponCode: string | null;
  idempotencyKey: string;
}

interface BookingPanelProps {
  celebrityId: string;
  celebrityName: string;
  celebritySlug: string;
  durationMinutes: number;
  slots: BookableSlotOption[];
  isSignedIn: boolean;
}

export function BookingPanel({
  celebrityId,
  celebrityName,
  celebritySlug,
  durationMinutes,
  slots,
  isSignedIn,
}: BookingPanelProps) {
  const router = useRouter();
  const { coupon, applyPromoCode, clearCoupon } = useCoupon();

  const [selectedSlotId, setSelectedSlotId] = useState<string>(slots[0]?.id ?? "");
  const [couponInput, setCouponInput] = useState("");
  const [couponError, setCouponError] = useState<string | null>(null);
  const [checkingCoupon, setCheckingCoupon] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  const selectedSlot = slots.find((s) => s.id === selectedSlotId) ?? slots[0];
  const originalPriceCents = selectedSlot?.priceCents ?? 0;
  const discountCents = coupon ? Math.round((originalPriceCents * coupon.percentOff) / 100) : 0;
  const finalPriceCents = Math.max(0, originalPriceCents - discountCents);

  const submitBookingRequest = useCallback(async (payload: PendingBookingPayload) => {
    const response = await fetch("/api/bookings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": payload.idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => ({}))) as {
      checkoutUrl?: string;
      error?: string;
    };

    if (response.status === 202 && isCommunitySetupPendingResponse(data)) {
      return { kind: "pending" as const, data };
    }

    if (response.status === 401) {
      return { kind: "unauthorized" as const };
    }

    if (!response.ok || !data.checkoutUrl) {
      return {
        kind: "error" as const,
        error: data.error || "Could not start booking. Please try again.",
      };
    }

    return { kind: "ready" as const, checkoutUrl: data.checkoutUrl };
  }, []);

  const {
    pending,
    checking,
    secondsRemaining,
    startWaiting,
    clearWaiting,
    checkNow,
  } = usePendingCommunityRetry<PendingBookingPayload>({
    storageKey: `acmefans:pending-booking:${celebritySlug}`,
    enabled: isSignedIn,
    onTimedOut: () => setBookingError(COMMUNITY_SETUP_TIMED_OUT_MESSAGE),
    onRetry: async (payload) => {
      setBookingError(null);
      const result = await submitBookingRequest(payload);
      if (result.kind === "pending") {
        startWaiting(payload, result.data.retryAfterSeconds, result.data.message);
      } else if (result.kind === "ready") {
        clearWaiting();
        window.location.assign(result.checkoutUrl);
      } else if (result.kind === "unauthorized") {
        clearWaiting();
        router.push(`/signin?callbackUrl=${encodeURIComponent(`/talent/${celebritySlug}`)}`);
      } else {
        clearWaiting();
        setBookingError(result.error);
      }
    },
  });

  useEffect(() => {
    if (pending?.payload.slotId && slots.some((s) => s.id === pending.payload.slotId)) {
      setSelectedSlotId(pending.payload.slotId);
    }
  }, [pending, slots]);

  const handleApplyCode = async (codeToApply: string) => {
    setCouponError(null);
    setCheckingCoupon(true);
    const result = await applyPromoCode(codeToApply);
    setCheckingCoupon(false);
    if (!result.ok) {
      setCouponError(result.error || "Invalid promo code.");
    } else {
      setCouponInput("");
    }
  };

  const handleBook = async () => {
    if (!selectedSlot || pending) return;
    if (!isSignedIn) {
      router.push(`/signin?callbackUrl=${encodeURIComponent(`/talent/${celebritySlug}`)}`);
      return;
    }

    setSubmitting(true);
    setBookingError(null);
    const payload: PendingBookingPayload = {
      slotId: selectedSlot.id,
      couponCode: coupon?.code ?? null,
      idempotencyKey: createClientIdempotencyKey(),
    };

    try {
      const result = await submitBookingRequest(payload);
      if (result.kind === "pending") {
        startWaiting(payload, result.data.retryAfterSeconds, result.data.message);
        setSubmitting(false);
        return;
      }

      if (result.kind === "unauthorized") {
        router.push(`/signin?callbackUrl=${encodeURIComponent(`/talent/${celebritySlug}`)}`);
        setSubmitting(false);
        return;
      }

      if (result.kind === "error") {
        setBookingError(result.error);
        setSubmitting(false);
        return;
      }

      clearWaiting();
      // Redirect browser straight to ticket checkout (seamless SSO — zero separate signup)
      window.location.assign(result.checkoutUrl);
    } catch {
      setBookingError("Network error while creating your booking.");
      setSubmitting(false);
    }
  };

  return (
    <div className="sticky top-24 rounded-3xl border border-stone-200 bg-white p-6 shadow-sm">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-neutral-500">
            Private {durationMinutes}-min 1:1
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-3xl font-bold tracking-tight text-neutral-950">
              {formatUsd(finalPriceCents)}
            </span>
            {discountCents > 0 && (
              <span className="text-base text-neutral-400 line-through">
                {formatUsd(originalPriceCents)}
              </span>
            )}
          </div>
        </div>
        {finalPriceCents === 0 && originalPriceCents > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
            <Sparkles className="h-3.5 w-3.5" />
            100% Off
          </span>
        )}
      </div>

      {/* Time slot picker */}
      <div className="mt-6">
        <label className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-neutral-500">
          <Calendar className="h-3.5 w-3.5" />
          Choose a 1:1 time slot
        </label>
        <div className="space-y-2">
          {slots.map((slot) => {
            const { dayLabel, timeLabel } = formatSlotTime(slot.startsAt);
            const isSelected = slot.id === selectedSlot?.id;
            return (
              <button
                key={slot.id}
                type="button"
                disabled={Boolean(pending)}
                onClick={() => setSelectedSlotId(slot.id)}
                className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-75 ${
                  isSelected
                    ? "border-neutral-950 bg-neutral-950 text-white shadow-sm"
                    : "border-stone-200 bg-stone-50/70 text-neutral-800 hover:border-stone-400"
                }`}
              >
                <div>
                  <p className="text-sm font-semibold">{dayLabel}</p>
                  <p className={`text-xs ${isSelected ? "text-neutral-300" : "text-neutral-500"}`}>
                    {timeLabel} · {durationMinutes} min private video
                  </p>
                </div>
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                    isSelected ? "border-white bg-white text-neutral-950" : "border-stone-300"
                  }`}
                >
                  {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Promo coupon box */}
      <div className="mt-6 rounded-2xl border border-stone-200 bg-stone-50/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-700">
            <Tag className="h-3.5 w-3.5" />
            Promo code
          </span>
          {!coupon && (
            <button
              type="button"
              onClick={() => void handleApplyCode("ACMEFREE")}
              className="text-xs font-semibold text-emerald-700 underline-offset-4 hover:underline"
            >
              Use ACMEFREE ($0)
            </button>
          )}
        </div>

        {coupon ? (
          <div className="mt-2.5 flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
            <div className="flex items-center gap-2">
              <Check className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>
                <strong className="font-mono">{coupon.code}</strong> · {coupon.percentOff}% off applied
              </span>
            </div>
            <button
              type="button"
              onClick={clearCoupon}
              className="text-emerald-700 hover:text-emerald-950"
              aria-label="Remove coupon"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="mt-2.5 flex gap-2">
            <input
              type="text"
              value={couponInput}
              onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleApplyCode(couponInput);
                }
              }}
              placeholder="Enter ACMEFREE"
              className="flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 font-mono text-xs uppercase text-neutral-900 placeholder:font-sans placeholder:normal-case placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none"
            />
            <button
              type="button"
              disabled={checkingCoupon || !couponInput.trim()}
              onClick={() => void handleApplyCode(couponInput)}
              className="rounded-xl bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-50"
            >
              Apply
            </button>
          </div>
        )}

        {couponError && <p className="mt-2 text-xs text-rose-600">{couponError}</p>}
      </div>

      {/* Order Summary */}
      <div className="mt-5 space-y-2 border-t border-stone-100 pt-4 text-sm">
        <div className="flex justify-between text-neutral-600">
          <span>1:1 session with {celebrityName}</span>
          <span>{formatUsd(originalPriceCents)}</span>
        </div>
        {discountCents > 0 && coupon && (
          <div className="flex justify-between text-emerald-700 font-medium">
            <span>Promo ({coupon.code})</span>
            <span>-{formatUsd(discountCents)}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-stone-100 pt-2 text-base font-bold text-neutral-950">
          <span>Total due today</span>
          <span>{formatUsd(finalPriceCents)}</span>
        </div>
      </div>

      {pending && (
        <div className="mt-4">
          <CommunitySetupNotice
            message={pending.message}
            detail={`Holding your 1:1 booking with ${celebrityName}. You'll continue to checkout automatically.`}
            secondsRemaining={secondsRemaining}
            checking={checking}
            onCheckNow={checkNow}
            onCancel={clearWaiting}
          />
        </div>
      )}

      {bookingError && (
        <div className="mt-4 rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-200">
          {bookingError}
        </div>
      )}

      <button
        type="button"
        disabled={submitting || Boolean(pending) || !selectedSlot}
        onClick={() => void handleBook()}
        className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-neutral-950 px-6 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-neutral-800 disabled:opacity-60"
      >
        {pending ? (
          "Waiting for room setup..."
        ) : submitting ? (
          "Opening ticket checkout..."
        ) : !isSignedIn ? (
          <>
            Sign in with Google to book
            <ArrowRight className="h-4 w-4" />
          </>
        ) : finalPriceCents === 0 ? (
          <>
            Claim Free 1:1 Ticket ($0)
            <ArrowRight className="h-4 w-4" />
          </>
        ) : (
          <>
            Continue to Checkout · {formatUsd(finalPriceCents)}
            <ArrowRight className="h-4 w-4" />
          </>
        )}
      </button>

      <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs text-neutral-500">
        <Lock className="h-3.5 w-3.5" />
        Instant ticket &amp; live room access — no extra account required.
      </p>

      {isSignedIn && (
        <div className="mt-5 rounded-2xl border border-stone-200 bg-stone-50/70 p-4">
          <p className="text-xs font-semibold text-neutral-900">
            Test live 1:1 right now as Celebrity + Fan
          </p>
          <p className="mt-1 text-xs text-neutral-600">
            Mint a 1-time host link as <strong>{celebrityName}</strong> (separate account), open it in an
            Incognito window to go live, then join from <strong>My Sessions</strong> here.
          </p>
          <div className="mt-3 flex justify-end">
            <CopyHostLinkButton celebrityId={celebrityId} celebrityName={celebrityName} />
          </div>
        </div>
      )}
    </div>
  );
}
