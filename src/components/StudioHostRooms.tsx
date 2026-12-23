"use client";

import { Loader2, Radio } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
  CommunitySetupNotice,
  usePendingCommunityRetry,
} from "@/components/CommunitySetupNotice";
import { CopyHostLinkButton } from "@/components/CopyHostLinkButton";
import {
  COMMUNITY_SETUP_PENDING_MESSAGE,
  COMMUNITY_SETUP_TIMED_OUT_MESSAGE,
  isCommunitySetupPendingResponse,
} from "@/lib/community-setup";

export interface StudioHostCelebrity {
  id: string;
  name: string;
  category: string;
  avatarUrl: string;
}

interface PendingGoLivePayload {
  celebrityId: string;
  celebrityName: string;
}

const STORAGE_KEY = "acmefans:pending-studio-go-live";

export function StudioHostRooms({
  celebrities,
  initialPendingCelebrityId,
  initialRetryAfterSeconds,
}: {
  celebrities: StudioHostCelebrity[];
  initialPendingCelebrityId?: string | null;
  initialRetryAfterSeconds?: number | null;
}) {
  const router = useRouter();
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const attemptGoLive = useCallback(async (payload: PendingGoLivePayload) => {
    setLaunchingId(payload.celebrityId);
    setError(null);
    try {
      const response = await fetch(
        `/api/studio/go-live?celebrityId=${encodeURIComponent(payload.celebrityId)}&format=json`,
        {
          headers: { Accept: "application/json" },
          cache: "no-store",
        },
      );
      const data = (await response.json().catch(() => ({}))) as { url?: string; error?: string };

      if (response.status === 202 && isCommunitySetupPendingResponse(data)) {
        return { kind: "pending" as const, data };
      }

      if (response.status === 401) {
        router.push("/signin?callbackUrl=/studio");
        return { kind: "done" as const };
      }

      if (!response.ok || !data.url) {
        return {
          kind: "error" as const,
          error: data.error || "Could not open green room.",
        };
      }

      return { kind: "ready" as const, url: data.url };
    } finally {
      setLaunchingId(null);
    }
  }, [router]);

  const {
    pending,
    checking,
    secondsRemaining,
    hydrated,
    startWaiting,
    clearWaiting,
    checkNow,
  } = usePendingCommunityRetry<PendingGoLivePayload>({
    storageKey: STORAGE_KEY,
    onTimedOut: () => setError(COMMUNITY_SETUP_TIMED_OUT_MESSAGE),
    onRetry: async (payload) => {
      const result = await attemptGoLive(payload);
      if (result.kind === "pending") {
        startWaiting(payload, result.data.retryAfterSeconds, result.data.message);
      } else if (result.kind === "ready") {
        clearWaiting();
        window.location.assign(result.url);
      } else if (result.kind === "error") {
        clearWaiting();
        setError(result.error);
      } else {
        clearWaiting();
      }
    },
  });

  useEffect(() => {
    if (!hydrated || !initialPendingCelebrityId) return;
    const match = celebrities.find((c) => c.id === initialPendingCelebrityId);
    if (!match) return;
    if (!pending || pending.payload.celebrityId !== match.id) {
      startWaiting(
        { celebrityId: match.id, celebrityName: match.name },
        initialRetryAfterSeconds ?? undefined,
        COMMUNITY_SETUP_PENDING_MESSAGE,
      );
    }
    router.replace("/studio");
  }, [
    hydrated,
    initialPendingCelebrityId,
    initialRetryAfterSeconds,
    celebrities,
    pending,
    startWaiting,
    router,
  ]);

  const handleGoLive = async (celeb: StudioHostCelebrity) => {
    if (launchingId !== null || checking) return;
    if (pending && pending.payload.celebrityId !== celeb.id) {
      clearWaiting();
    }
    const payload: PendingGoLivePayload = {
      celebrityId: celeb.id,
      celebrityName: celeb.name,
    };
    const result = await attemptGoLive(payload).catch(() => ({
      kind: "error" as const,
      error: "Network error while opening green room.",
    }));
    if (result.kind === "pending") {
      startWaiting(payload, result.data.retryAfterSeconds, result.data.message);
    } else if (result.kind === "ready") {
      clearWaiting();
      window.location.assign(result.url);
    } else if (result.kind === "error") {
      clearWaiting();
      setError(result.error);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {pending && (
        <CommunitySetupNotice
          message={pending.message}
          detail={`Opening host green room for ${pending.payload.celebrityName} as soon as it is ready.`}
          secondsRemaining={secondsRemaining}
          checking={checking}
          onCheckNow={checkNow}
          onCancel={clearWaiting}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {celebrities.map((celeb) => {
          const isLaunching = launchingId === celeb.id;
          const isWaitingThis = pending?.payload.celebrityId === celeb.id;
          return (
            <div
              key={celeb.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-3.5"
            >
              <div className="flex items-center gap-3 min-w-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={celeb.avatarUrl}
                  alt={celeb.name}
                  className="h-10 w-10 shrink-0 rounded-xl object-cover object-top"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-neutral-950">{celeb.name}</p>
                  <p className="truncate text-xs text-neutral-500">{celeb.category}</p>
                </div>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={launchingId !== null || checking || isWaitingThis}
                  onClick={() => void handleGoLive(celeb)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-neutral-950 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-60"
                >
                  {isLaunching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Radio className="h-3.5 w-3.5 text-rose-400" />
                  )}
                  {isWaitingThis ? "Setting up..." : isLaunching ? "Opening..." : "Go Live"}
                </button>
                <CopyHostLinkButton celebrityId={celeb.id} celebrityName={celeb.name} compact />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
