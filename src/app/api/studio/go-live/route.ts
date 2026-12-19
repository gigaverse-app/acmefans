import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db, ensureDbReady } from "@/db";
import { celebrities } from "@/db/schema";
import { auth } from "@/lib/auth";
import { createSignInLink, ensureCommunity, isTapInConfigured, TapInError } from "@/lib/tapin";

export async function GET(request: NextRequest) {
  await ensureDbReady();
  const session = await auth();
  if (!session?.user?.id) {
    const signInUrl = new URL("/signin", request.url);
    signInUrl.searchParams.set("callbackUrl", "/studio");
    return NextResponse.redirect(signInUrl, 303);
  }

  const celebrityId = request.nextUrl.searchParams.get("celebrityId") || "";
  const [celebrity] = await db
    .select()
    .from(celebrities)
    .where(eq(celebrities.id, celebrityId))
    .limit(1);

  if (!celebrity) {
    return NextResponse.redirect(new URL("/studio", request.url), 303);
  }

  if (!isTapInConfigured()) {
    return NextResponse.redirect(new URL(`/sandbox/room/host-${celebrity.slug}`, request.url), 303);
  }

  try {
    await ensureCommunity({
      handle: celebrity.tapinCommunityHandle,
      name: celebrity.name,
      description: celebrity.tagline,
    });
    const link = await createSignInLink({
      communityHandle: celebrity.tapinCommunityHandle,
      user: {
        id: session.user.id,
        name: celebrity.name,
      },
      role: "host",
    });
    const response = NextResponse.redirect(link.url, 303);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const message = error instanceof TapInError ? error.message : "Could not open green room.";
    const fallback = new URL("/studio", request.url);
    fallback.searchParams.set("error", message);
    return NextResponse.redirect(fallback, 303);
  }
}
