import { ensureDbReady } from "@/db";
import { auth } from "@/lib/auth";
import { getSession, reconcile } from "@/lib/broadcast";

export const maxDuration = 60;

export async function POST(_request: Request, context: { params: Promise<{ bookingId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401 });
  await ensureDbReady();
  const { bookingId } = await context.params;
  const row = await getSession(bookingId, session.user.id);
  if (!row) return new Response(null, { status: 404 });
  const { phase, leaseUntil, deadline } = row.ticket;
  if (deadline <= Date.now() || phase === "ending" ||
      (["starting", "queued"].includes(phase) && leaseUntil <= Date.now())) {
    try {
      await reconcile(bookingId);
    } catch {
      return new Response(null, { status: 503 });
    }
  }
  return Response.json({ phase: deadline > Date.now() ? phase : "ended" }, { headers: { "Cache-Control": "no-store" } });
}
