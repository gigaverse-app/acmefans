import { eq } from "drizzle-orm";
import { ArrowLeft, Mic, PhoneOff, ShieldCheck, Video } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { db, ensureDbReady } from "@/db";
import { bookings, celebrities } from "@/db/schema";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function SandboxRoomPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/signin");
  }

  const { bookingId } = await params;
  let celebrityName = "Talent";
  let avatarUrl = "/avatars/elena.svg";
  let isHostPreview = false;

  if (bookingId.startsWith("host-")) {
    const slug = bookingId.slice("host-".length);
    const [celeb] = await db.select().from(celebrities).where(eq(celebrities.slug, slug)).limit(1);
    if (!celeb) notFound();
    celebrityName = celeb.name;
    avatarUrl = celeb.avatarUrl;
    isHostPreview = true;
  } else {
    const [row] = await db
      .select({ booking: bookings, celebrity: celebrities })
      .from(bookings)
      .innerJoin(celebrities, eq(bookings.celebrityId, celebrities.id))
      .where(eq(bookings.id, bookingId))
      .limit(1);
    if (!row || row.booking.userId !== session.user.id) notFound();
    celebrityName = row.celebrity.name;
    avatarUrl = row.celebrity.avatarUrl;
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-4 flex items-center justify-between">
        <Link
          href={isHostPreview ? "/studio" : "/bookings"}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-600 hover:text-neutral-950"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to {isHostPreview ? "Talent Studio" : "My Sessions"}
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
          <ShieldCheck className="h-3.5 w-3.5" />
          Signed in automatically as {session.user.name || session.user.email}
        </span>
      </div>

      <div className="overflow-hidden rounded-3xl bg-neutral-950 text-white shadow-xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-semibold">
              <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
              LIVE 1:1
            </span>
            <span className="text-sm font-medium">
              {isHostPreview ? `${celebrityName} — Host Green Room` : `Private 1:1 with ${celebrityName}`}
            </span>
          </div>
          <span className="text-xs text-neutral-400">Sandbox preview (set TAPIN_API_KEY for live video)</span>
        </div>

        <div className="grid gap-4 p-6 md:grid-cols-2">
          <div className="relative aspect-video overflow-hidden rounded-2xl bg-neutral-900 ring-1 ring-white/10">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={avatarUrl} alt={celebrityName} className="h-full w-full object-cover object-top" />
            <div className="absolute bottom-3 left-3 rounded-full bg-black/60 px-3 py-1 text-xs font-medium backdrop-blur-md">
              {celebrityName} · Host
            </div>
          </div>

          <div className="relative flex aspect-video flex-col items-center justify-center rounded-2xl bg-neutral-900 ring-1 ring-white/10">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 text-xl font-semibold">
              {(session.user.name || "F").slice(0, 1).toUpperCase()}
            </span>
            <p className="mt-3 text-sm font-medium">{session.user.name || session.user.email}</p>
            <p className="mt-0.5 text-xs text-neutral-400">You (connected via 1-click SSO)</p>
          </div>
        </div>

        <div className="flex items-center justify-center gap-4 border-t border-white/10 px-6 py-4">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white">
            <Mic className="h-5 w-5" />
          </span>
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white">
            <Video className="h-5 w-5" />
          </span>
          <Link
            href={isHostPreview ? "/studio" : "/bookings"}
            className="flex h-11 items-center gap-2 rounded-full bg-rose-600 px-5 text-sm font-semibold text-white transition hover:bg-rose-500"
          >
            <PhoneOff className="h-4 w-4" />
            Leave Room
          </Link>
        </div>
      </div>
    </div>
  );
}
