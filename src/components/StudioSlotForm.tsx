"use client";

import { PlusCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

interface CelebrityOption {
  id: string;
  name: string;
  slug: string;
  priceCents: number;
  sessionDurationMinutes: number;
}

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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setCreatedSlug(null);

    const startsAt = new Date(Date.now() + Number(hoursFromNow || 6) * 60 * 60 * 1000).toISOString();

    try {
      const response = await fetch("/api/studio/slots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          celebrityId,
          title,
          startsAt,
          durationMinutes: Number(durationMinutes),
          priceDollars: Number(priceDollars),
        }),
      });
      const data = (await response.json()) as { celebritySlug?: string; error?: string };
      if (!response.ok) {
        setError(data.error || "Could not create slot.");
      } else {
        setCreatedSlug(data.celebritySlug ?? null);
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
        disabled={submitting}
        className="inline-flex items-center gap-2 rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-60"
      >
        <PlusCircle className="h-4 w-4" />
        {submitting ? "Publishing..." : "Publish Bookable 1:1 Event"}
      </button>
    </form>
  );
}
