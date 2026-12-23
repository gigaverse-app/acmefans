import { eq, or, sql } from "drizzle-orm";
import { db, ensureDbReady } from "@/db";
import { fanUsernames } from "@/db/schema";
import { SEED_CELEBRITIES } from "@/db/seed-data";

export function publicUsername(displayName: string) {
  if (displayName.includes("@")) return "fan";
  return displayName.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "_")
    .replace(/^_/, "").slice(0, 20).replace(/_$/, "") || "fan";
}

const stageNames = SEED_CELEBRITIES.map(({ name }) => publicUsername(name));

export async function assignUsername(userId: string, name: string, fromGoogle = false) {
  // A demo fan supplies a public display name. Keep Google surnames out of handles.
  const base = publicUsername(fromGoogle ? name.trim().split(/\s+/)[0] : name);
  await ensureDbReady();
  for (;;) {
    const matches = await db.select().from(fanUsernames).where(or(
      eq(fanUsernames.userId, userId),
      sql`${fanUsernames.username} GLOB ${base + "*"}`,
    ));
    const current = matches.find(row => row.userId === userId);
    if (current) return current.username;
    const taken = new Set([...stageNames, ...matches.map(row => row.username)]);
    let username = base;
    for (let n = 2; taken.has(username); n++) username = base + n;
    // Concurrent sign-ins can win either unique key. Re-read both on conflict.
    const [created] = await db.insert(fanUsernames).values({ userId, username })
      .onConflictDoNothing().returning();
    if (created) return created.username;
  }
}
