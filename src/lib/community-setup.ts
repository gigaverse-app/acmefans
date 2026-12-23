export const COMMUNITY_SETUP_PENDING_CODE = "community_setup_pending" as const;

export const COMMUNITY_SETUP_PENDING_MESSAGE = "This celebrity's room is being set up";

export const COMMUNITY_SETUP_TIMED_OUT_MESSAGE =
  "This room is taking longer than expected to set up. Please try again in a few minutes.";

export const DEFAULT_COMMUNITY_SETUP_RETRY_SECONDS = 30;

export interface CommunitySetupPendingResponse {
  status: typeof COMMUNITY_SETUP_PENDING_CODE;
  message: string;
  retryAfterSeconds: number;
  celebrityName?: string;
}

export function normalizeRetryAfterSeconds(seconds?: number | null): number {
  if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 1) {
    return Math.ceil(seconds);
  }
  return DEFAULT_COMMUNITY_SETUP_RETRY_SECONDS;
}

export function buildCommunitySetupPendingPayload(
  retryAfterSeconds?: number | null,
  celebrityName?: string,
): CommunitySetupPendingResponse {
  return {
    status: COMMUNITY_SETUP_PENDING_CODE,
    message: COMMUNITY_SETUP_PENDING_MESSAGE,
    retryAfterSeconds: normalizeRetryAfterSeconds(retryAfterSeconds),
    ...(celebrityName ? { celebrityName } : {}),
  };
}

export function isCommunitySetupPendingResponse(
  value: unknown,
): value is CommunitySetupPendingResponse {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.status === COMMUNITY_SETUP_PENDING_CODE &&
    typeof candidate.message === "string" &&
    typeof candidate.retryAfterSeconds === "number"
  );
}
