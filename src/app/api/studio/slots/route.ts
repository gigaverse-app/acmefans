import { and, eq, gt, lt, ne } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { db, ensureDbReady } from "@/db";
import { bookableWindows, celebrities, sessionSlots } from "@/db/schema";
import { canUseStudio } from "@/lib/studio-access";
import { auth } from "@/lib/auth";
import { communitySetupPendingResponse } from "@/lib/community-setup-response";
import { deterministicId } from "@/lib/idempotency";
import { checkBookableTime, ensureCommunity, ensureBookableWindow, TapInError } from "@/lib/tapin";

// Creating a community can take about 10 seconds before the calls that follow it.
export const maxDuration = 60;

const createSlotSchema = z.object({
  celebrityId: z.string().min(1),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(400).default(""),
  startsAt: z.string().datetime(),
  durationMinutes: z.coerce.number().int().min(10).max(60).default(15),
  priceDollars: z.coerce.number().min(0).max(5000),
  idempotencyKey: z.string().trim().min(1).max(128).optional().nullable(),
});

export async function POST(request: NextRequest) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  if (!canUseStudio(session.user)) return NextResponse.json({ error: "Studio access required." }, { status: 403 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const parsed = createSlotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please check all fields and try again." }, { status: 400 });
  }

  const [celebrity] = await db
    .select()
    .from(celebrities)
    .where(eq(celebrities.id, parsed.data.celebrityId))
    .limit(1);

  if (!celebrity) {
    return NextResponse.json({ error: "Celebrity not found." }, { status: 404 });
  }

  const start = new Date(Math.ceil(Date.parse(parsed.data.startsAt) / 60_000) * 60_000);
  if (start.getTime() <= Date.now()) {
    return NextResponse.json({ error: "Choose a future time." }, { status: 400 });
  }
  const end = new Date(start.getTime() + parsed.data.durationMinutes * 60 * 1000);
  const priceCents = Math.round(parsed.data.priceDollars * 100);
  const idempotencyKey =
    parsed.data.idempotencyKey?.trim() || request.headers.get("idempotency-key")?.trim() || null;
  const slotId = idempotencyKey
    ? deterministicId("slot", `${session.user.id}:${celebrity.id}:${idempotencyKey}`, 12)
    : `slot_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

  if (idempotencyKey) {
    const [existingSlot] = await db
      .select()
      .from(sessionSlots)
      .where(eq(sessionSlots.id, slotId))
      .limit(1);

    if (existingSlot) {
      return NextResponse.json(
        { id: existingSlot.id, celebritySlug: celebrity.slug },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const offer = {
    communityHandle: celebrity.tapinCommunityHandle,
    title: parsed.data.title,
    description: parsed.data.description || `${parsed.data.durationMinutes}-minute 1:1 session with ${celebrity.name}.`,
    startsAt: start.toISOString(), endsAt: end.toISOString(), priceCents,
  };
  // Include paid offers that have no TapIn window yet. Recheck under the write
  // transaction so simultaneous Studio submissions cannot list the same time twice.
  const overlaps = and(eq(sessionSlots.celebrityId, celebrity.id), ne(sessionSlots.id, slotId),
    lt(sessionSlots.startsAt, offer.endsAt), gt(sessionSlots.endsAt, offer.startsAt));
  const conflict = new TapInError(409, "This time overlaps an existing AcmeFans session.");

  try {
    if ((await db.select({ id: sessionSlots.id }).from(sessionSlots).where(overlaps).limit(1)).length) throw conflict;
    const community = await ensureCommunity({
      handle: celebrity.tapinCommunityHandle,
      name: celebrity.name,
      description: celebrity.tagline,
    });
    if (community.setupStatus === "pending") {
      return communitySetupPendingResponse(community.retryAfterSeconds, celebrity.name);
    }

    // Each availability has one price. Publish free slots now. For a paid listing
    // wait for the fan's coupon selection instead of creating two overlapping windows.
    const window = priceCents === 0 ? await ensureBookableWindow(offer) : undefined;
    if (!window) await checkBookableTime(offer);
    await db.transaction(async tx => {
      if ((await tx.select({ id: sessionSlots.id }).from(sessionSlots).where(overlaps).limit(1)).length) throw conflict;
      await tx.insert(sessionSlots).values({
        id: slotId, celebrityId: celebrity.id, title: offer.title, description: offer.description,
        startsAt: offer.startsAt, endsAt: offer.endsAt, priceCents,
      }).onConflictDoNothing();
      if (window) await tx.insert(bookableWindows).values({
        slotId, communityHandle: offer.communityHandle, availabilityId: window.id,
      }).onConflictDoNothing();
    });
  } catch (error) {
    const message = error instanceof TapInError ? error.message : "Could not schedule live session.";
    const status = error instanceof TapInError && error.status >= 400 && error.status < 600 ? error.status : 502;
    return NextResponse.json({ error: message }, { status });
  }
  return NextResponse.json(
    { id: slotId, celebritySlug: celebrity.slug },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
