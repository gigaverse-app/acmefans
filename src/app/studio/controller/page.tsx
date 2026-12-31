import { asc } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";

import { LiveController } from "@/components/LiveController";
import { db, ensureDbReady } from "@/db";
import { celebrities } from "@/db/schema";
import { auth } from "@/lib/auth";
import { liveControllerEnabled } from "@/lib/live-controller";
import { canUseStudio } from "@/lib/studio-access";

export const dynamic = "force-dynamic";

export default async function LiveControllerPage() {
  if (!liveControllerEnabled()) notFound();
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) redirect("/signin?callbackUrl=/studio/controller");
  if (!canUseStudio(session.user)) redirect("/");

  const hosts = await db
    .select({ id: celebrities.id, name: celebrities.name })
    .from(celebrities)
    .orderBy(asc(celebrities.name));

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 sm:px-6">
      <div>
        <p className="text-xs font-medium text-neutral-500">Experimental</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-neutral-950">Control a live show</h1>
        <p className="mt-1.5 text-sm text-neutral-600">
          Run the show from a second device. The host keeps broadcasting, and this page never joins the room.
        </p>
      </div>
      <LiveController hosts={hosts} />
    </div>
  );
}
