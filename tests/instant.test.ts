import { afterAll, expect, mock, test } from "bun:test";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { Webhook } from "svix";
import { user } from "./auth-fixture";

const secret = "whsec_" + Buffer.from("test-only-secret").toString("base64");
Object.assign(process.env, {
  TURSO_DATABASE_URL: "file::memory:?cache=shared",
  CRON_SECRET: "recovery-test",
  TAPIN_API_KEY: "test", TAPIN_API_URL: "https://test.invalid",
  TAPIN_WEBHOOK_SECRET: secret, ACME_BROADCAST_SNAPSHOT_ID: "snap_test",
  ACME_BROADCAST_MEDIA_URL: "",
  ACME_APP_URL: "https://acme.invalid",
});
const { db, ensureDbReady, libsqlClient } = await import("@/db");
const { ticketSessions, bookings, users, sessionSlots, celebrities } = await import("@/db/schema");
const { POST: book } = await import("@/app/api/bookings/route");
const { POST: publish } = await import("@/app/api/studio/slots/route");
const { GET: studio } = await import("@/app/api/studio/go-live/route");
await ensureDbReady();
await db.insert(users).values({ ...user, emailVerified: new Date() });
const [talent] = await db.select().from(celebrities).where(eq(celebrities.isLiveNow, true));
const handle = talent.tapinCommunityHandle;
const communityId = "0197f3c2-5b1e-7c44-9a55-3f0d1c2b4a69";
const event = "event-1";
const ticket = "zero";
const originalFetch = globalThis.fetch;
const links: unknown[] = [];
const broadcasts: unknown[] = [];
const requests: string[] = [];
let activeEvent = event;
let hasFree = true;
const windows = new Map<string, { availabilityId: string; input: { priceCents: number }; slots: { priceCents: number }[] }>();
const prepared: string[] = [];
globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  requests.push(url);
  const body = JSON.parse(String(init?.body ?? "null"));
  if (url.endsWith("/communities")) return Response.json({ id: communityId, handle });
  if (url.includes("/communities?")) {
    return Response.json({ items: new URL(url).searchParams.get("handle") === handle ? [{ id: communityId, handle }] : [] });
  }
  if (!url.includes(`/v1/communities/${communityId}/`)) return new Response(null, { status: 422 });
  if (url.includes("/bookable-events?")) return Response.json({ events: [] });
  if (url.endsWith("/bookable-events")) {
    const rule = body.availability;
    if (!body.openStageMode || body.capacity !== 1 || rule.cadence !== "once") throw Error("Invalid window");
    const start = Date.parse(rule.startDate + "T" + rule.startTime + ":00Z") +
      (rule.timezone === "Etc/GMT+6" ? 6 * 3600_000 : 0);
    const id = String(windows.size + 1);
    const input = body;
    const window = { availabilityId: id, input, withdrawnAt: null, slots: [{
      slotId: "opaque:" + id, availabilityId: id, priceCents: hasFree ? body.priceCents : 15000,
      start: new Date(start).toISOString(), end: new Date(start + rule.durationMinutes * 60_000).toISOString(),
      status: "available", capacity: 1, bookedCount: 0,
    }] };
    if (hasFree) windows.set(id, window);
    return Response.json(window);
  }
  if (url.includes("/bookable-events/")) return Response.json(windows.get(url.split("/").at(-1)!));
  if (url.endsWith("/book")) {
    if (body !== null) throw Error("Slot preparation has no buyer authority");
    const id = url.split("opaque%3A").at(-1)!.split("/")[0];
    const window = windows.get(id)!;
    prepared.push(id);
    return Response.json({ scheduledEventId: event, ticketDefinitionId: window.input.priceCents === 0 ? ticket : "paid" });
  }
  if (url.endsWith("/sign-in-links")) {
    if (body.scheduledEventId === "stale") return new Response(null, { status: 404 });
    links.push(body);
    return Response.json({ url: "https://checkout.invalid", expiresAt: new Date().toISOString() });
  }
  if (url.endsWith("/scheduled-events/" + event)) return Response.json({ scheduledEventId: activeEvent, status: "STARTED" });
  if (url.endsWith("/broadcast/start")) {
    broadcasts.push(body);
    return Response.json({
      scheduledEventId: event, eventId: "room", livekitUrl: "wss://example.invalid",
      token: "short", expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
  }
  if (url.endsWith("/broadcast/end")) return new Response(null, { status: 204 });
  throw Error("Unexpected API " + url);
}, originalFetch);

afterAll(() => {
  globalThis.fetch = originalFetch;
  libsqlClient.close();
});

const request = (slotId: string, key = "one") => new NextRequest("https://acme.invalid/api/bookings", {
  method: "POST", body: JSON.stringify({ slotId, couponCode: "ACMEFREE", idempotencyKey: key }),
});

test("AcmeFans assigns readable, stable usernames and reserves stage names", async () => {
  const { assignUsername, publicUsername } = await import("@/lib/usernames");
  expect(publicUsername("  Álex   Rivera  ")).toBe("alex_rivera");
  expect(publicUsername("Chef Kenji Sato")).toBe("chef_kenji_sato");
  expect(publicUsername("someone@example.com")).toBe("fan");
  expect(publicUsername("🎉")).toBe("fan");
  expect(publicUsername("A".repeat(80))).toHaveLength(20);
  await db.insert(users).values(["one", "two", "three", "four"].map(id => ({ id })));
  const names = await Promise.all(["one", "two"].map(id => assignUsername(id, "Alex Rivera")));
  expect([...names].sort()).toEqual(["alex", "alex2"]);
  expect(await assignUsername("one", "Changed Name")).toBe(names[0]);
  expect(await assignUsername("three", "chef_kenji_sato")).toBe("chef_kenji_sato2");
  expect(await assignUsername("four", "Google Surname")).toBe("google");
});

test("fans cannot mint a studio host SSO link", async () => {
  const res = await studio(new NextRequest("https://acme.invalid/api/studio/go-live?persona=celebrity&celebrityId=" + talent.id));
  expect(res.status).toBe(403);
});

const workers: Array<{ env: Record<string, string>; detached: boolean; args: string[] }> = [];
const stopped: string[] = [];
const onResponse: Array<() => Promise<void>> = [];
mock.module("next/server", () => ({ NextRequest, after: (task: () => Promise<void>) => onResponse.push(task) }));
let interruptLaunch = false;
let failStop = false;
mock.module("@vercel/sandbox", () => ({ APIError: class extends Error {}, Sandbox: {
  create: async () => ({
    name: "sandbox-" + workers.length,
    runCommand: async (options: typeof workers[number]) => {
      workers.push(options);
      if (interruptLaunch) throw Error("lost response");
    },
  }),
  get: async ({ name }: { name: string }) => ({ status: "running", stop: async () => { if (failStop) throw Error("busy"); stopped.push(name); } }),
} }));
const { availableSlots, isInstant } = await import("@/lib/offers");
const { POST: webhook } = await import("@/app/api/webhooks/tapin/route");
const { POST: callback } = await import("@/app/api/broadcast/[bookingId]/callback/route");
const { GET: enter } = await import("@/app/api/bookings/[bookingId]/join/route");
const { POST: poll } = await import("@/app/api/bookings/[bookingId]/status/route");

const fulfillment = {
  scheduledEventId: event, purchaserExternalId: "acmefans_fan_buyer",
  ticketDefinitionId: ticket, purchaseId: "purchase-1",
};
function deliver({ communityHandle = handle, ...fields }: Record<string, unknown> = {}, tamper = false, time = new Date()) {
  const body = JSON.stringify({
    type: "ticket.fulfilled", schemaVersion: 1, community: { id: communityId, handle: communityHandle },
    data: { ...fulfillment, ...fields },
  });
  const id = crypto.randomUUID();
  return webhook(new Request("https://acme.invalid/api/webhooks/tapin", {
    method: "POST", body: body + (tamper ? " " : ""),
    headers: {
      "svix-id": id, "svix-timestamp": String(Math.floor(time.getTime() / 1000)),
      "svix-signature": new Webhook(secret).sign(id, time, body),
    },
  }));
}

test("a legacy unverified session cannot create a booking", async () => {
  user.emailIsVerified = false;
  try {
    expect((await book(request("no-slot"))).status).toBe(401);
  } finally { user.emailIsVerified = true; }
});

test("concurrent refreshes offer one near-term session per live profile and rotate stale inventory", async () => {
  const now = Date.now();
  const live = await db.select().from(celebrities).where(eq(celebrities.isLiveNow, true));
  expect(live.length).toBeGreaterThan(0);
  const [a, b] = await Promise.all([availableSlots(undefined, now), availableSlots(undefined, now)]);
  const refreshed = await availableSlots(undefined, now + 11 * 60_000);
  const restored = await availableSlots(undefined, now);
  for (const celeb of live) {
    const slots = a.filter(s => s.celebrityId === celeb.id && Date.parse(s.startsAt) <= now + 900_000);
    expect(slots).toHaveLength(1);
    expect(Date.parse(slots[0].startsAt)).toBeGreaterThan(now);
    expect(b.some(s => s.id === slots[0].id)).toBe(true);
    expect(refreshed.some(s => s.id === slots[0].id)).toBe(false);
    const next = restored.filter(s => s.celebrityId === celeb.id && isInstant(s.id));
    expect(next).toHaveLength(1);
    expect(Date.parse(next[0].startsAt)).toBeLessThanOrEqual(now + 900_000);
    expect(Date.parse(next[0].endsAt) - Date.parse(next[0].startsAt)).toBe(300_000);
  }
});

test("refresh retires unclaimed longer instant offers without changing scheduled inventory", async () => {
  const now = Date.now();
  const slots = await availableSlots(talent.id, now);
  const old = slots.find(s => isInstant(s.id))!;
  const scheduled = slots.filter(s => !isInstant(s.id));
  expect(scheduled.length).toBeGreaterThan(0);
  await db.update(sessionSlots).set({
    endsAt: new Date(Date.parse(old.startsAt) + 20 * 60_000).toISOString(),
    tapinScheduledEventId: "legacy", tapinFreeTicketId: "legacy-option",
  }).where(eq(sessionSlots.id, old.id));
  expect((await book(request(old.id))).status).toBe(409);
  const updated = await availableSlots(talent.id, now);
  expect(updated.filter(s => !isInstant(s.id))).toEqual(scheduled);
  const [instant] = updated.filter(s => isInstant(s.id));
  expect(Date.parse(instant.endsAt) - Date.parse(instant.startsAt)).toBe(300_000);
  expect(instant.tapinScheduledEventId).toBeNull();
});

test("ACMEFREE refuses mismatched paid Bookable inventory", async () => {
  const [slot] = await availableSlots(talent.id);
  hasFree = false;
  try {
    expect((await book(request(slot.id))).status).toBe(409);
    expect(prepared).toHaveLength(0);
    expect(links).toHaveLength(0);
  } finally { hasFree = true; }
});

test("only signed, matched fulfillment can launch a host and admit the buyer to that event", async () => {
  const [slot] = await availableSlots(talent.id);
  expect(isInstant(slot.id)).toBe(true);
  const response = await book(request(slot.id));
  expect(response.status).toBe(201);
  const { bookingId } = await response.json();
  const context = { params: Promise.resolve({ bookingId }) };
  const join = () => enter(new NextRequest("https://acme.invalid/join"), context);
  const report = (status: string, token: string, roomId = "room") => callback(new Request("https://acme.invalid", {
    method: "POST", headers: { authorization: "Bearer " + token },
    body: JSON.stringify({ status, scheduledEventId: event, roomId }),
  }), context);
  expect(links[0]).toMatchObject({ role: "viewer", scheduledEventId: event, ticketDefinitionId: ticket });
  expect(links[0]).toHaveProperty("user.id", fulfillment.purchaserExternalId);
  expect(links[0]).toHaveProperty("user.email", user.email);
  expect((await book(request(slot.id))).status).toBe(200);
  expect((await book(request(slot.id, "competitor"))).status).toBe(409);
  const busy = async () => (await availableSlots(talent.id)).some(s => isInstant(s.id));
  expect(await busy()).toBe(false);
  expect(prepared).toHaveLength(1);
  const held = (await db.select().from(sessionSlots).where(eq(sessionSlots.celebrityId, talent.id)))
    .find(s => isInstant(s.id) && s.status === "open");
  expect(held).toBeDefined();
  expect((await book(request(held!.id))).status).toBe(409);
  expect(prepared).toHaveLength(1);
  expect(Date.parse(held!.startsAt)).toBeGreaterThanOrEqual(Date.parse(slot.endsAt));
  const resume = () => enter(new NextRequest("https://acme.invalid/join?mode=checkout"), context);
  expect((await resume()).headers.get("location")).toContain("checkout.invalid");
  const originalId = user.id;
  user.id = "different-buyer";
  try {
    expect((await resume()).headers.get("location")).toContain("/bookings");
  } finally { user.id = originalId; }
  expect((await db.select().from(sessionSlots).where(eq(sessionSlots.id, slot.id)))[0]).toMatchObject({
    startsAt: slot.startsAt, tapinScheduledEventId: event, status: "booked",
  });

  expect((await deliver({}, true)).status).toBe(401);
  expect((await deliver({}, false, new Date(0))).status).toBe(401);
  for (const fields of [{ purchaserExternalId: user.id }, { purchaserExternalId: "acmefans_fan_other" },
    { ticketDefinitionId: null },
    { communityHandle: "other" }, { scheduledEventId: "other" }, { ticketDefinitionId: "paid" }]) {
    expect((await deliver(fields)).status).toBe(204);
  }
  expect((await db.select().from(bookings))[0].status).toBe("pending_checkout");
  expect((await join()).headers.get("location")).toContain("/bookings");
  expect(workers).toHaveLength(0);

  interruptLaunch = true;
  const received = Date.now();
  expect((await deliver()).status).toBe(503);
  const [{ deadline }] = await db.select().from(ticketSessions);
  expect(deadline).toBeGreaterThanOrEqual(received + 300_000);
  expect(deadline).toBeLessThanOrEqual(Date.now() + 300_000);
  expect((await db.select().from(bookings))[0].status).toBe("confirmed");
  expect(workers).toHaveLength(1);
  expect(workers[0].env.MEDIA_URL).toBe("snapshot://host.mp4");
  expect(await busy()).toBe(false);
  interruptLaunch = false;
  await db.update(ticketSessions).set({ leaseUntil: 0 });
  await Promise.all([deliver(), deliver(), poll(new Request("https://acme.invalid"), context)]);
  expect((await db.select().from(ticketSessions))[0].deadline).toBe(deadline);
  expect(stopped).toEqual(["sandbox-0"]);
  expect(workers).toHaveLength(2);
  const { env, args, detached } = workers[1];
  expect(detached).toBe(true);
  expect(args).toEqual(["/vercel/sandbox/broadcast.py"]);
  expect(env.LIVEKIT_TOKEN).toBe("short");
  expect(env.MEDIA_URL).toBe("snapshot://host.mp4");
  expect(Number(env.DURATION_SECONDS)).toBeLessThanOrEqual(300);
  expect(env.DEADLINE_MS).toBe(String(deadline));
  expect(env.TAPIN_API_KEY).toBeUndefined();
  expect((await report("ready", workers[0].env.CALLBACK_TOKEN)).status).toBe(403);
  expect((await report("ready", env.CALLBACK_TOKEN, "wrong")).status).toBe(403);
  expect((await join()).headers.get("location")).toContain("/bookings");
  expect((await report("ready", env.CALLBACK_TOKEN)).status).toBe(204);
  expect(await busy()).toBe(false);
  activeEvent = "unrelated";
  expect((await join()).headers.get("location")).toContain("/bookings");
  activeEvent = event;
  expect((await join()).headers.get("location")).toContain("checkout.invalid");
  expect(links.at(-1)).toMatchObject({ role: "viewer" });
  expect(broadcasts[0]).toEqual({ openStageMode: true, host: { id: `acmefans_talent_${talent.id}`, firstName: talent.name } });
  for (const link of links) {
    expect(link).toHaveProperty("user.id", fulfillment.purchaserExternalId);
    expect(link).toHaveProperty("user.username", user.username);
    expect(link).toHaveProperty("user.email", user.email);
  }
  expect((await report("ended", env.CALLBACK_TOKEN)).status).toBe(204);
  expect((await report("ended", env.CALLBACK_TOKEN)).status).toBe(204);
  expect(onResponse).toHaveLength(1);
  await onResponse[0]();
  expect(stopped).toEqual(["sandbox-0", "sandbox-1"]);
  expect((await report("ready", env.CALLBACK_TOKEN)).status).toBe(403);
  await deliver();
  expect(workers).toHaveLength(2);
  expect(await busy()).toBe(true);
  expect(requests.filter(url => url.endsWith("/broadcast/end"))).toHaveLength(1);
  expect((await join()).headers.get("location")).toContain("/bookings");
});

const { GET: recover } = await import("@/app/api/broadcast/recover/route");

function sweep(authorization?: string) {
  return recover(new Request("https://acme.invalid", {
    headers: authorization === undefined ? {} : { authorization },
  }));
}

test("recovery refuses a missing cron secret even with a matching-looking header", async () => {
  const previous = process.env.CRON_SECRET;
  try {
    delete process.env.CRON_SECRET;
    expect((await sweep("Bearer undefined")).status).toBe(401);
    process.env.CRON_SECRET = "";
    expect((await sweep("Bearer ")).status).toBe(401);
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  }
});

test("recovery requires the exact bearer token before sweeping bookings", async () => {
  for (const header of [undefined, "Basic recovery-test", "Bearer wrong", "Bearer recovery-tesz", "Bearer recovery-test-extra"]) {
    expect((await sweep(header)).status).toBe(401);
  }
});

test("expired checkout cannot launch on late delivery and private recovery closes abandoned rooms", async () => {
  await db.delete(bookings);
  const [slot] = await availableSlots(talent.id);
  const res = await book(request(slot.id));
  expect(res.status).toBe(201);
  const { bookingId } = await res.json();
  const before = workers.length;
  await db.update(ticketSessions).set({ deadline: Date.now() - 1 }).where(eq(ticketSessions.bookingId, bookingId));
  expect((await availableSlots(talent.id)).some(s => isInstant(s.id))).toBe(true);
  await deliver();
  expect(workers).toHaveLength(before);
  expect((await db.select().from(bookings))[0].status).toBe("pending_checkout");

  await db.delete(bookings);
  const [next] = await availableSlots(talent.id);
  expect((await book(request(next.id))).status).toBe(201);
  await deliver();
  expect(workers).toHaveLength(before + 1);
  await db.update(ticketSessions).set({ deadline: Date.now() - 1 });
  failStop = true;
  expect((await sweep("Bearer recovery-test")).status).toBe(503);
  expect((await db.select().from(ticketSessions))[0].phase).toBe("ending");
  expect((await availableSlots(talent.id)).some(s => isInstant(s.id))).toBe(false);
  failStop = false;
  expect((await sweep("Bearer recovery-test")).status).toBe(200);
  expect((await db.select().from(ticketSessions))[0].phase).toBe("ended");
  expect(stopped).toContain("sandbox-" + before);
});

test("a stale pre-provisioned event is repaired before checkout, without replacing a booking", async () => {
  await db.delete(bookings);
  const [slot] = await availableSlots(talent.id);
  await db.update(sessionSlots).set({
    tapinScheduledEventId: "stale", tapinFreeTicketId: "old",
  }).where(eq(sessionSlots.id, slot.id));
  expect((await book(request(slot.id))).status).toBe(201);
  expect(links.at(-1)).toMatchObject({ scheduledEventId: event, ticketDefinitionId: ticket });
  expect((await db.select().from(bookings))[0].tapinScheduledEventId).toBe(event);
});

test("an existing TapIn account can start its exact event without asserting a fan identity", async () => {
  await db.delete(bookings);
  const [slot] = await availableSlots(talent.id);
  expect(isInstant(slot.id)).toBe(true);
  const before = workers.length;
  expect((await book(request(slot.id))).status).toBe(201);
  const native = { purchaserExternalId: null };
  for (const mismatch of [{ communityHandle: "other" }, { scheduledEventId: "other" },
    { ticketDefinitionId: "other" }, { ticketDefinitionId: null }, { purchaserExternalId: "other" }]) {
    expect((await deliver({ ...native, ...mismatch })).status).toBe(204);
  }
  expect((await deliver(native, true)).status).toBe(401);
  expect((await deliver({ purchaserExternalId: undefined })).status).toBe(400);
  expect(workers).toHaveLength(before);
  expect((await deliver(native)).status).toBe(204);
  expect((await deliver(native)).status).toBe(204);
  expect(workers).toHaveLength(before + 1);
  expect((await db.select().from(bookings))[0].status).toBe("ticket_issued");
  expect((await db.select().from(ticketSessions))[0].purchaseId).toBe(fulfillment.purchaseId);
});

test("a scheduled ticket keeps its own end time and never launches an instant host", async () => {
  await db.delete(bookings);
  const slot = (await availableSlots(talent.id)).find(s => !isInstant(s.id))!;
  const before = workers.length;
  expect((await book(request(slot.id))).status).toBe(201);
  expect(links.at(-1)).toHaveProperty("user.email", user.email);
  expect((await deliver()).status).toBe(204);
  expect((await db.select().from(ticketSessions))[0]).toMatchObject({
    phase: "scheduled", deadline: Date.parse(slot.endsAt),
  });
  expect(workers).toHaveLength(before);
});

test("Studio publishes free windows once and defers a paid price until promo selection", async () => {
  const send = (priceDollars: number, hours: number, key = "studio-" + hours) => publish(new NextRequest("https://acme.invalid/api/studio/slots", {
    method: "POST", body: JSON.stringify({
      celebrityId: talent.id, title: "Fan hangout", startsAt: new Date(Date.now() + hours * 3600_000).toISOString(),
      priceDollars, durationMinutes: 25, idempotencyKey: key,
    }),
  }));
  expect((await send(0, 8)).status).toBe(403);
  process.env.ACME_STUDIO_EMAILS = user.email;
  try {
    for (const [price, hours] of [[0, 8], [50, 9], [50, 10]]) {
      await db.delete(bookings);
      const before = windows.size;
      const res = await send(price, hours);
      expect(res.status).toBe(201);
      const { id } = await res.json();
      expect((await send(price, hours)).status).toBe(200);
      expect((await send(price, hours, "overlap-" + hours)).status).toBe(409);
      expect(windows.size).toBe(before + (price === 0 ? 1 : 0));
      const checkout = hours === 10 ? new NextRequest("https://acme.invalid/api/bookings", {
        method: "POST", body: JSON.stringify({ slotId: id }),
      }) : request(id);
      expect((await book(checkout)).status).toBe(201);
      expect(windows.size).toBe(before + 1);
      expect(windows.get(prepared.at(-1)!)!.input.priceCents).toBe(hours === 10 ? 5000 : 0);
      expect(links.at(-1)).toMatchObject({ ticketDefinitionId: hours === 10 ? "paid" : ticket, role: "viewer" });
    }
  } finally { delete process.env.ACME_STUDIO_EMAILS; }
});

test("a legacy unbooked Studio listing uses the minute shown to the fan", async () => {
  await db.delete(bookings);
  const start = Math.floor(Date.now() / 60_000) * 60_000 + 12 * 3600_000;
  const id = "legacy-studio";
  await db.insert(sessionSlots).values({
    id, celebrityId: talent.id, priceCents: 5000, title: "Hangout", description: "",
    startsAt: new Date(start + 12_345).toISOString(), endsAt: new Date(start + 15 * 60_000 + 12_345).toISOString(),
  });
  expect((await book(request(id))).status).toBe(201);
  expect((await db.select().from(ticketSessions))[0].deadline).toBe(start + 15 * 60_000);
});
