import { createHash, randomBytes } from "node:crypto";
import { APIError, Sandbox } from "@vercel/sandbox";
import { and, eq, gt, inArray, lte, or } from "drizzle-orm";
import { after } from "next/server";
import { db } from "@/db";
import { bookings, celebrities, ticketSessions as jobs, type TicketSession } from "@/db/schema";
import { endBroadcast, startBroadcast } from "@/lib/tapin";

const sample = "https://gigaverse-dev-static.s3.us-east-1.amazonaws.com/load-test/talking-heads/landscape/woman-checking-phone-test-sound.mp4";
const leaseMs = 90_000;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function getSession(bookingId: string, userId?: string) {
  const [row] = await db.select({ ticket: jobs, booking: bookings, celebrity: celebrities })
    .from(jobs).innerJoin(bookings, eq(jobs.bookingId, bookings.id))
    .innerJoin(celebrities, eq(bookings.celebrityId, celebrities.id))
    .where(and(eq(jobs.bookingId, bookingId),
      userId === undefined ? undefined : eq(bookings.userId, userId),
      eq(jobs.eventId, bookings.tapinScheduledEventId),
      eq(jobs.communityHandle, celebrities.tapinCommunityHandle)));
  return row;
}

async function stopSandbox(name: string) {
  try {
    const sandbox = await Sandbox.get({ name });
    if (sandbox.status === "running") await sandbox.stop();
    else if (!["stopped", "failed", "aborted"].includes(sandbox.status)) throw Error("Still stopping");
  } catch (error) {
    if (!(error instanceof APIError && error.response.status === 404)) throw error;
  }
}

async function closeRoom(ticket: TicketSession) {
  // A failed end stays retryable. The exact SID prevents closing a replacement room.
  if (ticket.roomId) await endBroadcast(ticket, ticket.roomId);
  await db.update(jobs).set({ phase: "ended" })
    .where(and(eq(jobs.bookingId, ticket.bookingId), eq(jobs.phase, "ending")));
}

export async function reconcile(bookingId: string) {
  const row = await getSession(bookingId);
  if (!row) return;
  const { ticket, celebrity } = row;
  const id = eq(jobs.bookingId, bookingId);
  const now = Date.now();
  if (ticket.phase === "ended") return;
  if (ticket.phase === "ending" || ticket.deadline <= now) {
    const [closing] = await db.update(jobs).set({ phase: "ending" })
      .where(and(id, or(eq(jobs.phase, "ending"), lte(jobs.deadline, now)))).returning();
    if (closing) {
      if (closing.sandbox) await stopSandbox(closing.sandbox);
      await closeRoom(closing);
    }
    return;
  }
  if (!ticket.purchaseId || !["queued", "starting"].includes(ticket.phase) || ticket.leaseUntil > now) return;

  const token = randomBytes(32).toString("hex");
  const owner = and(id, eq(jobs.callbackHash, hash(token)), eq(jobs.phase, "starting"));
  // One writer wins even across Vercel isolates. A superseded launcher cannot
  // publish credentials or acknowledge readiness under the replacement lease.
  const [claim] = await db.update(jobs).set({
    phase: "starting", callbackHash: hash(token), leaseUntil: now + leaseMs,
  }).where(and(id, inArray(jobs.phase, ["queued", "starting"]),
    lte(jobs.leaseUntil, now), gt(jobs.deadline, now))).returning();
  if (!claim) return;

  const snapshotId = process.env.ACME_BROADCAST_SNAPSHOT_ID;
  const origin = process.env.ACME_APP_URL || process.env.AUTH_URL;
  if (!snapshotId || !origin || new URL(origin).protocol !== "https:") throw Error("Missing broadcast config");
  // A detached command may have launched even if its HTTP response was lost.
  // Stop the recorded sandbox before retrying, never assume its worker exited.
  if (claim.sandbox) await stopSandbox(claim.sandbox);
  const room = await startBroadcast(claim, celebrity);
  const [saved] = await db.update(jobs).set({ roomId: room.roomId, sandbox: null })
    .where(owner).returning();
  if (!saved) return;
  const seconds = Math.floor((saved.deadline - Date.now()) / 1000);
  if (seconds < 1) return;
  const sandbox = await Sandbox.create({
    source: { type: "snapshot", snapshotId }, persistent: false, timeout: (seconds + 120) * 1000,
  });
  const [launch] = await db.update(jobs).set({ sandbox: sandbox.name })
    .where(and(owner, gt(jobs.leaseUntil, Date.now()), gt(jobs.deadline, Date.now()))).returning();
  if (!launch) {
    await sandbox.stop();
    return;
  }
  await sandbox.runCommand({
    cmd: "/vercel/sandbox/.venv/bin/python", args: ["/vercel/sandbox/broadcast.py"], detached: true,
    env: {
      LIVEKIT_URL: room.livekitUrl, LIVEKIT_TOKEN: room.token,
      ROOM_ID: room.roomId, SCHEDULED_EVENT_ID: claim.eventId,
      DEADLINE_MS: String(launch.deadline),
      DURATION_SECONDS: String(Math.ceil((launch.deadline - Date.now()) / 1000)),
      MEDIA_URL: process.env.ACME_BROADCAST_MEDIA_URL || sample,
      CALLBACK_URL: new URL(`/api/broadcast/${bookingId}/callback`, origin).href,
      CALLBACK_TOKEN: token,
    },
  });
}

export async function workerCallback(bookingId: string, token: string, data: {
  roomId: string; scheduledEventId: string; status: "ready" | "failed" | "ended";
}) {
  const attempt = and(eq(jobs.bookingId, bookingId), eq(jobs.callbackHash, hash(token)),
    eq(jobs.roomId, data.roomId), eq(jobs.eventId, data.scheduledEventId));
  if (data.status === "ready") {
    const [live] = await db.update(jobs).set({ phase: "live" })
      .where(and(attempt, inArray(jobs.phase, ["starting", "live"]), gt(jobs.deadline, Date.now()))).returning();
    return !!live;
  }
  if (data.status === "failed") {
    const [retry] = await db.update(jobs).set({ phase: "queued", leaseUntil: Date.now() + 5000 })
      .where(and(attempt, eq(jobs.phase, "starting"))).returning();
    if (retry) return true;
  }
  const [closing] = await db.update(jobs).set({ phase: "ending" })
    .where(and(attempt, inArray(jobs.phase, ["starting", "live", "ending"]))).returning();
  if (closing) {
    await closeRoom(closing);
    // Let the detached worker receive its acknowledgment before stopping its VM.
    const name = closing.sandbox;
    if (name) after(() => stopSandbox(name));
    return true;
  }
  return !!(await db.select().from(jobs).where(and(attempt,
    data.status === "failed" ? inArray(jobs.phase, ["queued", "ended"]) : eq(jobs.phase, "ended"))))[0];
}
