import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, test } from "node:test";

import {
  createSignInLink,
  ensureCommunity,
  ensureScheduledOneOnOneEvent,
  requireTapInApiKey,
  TapInError,
} from "../src/lib/tapin";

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

  test("provisions community, 1:1 scheduled event with $0 promo pass, and SSO checkout/live links", async () => {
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

      if (url.pathname === "/v1/communities") {
        return send(201, { handle: "acmefans_elena_vance", name: "Elena Vance" });
      }
      if (url.pathname === "/v1/communities/acmefans_elena_vance/scheduled-events") {
        return send(201, {
          scheduledEventId: "evt_elena_1",
          title: "1:1 Live Session with Elena Vance",
          tickets: [
            { id: "tkt_paid", type: "interactive", name: "1:1 Private Session", price: 15000, attendanceLimit: 1 },
            {
              id: "tkt_free",
              type: "interactive",
              name: "1:1 Promo Pass (100% Off)",
              price: 0,
              attendanceLimit: 1,
            },
          ],
        });
      }
      if (url.pathname === "/v1/communities/acmefans_elena_vance/sign-in-links") {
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
        handle: "acmefans_elena_vance",
        name: "Elena Vance",
        description: "Indie pop singer",
      });
      assert.equal(community.handle, "acmefans_elena_vance");

      const event = await ensureScheduledOneOnOneEvent({
        communityHandle: community.handle,
        idempotencyKey: "acmefans-slot-1",
        title: "1:1 Live Session with Elena Vance",
        description: "Private 1:1 session",
        startTime: "2030-01-01T18:00:00Z",
        endTime: "2030-01-01T18:15:00Z",
        timezone: "America/New_York",
        priceCents: 15000,
      });
      assert.deepEqual(event, {
        scheduledEventId: "evt_elena_1",
        paidTicketId: "tkt_paid",
        freeTicketId: "tkt_free",
      });

      const checkoutLink = await createSignInLink({
        communityHandle: community.handle,
        user: { id: "google-user-42", name: "Alex Rivera" },
        role: "viewer",
        scheduledEventId: event.scheduledEventId,
        ticketId: event.freeTicketId,
      });
      assert.equal(
        checkoutLink.url,
        "https://preview.tapin.test/auth/handoff?partnerCode=secret-one-time-code",
      );

      assert.equal(requests[0].authorization, "Api-Key test-pat-key");
      assert.equal(requests[1].idempotencyKey, "acmefans-slot-1");
      assert.deepEqual(requests[2].body, {
        user: { id: "google-user-42", firstName: "Alex", lastName: "Rivera" },
        role: "viewer",
        scheduledEventId: "evt_elena_1",
        ticketId: "tkt_free",
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
