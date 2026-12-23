import { and, eq, inArray, lte, ne, or } from "drizzle-orm";
import { db, ensureDbReady } from "@/db";
import { celebrities, bookings, ticketSessions as jobs } from "@/db/schema";
import { reconcile } from "@/lib/broadcast";

export const maxDuration = 60;

// Fallback when neither browser nor worker can finish a handoff. The lease
// still applies when a scheduled sweep overlaps a webhook or an owner poll.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return new Response(null, { status: 401 });
  }
  await ensureDbReady();
  const now = Date.now();
  const due = await db.select({ id: jobs.bookingId }).from(jobs)
    .innerJoin(bookings, eq(bookings.id, jobs.bookingId))
    .innerJoin(celebrities, eq(celebrities.id, bookings.celebrityId))
    .where(and(eq(jobs.communityHandle, celebrities.tapinCommunityHandle), ne(jobs.phase, "ended"), or(
      eq(jobs.phase, "ending"), lte(jobs.deadline, now),
      and(inArray(jobs.phase, ["queued", "starting"]), lte(jobs.leaseUntil, now)),
    ))).orderBy(jobs.deadline).limit(10);
  const results = await Promise.allSettled(due.map(row => reconcile(row.id)));
  const failures = results.filter(r => r.status === "rejected").length;
  return Response.json({ checked: due.length, failures }, { status: failures ? 503 : 200 });
}
