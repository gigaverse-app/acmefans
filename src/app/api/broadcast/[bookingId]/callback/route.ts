import { z } from "zod";
import { ensureDbReady } from "@/db";
import { workerCallback } from "@/lib/broadcast";

const callback = z.object({
  scheduledEventId: z.string().min(1),
  roomId: z.string().min(1),
  status: z.enum(["ready", "failed", "ended"]),
});

export async function POST(request: Request, context: { params: Promise<{ bookingId: string }> }) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return new Response(null, { status: 401 });
  const parsed = callback.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const { bookingId } = await context.params;
  try {
    await ensureDbReady();
    const accepted = await workerCallback(bookingId, token, parsed.data);
    return new Response(null, { status: accepted ? 204 : 403 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
