"use client";

import { Clock, Loader2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  COMMUNITY_SETUP_PENDING_MESSAGE,
  normalizeRetryAfterSeconds,
} from "@/lib/community-setup";

const MAX_PENDING_AGE_MS = 30 * 60 * 1000;

export interface PendingCommunityWait<TPayload> {
  payload: TPayload;
  message: string;
  retryAfterSeconds: number;
  nextCheckAt: number;
  createdAt: number;
}

export function createClientIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function readStoredPending<TPayload>(storageKey: string): PendingCommunityWait<TPayload> | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingCommunityWait<TPayload>>;
    if (
      !parsed ||
      parsed.payload === undefined ||
      typeof parsed.nextCheckAt !== "number" ||
      typeof parsed.createdAt !== "number"
    ) {
      window.sessionStorage.removeItem(storageKey);
      return null;
    }
    if (Date.now() - parsed.createdAt > MAX_PENDING_AGE_MS) {
      window.sessionStorage.removeItem(storageKey);
      return null;
    }
    return {
      payload: parsed.payload,
      message: typeof parsed.message === "string" ? parsed.message : COMMUNITY_SETUP_PENDING_MESSAGE,
      retryAfterSeconds: normalizeRetryAfterSeconds(parsed.retryAfterSeconds),
      nextCheckAt: parsed.nextCheckAt,
      createdAt: parsed.createdAt,
    };
  } catch {
    return null;
  }
}

function writeStoredPending<TPayload>(
  storageKey: string,
  state: PendingCommunityWait<TPayload> | null,
): void {
  try {
    if (!state) {
      window.sessionStorage.removeItem(storageKey);
    } else {
      window.sessionStorage.setItem(storageKey, JSON.stringify(state));
    }
  } catch {
    // ignore storage errors (e.g. private browsing restrictions)
  }
}

export function usePendingCommunityRetry<TPayload>(options: {
  storageKey: string;
  enabled?: boolean;
  /** Repeat the request. A rejection (such as a dropped connection) keeps waiting. */
  onRetry: (payload: TPayload) => Promise<void>;
  /** Called when setup has not finished within the longest wait. */
  onTimedOut: () => void;
}) {
  const { storageKey, enabled = true, onRetry, onTimedOut } = options;
  const [pending, setPending] = useState<PendingCommunityWait<TPayload> | null>(null);
  const [checking, setChecking] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [hydrated, setHydrated] = useState(false);

  const onRetryRef = useRef(onRetry);
  onRetryRef.current = onRetry;
  const onTimedOutRef = useRef(onTimedOut);
  onTimedOutRef.current = onTimedOut;
  const pendingRef = useRef<PendingCommunityWait<TPayload> | null>(null);
  pendingRef.current = pending;
  const inFlightRef = useRef(false);

  useEffect(() => {
    const stored = readStoredPending<TPayload>(storageKey);
    if (stored) {
      pendingRef.current = stored;
      setPending(stored);
      setSecondsRemaining(Math.max(0, Math.ceil((stored.nextCheckAt - Date.now()) / 1000)));
    }
    setHydrated(true);
  }, [storageKey]);

  const clearWaiting = useCallback(() => {
    writeStoredPending(storageKey, null);
    pendingRef.current = null;
    setPending(null);
    setSecondsRemaining(0);
  }, [storageKey]);

  const startWaiting = useCallback(
    (payload: TPayload, retryAfterSeconds?: number | null, message?: string) => {
      const now = Date.now();
      const existingCreatedAt = pendingRef.current?.createdAt;
      const createdAt = typeof existingCreatedAt === "number" ? existingCreatedAt : now;
      if (now - createdAt > MAX_PENDING_AGE_MS) {
        clearWaiting();
        onTimedOutRef.current();
        return;
      }
      const normalized = normalizeRetryAfterSeconds(retryAfterSeconds);
      const nextState: PendingCommunityWait<TPayload> = {
        payload,
        message: message || COMMUNITY_SETUP_PENDING_MESSAGE,
        retryAfterSeconds: normalized,
        nextCheckAt: now + normalized * 1000,
        createdAt,
      };
      writeStoredPending(storageKey, nextState);
      pendingRef.current = nextState;
      setPending(nextState);
      setSecondsRemaining(normalized);
    },
    [storageKey, clearWaiting],
  );

  const runRetry = useCallback(async (payload: TPayload) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setChecking(true);
    try {
      await onRetryRef.current(payload);
    } catch {
      startWaiting(payload);
    } finally {
      inFlightRef.current = false;
      setChecking(false);
    }
  }, [startWaiting]);

  const checkNow = useCallback(() => {
    if (!pending || !enabled) return;
    void runRetry(pending.payload);
  }, [pending, enabled, runRetry]);

  useEffect(() => {
    if (!hydrated || !enabled || !pending) return;

    const tick = () => {
      const remainingMs = pending.nextCheckAt - Date.now();
      if (remainingMs <= 0) {
        setSecondsRemaining(0);
        if (!inFlightRef.current) {
          void runRetry(pending.payload);
        }
      } else {
        setSecondsRemaining(Math.ceil(remainingMs / 1000));
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 1000);
    return () => window.clearInterval(intervalId);
  }, [hydrated, enabled, pending, runRetry]);

  return {
    pending,
    checking,
    secondsRemaining,
    hydrated,
    startWaiting,
    clearWaiting,
    checkNow,
  };
}

interface CommunitySetupNoticeProps {
  message?: string;
  detail?: string;
  secondsRemaining?: number;
  checking: boolean;
  onCheckNow: () => void;
  onCancel: () => void;
}

export function CommunitySetupNotice({
  message = COMMUNITY_SETUP_PENDING_MESSAGE,
  detail,
  secondsRemaining,
  checking,
  onCheckNow,
  onCancel,
}: CommunitySetupNoticeProps) {
  return (
    <div
      data-testid="community-setup-notice"
      className="rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-amber-950"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
          {checking ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Clock className="h-4 w-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          {/* Only the message is announced; the countdown would be read out every second. */}
          <p role="status" className="text-sm font-semibold text-amber-950">{message}</p>
          {detail && <p className="mt-0.5 text-xs text-amber-900/90">{detail}</p>}
          <p className="mt-1 text-xs text-amber-800">
            {checking
              ? "Checking if the room is ready..."
              : secondsRemaining === undefined
                ? "We’ll check automatically. It’s safe to reload."
                : `Checking again automatically in ${secondsRemaining}s. Safe to reload — we'll continue automatically once it's ready.`}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={checking}
              onClick={onCheckNow}
              className="inline-flex items-center gap-1.5 rounded-full bg-amber-950 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-900 disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${checking ? "animate-spin" : ""}`} />
              {checking ? "Checking..." : "Check now"}
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white/80 px-3 py-1.5 text-xs font-medium text-amber-900 transition hover:border-amber-500"
            >
              <X className="h-3 w-3" />
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
