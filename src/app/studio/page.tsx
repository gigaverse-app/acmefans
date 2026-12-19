import { asc } from "drizzle-orm";
import { Radio, Video } from "lucide-react";
import { redirect } from "next/navigation";

import { StudioSlotForm } from "@/components/StudioSlotForm";
import { db, ensureDbReady } from "@/db";
import { celebrities } from "@/db/schema";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/signin?callbackUrl=/studio");
  }

  const { error } = await searchParams;
  const allCelebrities = await db.select().from(celebrities).orderBy(asc(celebrities.name));

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 sm:py-14 space-y-8">
      <div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1 text-xs font-medium text-neutral-700">
          <Video className="h-3.5 w-3.5" />
          Talent Studio
        </span>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-neutral-950">
          Publish 1:1 Sessions &amp; Go Live
        </h1>
        <p className="mt-1.5 text-sm text-neutral-600">
          Create new bookable paid 1:1 events for fans, or open the host green room directly.
        </p>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-xs">
        <h2 className="mb-4 text-base font-semibold text-neutral-950">Add a bookable 1:1 slot</h2>
        <StudioSlotForm
          celebrities={allCelebrities.map((c) => ({
            id: c.id,
            name: c.name,
            slug: c.slug,
            priceCents: c.priceCents,
            sessionDurationMinutes: c.sessionDurationMinutes,
          }))}
        />
      </section>

      <section className="rounded-3xl border border-stone-200 bg-white p-6 shadow-xs">
        <h2 className="text-base font-semibold text-neutral-950">Open Host Green Room</h2>
        <p className="mt-1 text-sm text-neutral-600">
          Launch the live room directly as the celebrity host — signed in automatically.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {allCelebrities.map((celeb) => (
            <div
              key={celeb.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-3.5"
            >
              <div className="flex items-center gap-3 min-w-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={celeb.avatarUrl}
                  alt={celeb.name}
                  className="h-10 w-10 shrink-0 rounded-xl object-cover object-top"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-neutral-950">{celeb.name}</p>
                  <p className="truncate text-xs text-neutral-500">{celeb.category}</p>
                </div>
              </div>
              <a
                href={`/api/studio/go-live?celebrityId=${encodeURIComponent(celeb.id)}`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-neutral-950 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-neutral-800"
              >
                <Radio className="h-3.5 w-3.5 text-rose-400" />
                Go Live
              </a>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
