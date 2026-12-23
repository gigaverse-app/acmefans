"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { TicketSession } from "@/db/schema";

export function SessionActions({ bookingId, phase, watch }: {
  bookingId: string; phase: TicketSession["phase"]; watch: boolean;
}) {
  const router = useRouter();
  const [watching, setWatching] = useState(watch);
  const [retry, setRetry] = useState(false);
  const path = `/api/bookings/${bookingId}`;
  useEffect(() => {
    if (watching && phase === "live") {
      window.location.replace(path + "/join");
      return;
    }
    if (!["starting", "queued", "ending"].includes(phase) && !(watching && phase === "pending")) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const response = await fetch(path + "/status", { method: "POST" });
        if (response.status === 401 || response.status === 404) return router.refresh();
        if (!response.ok) throw Error();
        const data = await response.json();
        if (cancelled) return;
        setRetry(false);
        if (data.phase === "live" && watching) return window.location.replace(path + "/join");
        if (data.phase !== phase) router.refresh();
      } catch {
        if (!cancelled) setRetry(true);
      }
      if (!cancelled) timer = setTimeout(check, 3000);
    }
    void check();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [watching, phase, path, router]);

  const button = "rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-semibold text-white hover:bg-neutral-800";
  if (phase === "live" || phase === "scheduled") {
    return <a className={button} href={path + "/join"}>Enter Live Room</a>;
  }
  if (phase === "ended") return null;
  return (
    <div className="flex max-w-xs flex-col items-start gap-2 text-sm text-neutral-600">
      {phase === "pending" && (
        <a className={button} href={path + "/join?mode=checkout"} target="_blank" rel="noopener noreferrer"
          onClick={() => setWatching(true)}>Open ticket checkout</a>
      )}
      <span role="status">
        {retry ? "Reconnecting…" : phase === "pending" ?
          "Finish checkout in the new tab and return here." :
          phase === "ending" ? "Closing room…" : "Starting your prerecorded host…"}
      </span>
    </div>
  );
}
