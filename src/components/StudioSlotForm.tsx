"use client";

import { PlusCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import {
  CommunitySetupNotice,
  createClientIdempotencyKey,
  usePendingCommunityRetry,
} from "@/components/CommunitySetupNotice";
import { isCommunitySetupPendingResponse } from "@/lib/community-setup";

interface CelebrityOption {
  id: string;
  name: string;
  slug: string;
  priceCents: number;
  sessionDurationMinutes: number;
}

interface PendingStudioSlotPayload {
  celebrityId: string;
  celebrityName: string;
  title: string;
  startsAt: string;
  durationMinutes: number;
  priceDollars: number;
  idempotencyKey: string;
}

const STORAGE_KEY = "acmefans:pending-studio-slot";

export function StudioSlotForm({ celebrities }: { celebrities: CelebrityOption[] }) {
  const router = useRouter();
  const [celebrityId, setCelebrityId] = useState(celebrities[0]?.id ?? "");
  const [title, setTitle] = useState("VIP 1:1 Backstage Hangout");
  const [priceDollars, setPriceDollars] = useState("150");
  const [durationMinutes, setDurationMinutes] = useState("15");
  const [hoursFromNow, setHoursFromNow] = useState("6");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdSlug, setCreatedSlug] = useState<string | null>(null);

  const submitSlotRequest = useCallback(async (payload: PendingStudioSlotPayload) => {
    const response = await fetch("/api/studio/slots", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": payload.idempotencyKey,
      },
      body: JSON.stringify({
        celebrityId: payload.celebrityId,
        title: payload.title,
        startsAt: payload.startsAt,
        durationMinutes: payload.durationMinutes,
        priceDollars: payload.priceDollars,
        idempotencyKey: payload.idempotencyKey,
      }),
    });
    const data = (await response.json().catch(() => ({}))) as {
      celebritySlug?: string;
      error?: string;
    };

    if (response.status === 202 && isCommunitySetupPendingResponse(data)) {
      return { kind: "pending" as const, data };
    }

    if (!response.ok) {
      return { kind: "error" as const, error: data.error || "Could not create slot." };
    }

    return { kind: "ready" as const, celebritySlug: data.celebritySlug ?? null };
  }, []);

  const {
    pending,
    checking,
    secondsRemaining,
    startWaiting,
    clearWaiting,
    checkNow,
  } = usePendingCommunityRetry<PendingStudioSlotPayload>({
    storageKey: STORAGE_KEY,
    onRetry: async (payload) => {
      setError(null);
      try {
        const result = await submitSlotRequest(payload);
        if (result.kind === "pending") {
          startWaiting(payload, result.data.retryAfterSeconds, result.data.message);
        } else if (result.kind === "ready") {
          clearWaiting();
          setCreatedSlug(result.celebritySlug);
          router.refresh();
        } else {
          clearWaiting();
          setError(result.error);
        }
      } catch {
        clearWaiting();
        setError("Network error while checking room setup.");
      }
    },
  });

  useEffect(() => {
    if (!pending) return;
    setCelebrityId(pending.payload.celebrityId);
    setTitle(pending.payload.title);
    setPriceDollars(String(pending.payload.priceDollars));
    setDurationMinutes(String(pending.payload.durationMinutes));
  }, [pending]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;

    setSubmitting(true);
    setError(null);
    setCreatedSlug(null);

    const celebrityName =
      celebrities.find((c) => c.id === celebrityId)?.name ?? "this celebrity";
    const startsAt = new Date(
      Date.now() + Number(hoursFromNow || 6) * 60 * 60 * 1000,
    ).toISOString();

    const payload: PendingStudioSlotPayload = {
      celebrityId,
      celebrityName,
      title,
      startsAt,
      durationMinutes: Number(durationMinutes),
      priceDollars: Number(priceDollars),
      idempotencyKey: createClientIdempotencyKey(),
    };

    try {
      const result = await submitSlotRequest(payload);
      if (result.kind === "pending") {
        startWaiting(payload, result.data.retryAfterSeconds, result.data.message);
      } else if (result.kind === "error") {
        setError(result.error);
      } else {
        clearWaiting();
        setCreatedSlug(result.celebritySlug);
        router.refresh();
      }
    } catch {
      setError("Network error while creating slot.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <fieldset disabled={submitting || Boolean(pending)} className="space-y-4 disabled:opacity-75">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-semibold text-neutral-700">Talent</label>
          <select
            value={celebrityId}
            onChange={(e) => setCelebrityId(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
          >
            {celebrities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-neutral-700">Session title</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-neutral-700">Price (USD)</label>
          <input
            type="number"
            min="0"
            max="5000"
            step="1"
            required
            value={priceDollars}
            onChange={(e) => setPriceDollars(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-neutral-700">Duration (min)</label>
          <input
            type="number"
            min="10"
            max="60"
            step="5"
            required
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-neutral-700">Starts in (hours)</label>
          <input
            type="number"
            min="1"
            max="168"
            required
            value={hoursFromNow}
            onChange={(e) => setHoursFromNow(e.target.value)}
            className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />
        </div>
      </div>
      </fieldset>

      {pending && (
        <CommunitySetupNotice
          message={pending.message}
          detail={`Holding "${pending.payload.title}" for ${pending.payload.celebrityName} and publishing automatically once ready.`}
          secondsRemaining={secondsRemaining}
          checking={checking}
          onCheckNow={checkNow}
          onCancel={clearWaiting}
        />
      )}

      {error && (
        <p className="rounded-xl bg-rose-50 px-3.5 py-2 text-xs text-rose-700 ring-1 ring-rose-200">{error}</p>
      )}
      {createdSlug && (
        <p className="rounded-xl bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
          Bookable 1:1 session published! View it on{" "}
          <a href={`/talent/${createdSlug}`} className="font-semibold underline">
            /talent/{createdSlug}
          </a>
          .
        </p>
      )}

      <button
        type="submit"
        disabled={submitting || Boolean(pending)}
        className="inline-flex items-center gap-2 rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-60"
      >
        <PlusCircle className="h-4 w-4" />
        {pending ? "Waiting for room setup..." : submitting ? "Publishing..." : "Publish Bookable 1:1 Event"}
      </button>
    </form>
  );
}
