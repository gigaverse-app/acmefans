import { afterAll, beforeEach, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { auth, user } from "./auth-fixture";

Object.assign(process.env, {
  TURSO_DATABASE_URL: "file::memory:?cache=shared",
  TAPIN_API_KEY: "test", TAPIN_API_URL: "https://test.invalid",
  ACME_STUDIO_EMAILS: user.email,
});
const { db, ensureDbReady } = await import("@/db");
const { celebrities } = await import("@/db/schema");
const { GET, POST } = await import("@/app/api/studio/controller/route");
await ensureDbReady();
const [talent] = await db.select().from(celebrities).limit(1);

const viewer = "7a2c3f0e-3c1f-4a53-9b57-1f5f2d1c9a10";
const endpoint = `https://test.invalid/v1/communities/${talent.tapinCommunityHandle}/controller`;
const calls: { method: string; url: string; body: unknown }[] = [];
let failWith: Response | null = null;
const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? "null"));
  calls.push({ method: init?.method ?? "GET", url: String(input), body });
  if (failWith) return failWith;
  if (!body) {
    return Response.json({
      roomId: "room-1", communityHandle: talent.tapinCommunityHandle, title: "Friday show",
      capabilities: ["end_room"], participants: [{ userId: viewer, displayName: "Fan", onStage: false }],
    });
  }
  const result = body.operation === "get_chat"
    ? { messages: [{ messageId: "m1", text: "Hello", author: { name: "Fan" } }] }
    : { widgets: [{ widgetId: "w1", type: "a_future_card", isActive: true }] };
  return Response.json({ roomId: "room-1", operation: body.operation, result });
}, { preconnect: originalFetch.preconnect });
afterAll(() => { globalThis.fetch = originalFetch; });
beforeEach(() => {
  process.env.ACME_LIVE_CONTROLLER = "true";
  calls.length = 0;
  failWith = null;
});

const read = (query = "") =>
  GET(new NextRequest(`https://acme.invalid/api/studio/controller?celebrityId=${talent.id}${query}`));
const send = (command: unknown, roomId = "room-1") =>
  POST(new NextRequest("https://acme.invalid/api/studio/controller", {
    method: "POST", body: JSON.stringify({ celebrityId: talent.id, roomId, command }),
  }));

test("reads people, chat and cards from one exact show, including unfamiliar card types", async () => {
  const response = await read("&roomId=room-1");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    roomId: "room-1", participants: [{ userId: viewer }],
    messages: [{ text: "Hello" }], widgets: [{ type: "a_future_card" }],
  });
  expect(calls[0]).toEqual({ method: "GET", url: `${endpoint}?roomId=room-1`, body: null });
  expect(calls.slice(1).map((call) => call.body)).toEqual([
    { roomId: "room-1", operation: "get_chat", arguments: { limit: 30 } },
    { roomId: "room-1", operation: "list_widgets", arguments: { limit: 30 } },
  ]);
});

test("sends a command once and never retries a failure", async () => {
  const command = { operation: "invite_to_stage", arguments: { userId: viewer } };
  expect((await send(command)).status).toBe(200);
  expect(calls).toEqual([{ method: "POST", url: endpoint, body: { roomId: "room-1", ...command } }]);

  calls.length = 0;
  failWith = Response.json({ detail: "Stale room" }, { status: 409 });
  const stale = await send(command);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toEqual({ error: "Stale room" });
  expect(calls).toHaveLength(1);
});

test("refuses unlisted commands and extra fields before calling TapIn", async () => {
  for (const command of [
    { operation: "change_role", arguments: { userId: viewer } },
    { operation: "invite_to_stage", arguments: { userId: "42" } },
    { operation: "publish_widget", arguments: { type: "poll", question: "Q", options: ["One"] } },
    { operation: "end_room", arguments: { force: true } },
  ]) expect((await send(command)).status).toBe(400);
  expect(calls).toHaveLength(0);
});

test("stays closed without the flag, a session or studio access", async () => {
  const command = { operation: "end_room", arguments: {} };
  delete process.env.ACME_LIVE_CONTROLLER;
  expect([(await read()).status, (await send(command)).status]).toEqual([404, 404]);

  process.env.ACME_LIVE_CONTROLLER = "true";
  auth.mockResolvedValueOnce(null);
  expect((await read()).status).toBe(401);
  auth.mockResolvedValueOnce({ user: { ...user, email: "other@example.invalid" } });
  expect((await send(command)).status).toBe(403);
  expect(calls).toHaveLength(0);
});
