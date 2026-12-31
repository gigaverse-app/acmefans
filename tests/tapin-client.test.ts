import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, test } from "node:test";

import {
  mapGoogleProfileToUser,
  resolveJwtEmailVerified,
  tapInUserFromSession,
} from "../src/lib/auth-verified-email";
import {
  COMMUNITY_SETUP_PENDING_CODE,
  COMMUNITY_SETUP_PENDING_MESSAGE,
  isCommunitySetupPendingResponse,
} from "../src/lib/community-setup";
import { deterministicId } from "../src/lib/idempotency";
import {
  createSignInLink,
  ensureCommunity,
  ensureBookableWindow,
  bookAvailableSlot,
  requireTapInApiKey,
  TapInError,
} from "../src/lib/tapin";

const COMMUNITY_ID = "0197f3c2-5b1e-7c44-9a55-3f0d1c2b4a69";
const originalKey = process.env.TAPIN_API_KEY;
const originalUrl = process.env.TAPIN_API_URL;
const originalOrigin = process.env.TAPIN_WEB_ORIGIN;

afterEach(() => {
  if (originalKey === undefined) delete process.env.TAPIN_API_KEY;
  else process.env.TAPIN_API_KEY = originalKey;
  if (originalUrl === undefined) delete process.env.TAPIN_API_URL;
  else process.env.TAPIN_API_URL = originalUrl;
  if (originalOrigin === undefined) delete process.env.TAPIN_WEB_ORIGIN;
  else process.env.TAPIN_WEB_ORIGIN = originalOrigin;
});

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null);
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

describe("TapIn Developer API client", () => {
  test("throws TapInError when TAPIN_API_KEY is empty", () => {
    delete process.env.TAPIN_API_KEY;
    assert.throws(() => requireTapInApiKey(), TapInError);
  });

  test("provisions community, a Bookable slot and $0 ticket, and SSO checkout/live links", async () => {
    const requests: Array<{
      method: string;
      path: string;
      body: unknown;
      authorization: string;
      idempotencyKey: string;
    }> = [];

    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const body = req.method === "POST" ? await readJsonBody(req) : null;
      requests.push({
        method: req.method || "GET",
        path: url.pathname,
        body,
        authorization: String(req.headers.authorization || ""),
        idempotencyKey: String(req.headers["idempotency-key"] || ""),
      });

      const send = (status: number, data: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
      };

      if (url.pathname === "/v1/communities" && req.method === "GET") {
        assert.equal(url.search, "?handle=acmefans_client_test");
        return send(200, { items: [{ id: COMMUNITY_ID, handle: "acmefans_client_test" }], nextCursor: null });
      }
      if (url.pathname === "/v1/communities") {
        return send(201, { id: COMMUNITY_ID, handle: "acmefans_client_test", name: "Elena Vance" });
      }
      if (url.pathname.endsWith("/bookable-events") || url.pathname.endsWith("/bookable-events/123")) {
        return send(200, {
          availabilityId: "123", input: { openStageMode: true },
          withdrawnAt: null, slots: [{
            slotId: req.method === "POST" ? "rev:1" : "edited:7", availabilityId: "123",
            start: "2030-01-01T23:50:00Z", end: "2030-01-02T00:05:00Z", status: "available",
            capacity: 1, priceCents: 0, bookedCount: 0,
          }],
        });
      }
      if (url.pathname.endsWith("/bookable-slots/rev%3A1/book")) return send(409, { detail: "availability_changed" });
      if (url.pathname.endsWith("/bookable-slots/edited%3A7/book")) {
        return send(200, { scheduledEventId: "evt_elena_1", ticketDefinitionId: "tkt_free" });
      }
      if (url.pathname === `/v1/communities/${COMMUNITY_ID}/sign-in-links`) {
        return send(201, {
          url: "https://tapin.io/auth/handoff?partnerCode=secret-one-time-code",
          expiresAt: "2026-12-20T01:00:00Z",
        });
      }
      return send(404, { detail: "Not found" });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;

    try {
      process.env.TAPIN_API_KEY = "test-pat-key";
      process.env.TAPIN_API_URL = `http://127.0.0.1:${port}`;
      process.env.TAPIN_WEB_ORIGIN = "https://preview.tapin.test";

      const community = await ensureCommunity({
        handle: "acmefans_client_test",
        name: "Elena Vance",
        description: "Indie pop singer",
      });
      assert.equal(community.handle, "acmefans_client_test");
      assert.equal(community.setupStatus, "ready");

      const offer = {
        communityHandle: community.handle,
        title: "1:1 Live Session with Elena Vance",
        description: "Private 1:1 session",
        startsAt: "2030-01-01T23:50:00Z",
        endsAt: "2030-01-02T00:05:00Z",
        priceCents: 0,
      };
      const window = await ensureBookableWindow(offer);
      const event = await bookAvailableSlot(offer, window);
      assert.deepEqual(event, { scheduledEventId: "evt_elena_1", ticketDefinitionId: "tkt_free" });

      const checkoutLink = await createSignInLink({
        communityHandle: community.handle,
        user: { id: "google-user-42", name: "Alex Rivera" },
        role: "viewer",
        scheduledEventId: event.scheduledEventId,
        ticketDefinitionId: event.ticketDefinitionId,
      });
      assert.equal(
        checkoutLink.url,
        "https://preview.tapin.test/auth/handoff?partnerCode=secret-one-time-code",
      );

      assert.equal(requests[0].authorization, "Api-Key test-pat-key");
      assert.ok(requests[2].idempotencyKey);
      assert.deepEqual(requests[2].body, {
        title: offer.title, description: offer.description, currency: "USD", capacity: 1,
        priceCents: 0, openStageMode: true,
        availability: { startDate: "2030-01-01", timezone: "Etc/GMT+6", cadence: "once",
          startTime: "17:50", endTime: "18:05", durationMinutes: 15 },
      });
      assert.deepEqual(requests.slice(1, 6).map(r => [r.method, r.path]), [
        ["GET", "/v1/communities"], // Once: later calls reuse the permanent ID.
        ["POST", `/v1/communities/${COMMUNITY_ID}/bookable-events`],
        ["POST", `/v1/communities/${COMMUNITY_ID}/bookable-slots/rev%3A1/book`],
        ["GET", `/v1/communities/${COMMUNITY_ID}/bookable-events/123`],
        ["POST", `/v1/communities/${COMMUNITY_ID}/bookable-slots/edited%3A7/book`],
      ]);
      assert.equal(requests[3].body, null);
      assert.deepEqual(requests[6].body, {
        user: { id: "google-user-42", firstName: "Alex", lastName: "Rivera" },
        role: "viewer",
        scheduledEventId: "evt_elena_1",
        ticketDefinitionId: "tkt_free",
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("createSignInLink sends email only when verified, for both fans and studio hosts", async () => {
    const payloads: unknown[] = [];
    const server = http.createServer(async (req, res) => {
      if (req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ items: [{ id: COMMUNITY_ID, handle: "acmefans_client_test" }] }));
        return;
      }
      payloads.push(await readJsonBody(req));
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          url: "https://tapin.io/auth/handoff?partnerCode=tok",
          expiresAt: "2026-12-20T01:00:00Z",
        }),
      );
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;

    try {
      process.env.TAPIN_API_KEY = "test-pat-key";
      process.env.TAPIN_API_URL = `http://127.0.0.1:${port}`;
      delete process.env.TAPIN_WEB_ORIGIN;

      await createSignInLink({
        communityHandle: "acmefans_client_test",
        user: {
          id: "fan-1",
          name: "Ava Fan",
          username: "ava2",
          email: "  Ava@Example.com  ",
          emailVerified: true,
        },
        role: "viewer",
      });

      await createSignInLink({
        communityHandle: "acmefans_client_test",
        user: {
          id: "host-1",
          name: "Elena Vance",
          email: "host@example.com",
          emailVerified: true,
        },
        role: "host",
      });

      await createSignInLink({
        communityHandle: "acmefans_client_test",
        user: {
          id: "fan-unverified",
          name: "Demo Fan",
          email: "demo@example.com",
          emailVerified: false,
        },
        role: "viewer",
      });

      await createSignInLink({
        communityHandle: "acmefans_client_test",
        user: {
          id: "fan-missing-flag",
          name: "Unchecked Fan",
          email: "unchecked@example.com",
        },
        role: "viewer",
      });

      await createSignInLink({
        communityHandle: "acmefans_client_test",
        user: {
          id: "fan-blank",
          name: "Blank Email",
          email: "   ",
          emailVerified: true,
        },
        role: "viewer",
      });

      assert.deepEqual(payloads[0], {
        user: { id: "fan-1", firstName: "Ava", lastName: "Fan", username: "ava2", email: "ava@example.com" },
        role: "viewer",
      });
      assert.deepEqual(payloads[1], {
        user: { id: "host-1", firstName: "Elena", lastName: "Vance", email: "host@example.com" },
        role: "host",
      });
      assert.deepEqual(payloads[2], {
        user: { id: "fan-unverified", firstName: "Demo", lastName: "Fan" },
        role: "viewer",
      });
      assert.deepEqual(payloads[3], {
        user: { id: "fan-missing-flag", firstName: "Unchecked", lastName: "Fan" },
        role: "viewer",
      });
      assert.deepEqual(payloads[4], {
        user: { id: "fan-blank", firstName: "Blank", lastName: "Email" },
        role: "viewer",
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("ensureCommunity handles 202 pending, 503 pending, 201 ready, 409 ready, and failed setup", async () => {
    const queue: Array<{ status: number; headers?: Record<string, string>; body: unknown }> = [
      {
        status: 202,
        headers: { "Retry-After": "30" },
        body: { handle: "acmefans_client_test", name: "Elena Vance", setupStatus: "pending" },
      },
      {
        status: 202,
        headers: { "Retry-After": "45" },
        body: { handle: "acmefans_client_test", name: "Elena Vance", setupStatus: "pending" },
      },
      {
        status: 503,
        body: { detail: "Community provisioning still in progress" },
      },
      {
        status: 201,
        body: { handle: "acmefans_client_test", name: "Elena Vance", setupStatus: "ready" },
      },
      {
        status: 409,
        body: { detail: "Community with given handle already exists." },
      },
      {
        status: 200,
        body: { items: [{ handle: "acmefans_client_test", name: "Elena Vance", setupStatus: "ready" }] },
      },
      {
        status: 409,
        body: { detail: "Community with given name already exists." },
      },
      {
        status: 200,
        body: { items: [] },
      },
      {
        status: 201,
        body: { handle: "acmefans_client_test", name: "Elena Vance", setupStatus: "failed" },
      },
      {
        status: 202,
        body: { handle: "acmefans_client_test", name: "Elena Vance", setupStatus: "failed" },
      },
    ];

    const server = http.createServer((_req, res) => {
      const next = queue.shift();
      assert.ok(next, "Unexpected extra request");
      res.writeHead(next.status, {
        "Content-Type": "application/json",
        ...(next.headers ?? {}),
      });
      res.end(JSON.stringify(next.body));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;

    try {
      process.env.TAPIN_API_KEY = "test-pat-key";
      process.env.TAPIN_API_URL = `http://127.0.0.1:${port}`;

      const params = {
        handle: "acmefans_client_test",
        name: "Elena Vance",
        description: "Indie pop singer",
      };

      const pending30 = await ensureCommunity(params);
      assert.deepEqual(pending30, {
        handle: "acmefans_client_test",
        name: "Elena Vance",
        setupStatus: "pending",
        retryAfterSeconds: 30,
      });

      const pending45 = await ensureCommunity(params);
      assert.deepEqual(pending45, {
        handle: "acmefans_client_test",
        name: "Elena Vance",
        setupStatus: "pending",
        retryAfterSeconds: 45,
      });

      const pending503 = await ensureCommunity(params);
      assert.deepEqual(pending503, {
        handle: "acmefans_client_test",
        name: "Elena Vance",
        setupStatus: "pending",
        retryAfterSeconds: 30,
      });

      const ready201 = await ensureCommunity(params);
      assert.deepEqual(ready201, {
        handle: "acmefans_client_test",
        name: "Elena Vance",
        setupStatus: "ready",
      });

      const ready409 = await ensureCommunity(params);
      assert.deepEqual(ready409, {
        handle: "acmefans_client_test",
        name: "Elena Vance",
        setupStatus: "ready",
      });

      // The same 409 also means another community owns the name: never report that as ready.
      await assert.rejects(
        () => ensureCommunity(params),
        (error: unknown) => error instanceof TapInError && /Choose a different name or handle/.test(error.message),
      );

      await assert.rejects(() => ensureCommunity(params), TapInError);
      await assert.rejects(() => ensureCommunity(params), TapInError);
      assert.equal(queue.length, 0);

      // Missing local API key must still throw TapInError (never masked as 503 pending)
      delete process.env.TAPIN_API_KEY;
      await assert.rejects(() => ensureCommunity(params), TapInError);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("Verified Google email and idempotency helpers", () => {
  test("maps Google OIDC profile email_verified accurately", () => {
    const verified = mapGoogleProfileToUser({
      sub: "google-sub-1",
      name: "Ava Fan",
      email: "Ava@Example.com",
      email_verified: true,
      picture: "https://example.com/ava.png",
    });
    assert.equal(verified.email, "ava@example.com");
    assert.ok(verified.emailVerified instanceof Date);

    const unverified = mapGoogleProfileToUser({
      sub: "google-sub-2",
      name: "Unverified Fan",
      email: "unverified@example.com",
      email_verified: false,
    });
    assert.equal(unverified.email, "unverified@example.com");
    assert.equal(unverified.emailVerified, null);
  });

  test("resolves JWT emailVerified strictly from verified Google sign-in", () => {
    assert.equal(
      resolveJwtEmailVerified({
        previous: undefined,
        provider: "google",
        profile: { email: "ava@example.com", email_verified: true },
      }),
      true,
    );
    assert.equal(
      resolveJwtEmailVerified({
        previous: true,
        provider: "google",
        profile: { email: "ava@example.com", email_verified: false },
      }),
      false,
    );
    assert.equal(
      resolveJwtEmailVerified({
        previous: true,
        provider: "demo-fan",
        profile: undefined,
      }),
      false,
    );
    assert.equal(
      resolveJwtEmailVerified({
        previous: true,
        provider: undefined,
        profile: undefined,
      }),
      true,
    );
    assert.equal(
      resolveJwtEmailVerified({
        previous: undefined,
        provider: undefined,
        profile: undefined,
      }),
      false,
    );
  });

  test("builds the TapIn user from the signed-in person", () => {
    const fan = tapInUserFromSession({
      id: "u1",
      name: "Ava Fan",
      email: "ava@example.com",
      emailIsVerified: true,
    });
    assert.deepEqual(fan, {
      id: "acmefans_fan_u1",
      name: "Ava Fan",
      email: "ava@example.com",
      emailVerified: true,
    });

    // The name is shown to everyone in the room, so it never falls back to the address.
    const unnamed = tapInUserFromSession({
      id: "u3",
      name: null,
      email: "ava@example.com",
      emailIsVerified: true,
    });
    assert.equal(unnamed.name, "AcmeFan");

    assert.throws(() => tapInUserFromSession({
      id: "u2",
      name: "Demo Fan",
      email: "demo@acmefans.demo",
      emailIsVerified: false,
    }), /verified email/i);
  });

  test("generates stable deterministic IDs and recognizes pending setup payloads", () => {
    const id1 = deterministicId("bkg", "user-1:slot-1:key-abc", 14);
    const id2 = deterministicId("bkg", "user-1:slot-1:key-abc", 14);
    const id3 = deterministicId("bkg", "user-1:slot-1:key-def", 14);
    assert.equal(id1, id2);
    assert.notEqual(id1, id3);
    assert.match(id1, /^bkg_[a-f0-9]{14}$/);

    assert.equal(
      isCommunitySetupPendingResponse({
        status: COMMUNITY_SETUP_PENDING_CODE,
        message: COMMUNITY_SETUP_PENDING_MESSAGE,
        retryAfterSeconds: 30,
      }),
      true,
    );
    assert.equal(isCommunitySetupPendingResponse({ error: "boom" }), false);
  });
});
