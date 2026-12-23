import { asc } from "drizzle-orm";
import { Video } from "lucide-react";
import { redirect } from "next/navigation";

import { StudioHostRooms } from "@/components/StudioHostRooms";
import { StudioSlotForm } from "@/components/StudioSlotForm";
import { db, ensureDbReady } from "@/db";
import { celebrities } from "@/db/schema";
import { canUseStudio } from "@/lib/studio-access";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; settingUpCelebrity?: string; retryAfter?: string }>;
}) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/signin?callbackUrl=/studio");
  }

  if (!canUseStudio(session.user)) redirect("/");

  const { error, settingUpCelebrity, retryAfter } = await searchParams;
  const parsedRetryAfter = retryAfter ? Number.parseInt(retryAfter, 10) : undefined;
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
          List a 1:1 session or open the host green room. Free slots publish to TapIn now.
          Paid slots publish at checkout so fans can apply ACMEFREE.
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
        <div className="mt-4">
          <StudioHostRooms
            celebrities={allCelebrities.map((c) => ({
              id: c.id,
              name: c.name,
              category: c.category,
              avatarUrl: c.avatarUrl,
            }))}
            initialPendingCelebrityId={settingUpCelebrity ?? null}
            initialRetryAfterSeconds={
              parsedRetryAfter && Number.isFinite(parsedRetryAfter) ? parsedRetryAfter : null
            }
          />
        </div>
      </section>
    </div>
  );
}
