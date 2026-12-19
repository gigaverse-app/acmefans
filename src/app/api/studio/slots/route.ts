import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { db, ensureDbReady } from "@/db";
import { celebrities, sessionSlots } from "@/db/schema";
import { auth } from "@/lib/auth";
import { ensureCommunity, ensureScheduledOneOnOneEvent, isTapInConfigured, TapInError } from "@/lib/tapin";

const createSlotSchema = z.object({
  celebrityId: z.string().min(1),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(400).default(""),
  startsAt: z.string().datetime(),
  durationMinutes: z.coerce.number().int().min(10).max(60).default(15),
  priceDollars: z.coerce.number().min(0).max(5000),
});

export async function POST(request: NextRequest) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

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

  const start = new Date(parsed.data.startsAt);
  const end = new Date(start.getTime() + parsed.data.durationMinutes * 60 * 1000);
  const priceCents = Math.round(parsed.data.priceDollars * 100);
  const slotId = `slot_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

  let tapinScheduledEventId: string | null = null;
  let tapinPaidTicketId: string | null = null;
  let tapinFreeTicketId: string | null = null;

  if (isTapInConfigured()) {
    try {
      await ensureCommunity({
        handle: celebrity.tapinCommunityHandle,
        name: celebrity.name,
        description: celebrity.tagline,
      });
      const provisioned = await ensureScheduledOneOnOneEvent({
        communityHandle: celebrity.tapinCommunityHandle,
        idempotencyKey: `acmefans-slot-${slotId}`,
        title: parsed.data.title,
        description: parsed.data.description || `1:1 live session with ${celebrity.name}`,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        timezone: "America/New_York",
        priceCents,
        freeOnly: priceCents === 0,
      });
      tapinScheduledEventId = provisioned.scheduledEventId;
      tapinPaidTicketId = provisioned.paidTicketId;
      tapinFreeTicketId = provisioned.freeTicketId;
    } catch (error) {
      const message = error instanceof TapInError ? error.message : "Could not schedule live session.";
      return NextResponse.json({ error: message }, { status: 502 });
    }
  }

  await db.insert(sessionSlots).values({
    id: slotId,
    celebrityId: celebrity.id,
    title: parsed.data.title,
    description: parsed.data.description || `${parsed.data.durationMinutes}-minute 1:1 session with ${celebrity.name}.`,
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    timezone: "America/New_York",
    priceCents,
    status: "open",
    tapinScheduledEventId,
    tapinPaidTicketId,
    tapinFreeTicketId,
  });

  return NextResponse.json({ id: slotId, celebritySlug: celebrity.slug }, { status: 201 });
}
