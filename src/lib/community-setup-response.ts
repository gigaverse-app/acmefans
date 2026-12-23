import { NextResponse } from "next/server";

import {
  buildCommunitySetupPendingPayload,
  normalizeRetryAfterSeconds,
} from "@/lib/community-setup";

export function communitySetupPendingResponse(
  retryAfterSeconds?: number | null,
  celebrityName?: string,
): NextResponse {
  const retryAfter = normalizeRetryAfterSeconds(retryAfterSeconds);
  return NextResponse.json(buildCommunitySetupPendingPayload(retryAfter, celebrityName), {
    status: 202,
    headers: {
      "Cache-Control": "no-store",
      "Retry-After": String(retryAfter),
    },
  });
}
