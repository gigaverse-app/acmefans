import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { db, ensureDbReady } from "@/db";
import { celebrities } from "@/db/schema";
import { auth } from "@/lib/auth";
import { liveCommandRequest, liveControllerEnabled } from "@/lib/live-controller";
import { canUseStudio } from "@/lib/studio-access";
import { readLiveShow, sendLiveCommand, TapInError } from "@/lib/tapin";

const headers = { "Cache-Control": "no-store" };
const refuse = (status: number, error: string) => NextResponse.json({ error }, { status, headers });

async function studioRefusal() {
  if (!liveControllerEnabled()) return refuse(404, "Not found.");
  const session = await auth();
  if (!session?.user?.id) return refuse(401, "Please sign in first.");
  if (!canUseStudio(session.user)) return refuse(403, "Studio access required.");
}

async function communityOf(celebrityId: string) {
  await ensureDbReady();
  const [celebrity] = await db.select().from(celebrities).where(eq(celebrities.id, celebrityId)).limit(1);
  return celebrity?.tapinCommunityHandle;
}

async function respond(action: () => Promise<unknown>) {
  try {
    return NextResponse.json(await action(), { headers });
  } catch (error) {
    if (error instanceof TapInError) {
      const response = refuse(error.status, error.message);
      if (error.retryAfterSeconds) response.headers.set("Retry-After", String(error.retryAfterSeconds));
      return response;
    }
    if (error instanceof ZodError) return refuse(502, "TapIn returned an unexpected response.");
    return refuse(502, "Could not reach the live show. Check its state before sending a command again.");
  }
}

export async function GET(request: NextRequest) {
  const refusal = await studioRefusal();
  if (refusal) return refusal;
  const community = await communityOf(request.nextUrl.searchParams.get("celebrityId") ?? "");
  if (!community) return refuse(404, "Celebrity not found.");
  return respond(() => readLiveShow(community, request.nextUrl.searchParams.get("roomId") ?? undefined));
}

export async function POST(request: NextRequest) {
  const refusal = await studioRefusal();
  if (refusal) return refusal;
  const body = liveCommandRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return refuse(400, "Invalid live command.");
  const { celebrityId, roomId, command } = body.data;
  const community = await communityOf(celebrityId);
  if (!community) return refuse(404, "Celebrity not found.");
  return respond(async () => {
    await sendLiveCommand(community, roomId, command);
    return { ok: true };
  });
}
