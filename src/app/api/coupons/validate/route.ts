import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db, ensureDbReady } from "@/db";
import { coupons } from "@/db/schema";

export async function GET(request: NextRequest) {
  await ensureDbReady();
  const raw = request.nextUrl.searchParams.get("code")?.trim().toUpperCase() || "";
  if (!raw) {
    return NextResponse.json({ valid: false, error: "Enter a promo code." }, { status: 400 });
  }

  const [coupon] = await db.select().from(coupons).where(eq(coupons.code, raw)).limit(1);
  if (!coupon || !coupon.active) {
    return NextResponse.json({ valid: false, error: `Promo code "${raw}" is not valid.` }, { status: 404 });
  }

  return NextResponse.json({
    valid: true,
    code: coupon.code,
    percentOff: coupon.percentOff,
    description: coupon.description,
  });
}
