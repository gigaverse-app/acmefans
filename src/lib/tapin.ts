/**
 * Server-only TapIn Developer API client.
 *
 * AcmeFans uses the TapIn Developer API for all community provisioning,
 * 1:1 scheduled-event ticketing, and invisible single-sign-on links
 * (checkout + live rooms). There is no mock or sandbox fallback.
 */

export interface TapInTicket {
  id: string;
  type: "interactive" | "view_only";
  name: string;
  price: number;
  attendanceLimit: number;
}

export interface TapInScheduledEvent {
  scheduledEventId: string;
  title: string;
  tickets: TapInTicket[];
}

export interface TapInSignInLink {
  url: string;
  expiresAt: string;
}

export class TapInError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "TapInError";
  }
}

export function requireTapInApiKey(): string {
  const apiKey = process.env.TAPIN_API_KEY?.trim();
  if (!apiKey) {
    throw new TapInError(503, "TAPIN_API_KEY is not configured on this server.");
  }
  return apiKey;
}

function apiBaseUrl(): string {
  return (process.env.TAPIN_API_URL || "https://api.tapin.io").replace(/\/+$/, "");
}

function rewriteWebOrigin(rawUrl: string): string {
  const override = process.env.TAPIN_WEB_ORIGIN?.trim();
  if (!override) return rawUrl;
  const parsed = new URL(rawUrl);
  const target = new URL(override);
  parsed.protocol = target.protocol;
  parsed.host = target.host;
  return parsed.toString();
}

async function tapinRequest<T>(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const apiKey = requireTapInApiKey();

  const response = await fetch(`${apiBaseUrl()}${path}`, {
    method,
    headers: {
      Authorization: `Api-Key ${apiKey}`,
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...extraHeaders,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });

  if (!response.ok) {
    let detail = `${method} ${path} failed with ${response.status}`;
    try {
      const problem = (await response.json()) as { detail?: string; errors?: string[] };
      if (problem.detail) detail = problem.detail;
      if (problem.errors?.length) detail = `${detail}: ${problem.errors.join("; ")}`;
    } catch {
      // keep default status message
    }
    throw new TapInError(response.status, detail);
  }

  return (await response.json()) as T;
}

/**
 * Ensure a celebrity has a dedicated TapIn community.
 * Repeats safely: HTTP 409 means the community already exists.
 */
export async function ensureCommunity(params: {
  handle: string;
  name: string;
  description: string;
}): Promise<{ handle: string; name: string }> {
  try {
    return await tapinRequest<{ handle: string; name: string }>("POST", "/v1/communities", {
      handle: params.handle,
      name: params.name,
      description: params.description,
      membershipApproval: "Open",
      searchVisibility: "Hidden",
    });
  } catch (error) {
    if (error instanceof TapInError && error.status === 409) {
      return { handle: params.handle, name: params.name };
    }
    throw error;
  }
}

/**
 * Provision a 1:1 scheduled event on TapIn with interactive ticketing.
 *
 * Includes both the full-price paid 1:1 ticket (when a Stripe connected account
 * is enabled) and a $0 promo pass ticket (price: 0) so the ACMEFREE 100%-off
 * banner coupon can nullify checkout cost to $0 via TapIn's zero-price ticket claim.
 */
export async function ensureScheduledOneOnOneEvent(params: {
  communityHandle: string;
  idempotencyKey: string;
  title: string;
  description: string;
  startTime: string;
  endTime: string;
  timezone: string;
  priceCents: number;
  freeOnly?: boolean;
}): Promise<{
  scheduledEventId: string;
  paidTicketId: string | null;
  freeTicketId: string | null;
}> {
  const tickets = params.freeOnly
    ? [
        {
          type: "interactive",
          name: "1:1 Promo Pass (100% Off)",
          description: "Private 1:1 live video session — $0 with promo code",
          price: 0,
          attendanceLimit: 1,
        },
      ]
    : [
        {
          type: "interactive",
          name: "1:1 Private Session",
          description: "Private 1:1 live video session",
          price: params.priceCents,
          attendanceLimit: 1,
        },
        {
          type: "interactive",
          name: "1:1 Promo Pass (100% Off)",
          description: "Private 1:1 live video session — $0 with promo code",
          price: 0,
          attendanceLimit: 1,
        },
      ];

  const created = await tapinRequest<TapInScheduledEvent>(
    "POST",
    `/v1/communities/${encodeURIComponent(params.communityHandle)}/scheduled-events`,
    {
      title: params.title,
      description: params.description,
      startTime: params.startTime,
      endTime: params.endTime,
      timezone: params.timezone,
      tickets,
    },
    { "Idempotency-Key": params.idempotencyKey },
  );

  const paid = created.tickets.find((t) => t.price > 0) ?? null;
  const free = created.tickets.find((t) => t.price === 0) ?? null;

  return {
    scheduledEventId: created.scheduledEventId,
    paidTicketId: paid?.id ?? null,
    freeTicketId: free?.id ?? null,
  };
}

/**
 * Mint a single-use SSO sign-in link for an AcmeFans user.
 *
 * - Pass `scheduledEventId` (+ optional `ticketId` / `couponCode`) to land the
 *   fan silently signed in on TapIn's ticket checkout.
 * - Omit `scheduledEventId` to land the fan directly in the TapIn live room
 *   (or the host on the go-live screen when `role: "host"`).
 */
export async function createSignInLink(params: {
  communityHandle: string;
  user: { id: string; name: string };
  role: "viewer" | "host";
  scheduledEventId?: string | null;
  ticketId?: string | null;
  couponCode?: string | null;
}): Promise<TapInSignInLink> {
  const parts = params.user.name.trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] || "AcmeFan";
  const lastName = parts.length > 1 ? parts.slice(1).join(" ") : undefined;

  const userPayload: Record<string, string> = {
    id: params.user.id,
    firstName,
    ...(lastName ? { lastName } : {}),
  };

  const payload: Record<string, unknown> = {
    user: userPayload,
    role: params.role,
  };
  if (params.scheduledEventId) payload.scheduledEventId = params.scheduledEventId;
  if (params.ticketId) payload.ticketId = params.ticketId;
  if (params.couponCode) payload.couponCode = params.couponCode;

  const link = await tapinRequest<TapInSignInLink>(
    "POST",
    `/v1/communities/${encodeURIComponent(params.communityHandle)}/sign-in-links`,
    payload,
  );

  return {
    url: rewriteWebOrigin(link.url),
    expiresAt: link.expiresAt,
  };
}
