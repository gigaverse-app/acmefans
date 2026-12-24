import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db, ensureDbReady } from "@/db";
import { celebrities } from "@/db/schema";
import { canUseStudio } from "@/lib/studio-access";
import { auth } from "@/lib/auth";
import { publicUsername } from "@/lib/usernames";
import { tapInUserFromSession } from "@/lib/auth-verified-email";
import { normalizeRetryAfterSeconds } from "@/lib/community-setup";
import { communitySetupPendingResponse } from "@/lib/community-setup-response";
import { createSignInLink, ensureCommunity, talentExternalId, TapInError } from "@/lib/tapin";

// Creating a community can take about 10 seconds before the calls that follow it.
export const maxDuration = 60;

function wantsJson(request: NextRequest): boolean {
  if (request.nextUrl.searchParams.get("format") === "json") return true;
  const accept = request.headers.get("accept") || "";
  return accept.includes("application/json") && !accept.includes("text/html");
}

export async function GET(request: NextRequest) {
  await ensureDbReady();
  const jsonMode = wantsJson(request);
  const session = await auth();
  if (!session?.user?.id) {
    if (jsonMode) {
      return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
    }
    const signInUrl = new URL("/signin", request.url);
    signInUrl.searchParams.set("callbackUrl", "/studio");
    return NextResponse.redirect(signInUrl, 303);
  }

  if (!canUseStudio(session.user)) return NextResponse.json({ error: "Studio access required." }, { status: 403 });

  const celebrityId = request.nextUrl.searchParams.get("celebrityId") || "";
  const [celebrity] = await db
    .select()
    .from(celebrities)
    .where(eq(celebrities.id, celebrityId))
    .limit(1);

  if (!celebrity) {
    if (jsonMode) {
      return NextResponse.json({ error: "Celebrity not found." }, { status: 404 });
    }
    return NextResponse.redirect(new URL("/studio", request.url), 303);
  }

  try {
    const community = await ensureCommunity({
      handle: celebrity.tapinCommunityHandle,
      name: celebrity.name,
      description: celebrity.tagline,
    });

    if (community.setupStatus === "pending") {
      if (jsonMode) {
        return communitySetupPendingResponse(community.retryAfterSeconds, celebrity.name);
      }
      const retryAfter = normalizeRetryAfterSeconds(community.retryAfterSeconds);
      const pendingUrl = new URL("/studio", request.url);
      pendingUrl.searchParams.set("settingUpCelebrity", celebrity.id);
      pendingUrl.searchParams.set("retryAfter", String(retryAfter));
      return NextResponse.redirect(pendingUrl, 303);
    }

    const persona = request.nextUrl.searchParams.get("persona");
    const hostUser =
      persona === "celebrity"
        ? {
            id: talentExternalId(celebrity.id),
            name: celebrity.name,
            username: publicUsername(celebrity.name),
            emailVerified: false,
          }
        : tapInUserFromSession(session.user);

    const link = await createSignInLink({
      communityHandle: celebrity.tapinCommunityHandle,
      user: hostUser,
      role: "host",
    });

    if (jsonMode) {
      return NextResponse.json(
        { url: link.url, expiresAt: link.expiresAt },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }

    const response = NextResponse.redirect(link.url, 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const message = error instanceof TapInError ? error.message : "Could not open green room.";
    if (jsonMode) {
      const status =
        error instanceof TapInError && error.status >= 400 && error.status < 600 ? error.status : 502;
      return NextResponse.json({ error: message }, { status });
    }
    const fallback = new URL("/studio", request.url);
    fallback.searchParams.set("error", message);
    return NextResponse.redirect(fallback, 303);
  }
}
