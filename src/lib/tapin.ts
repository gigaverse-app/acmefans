/**
 * Server-only TapIn Developer API client.
 *
 * AcmeFans uses the TapIn Developer API for all community provisioning,
 * Bookable 1:1 sessions, and invisible single-sign-on links
 * (checkout + live rooms). There is no mock or sandbox fallback.
 */

import { z } from "zod";
import { normalizeEmail } from "@/lib/auth-verified-email";
import { DEFAULT_COMMUNITY_SETUP_RETRY_SECONDS } from "@/lib/community-setup";
import { deterministicId } from "@/lib/idempotency";
import { liveChat, liveState, liveWidgets, type LiveCommand, type LiveShow } from "@/lib/live-controller";

export interface TapInSignInLink {
  url: string;
  expiresAt: string;
}

export type TapInCommunitySetupStatus = "ready" | "pending";

export interface TapInCommunityResult {
  handle: string;
  name: string;
  setupStatus: TapInCommunitySetupStatus;
  retryAfterSeconds?: number;
}

interface TapInCommunityApiBody {
  handle?: string;
  name?: string;
  setupStatus?: "ready" | "pending" | "failed";
}

export class TapInError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "TapInError";
  }
}

function parseRetryAfterSeconds(headerValue: string | null): number {
  if (!headerValue) return DEFAULT_COMMUNITY_SETUP_RETRY_SECONDS;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return parsed;
    }
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diffSeconds = Math.ceil((dateMs - Date.now()) / 1000);
    if (diffSeconds >= 1) {
      return diffSeconds;
    }
  }
  return DEFAULT_COMMUNITY_SETUP_RETRY_SECONDS;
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

async function tapinRawRequest<T>(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; headers: Headers; data: T }> {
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
    signal: AbortSignal.timeout(30_000),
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
    const retryAfterHeader = response.headers.get("retry-after");
    const retryAfterSeconds = retryAfterHeader ? parseRetryAfterSeconds(retryAfterHeader) : undefined;
    throw new TapInError(response.status, detail, retryAfterSeconds);
  }

  let data: T;
  try {
    data = (await response.json()) as T;
  } catch {
    data = {} as T;
  }

  return {
    status: response.status,
    headers: response.headers,
    data,
  };
}

async function tapinRequest<T>(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const { data } = await tapinRawRequest<T>(method, path, body, extraHeaders);
  return data;
}

/** One of the communities this API key can use, or undefined when the handle belongs to someone else. */
async function findOwnCommunity(handle: string): Promise<TapInCommunityApiBody | undefined> {
  let cursor: string | null | undefined;
  do {
    const query = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : "?limit=100";
    const page = await tapinRequest<{ items: TapInCommunityApiBody[]; nextCursor?: string | null }>(
      "GET",
      `/v1/communities${query}`,
    );
    const match = page.items.find((c) => c.handle?.toLowerCase() === handle.toLowerCase());
    if (match) return match;
    cursor = page.nextCursor;
  } while (cursor);
  return undefined;
}

/**
 * Ensure a celebrity has a dedicated TapIn community.
 *
 * - HTTP 201 (with setupStatus "ready" or omitted) means the community is ready.
 * - HTTP 409 means the handle or name is taken: ready when the handle is one of ours,
 *   otherwise another community has it and a different name or handle is needed.
 * - HTTP 202 / setupStatus "pending" (and an older API's HTTP 503 during slow setup)
 *   mean the community is still being provisioned and the caller should check again later.
 */
export async function ensureCommunity(params: {
  handle: string;
  name: string;
  description: string;
}): Promise<TapInCommunityResult> {
  // Check local configuration before entering the remote 503 pending handler.
  requireTapInApiKey();

  try {
    const { status, headers, data } = await tapinRawRequest<TapInCommunityApiBody>(
      "POST",
      "/v1/communities",
      {
        handle: params.handle,
        name: params.name,
        description: params.description,
        membershipApproval: "Open",
        searchVisibility: "Hidden",
      },
    );

    const handle = data.handle || params.handle;
    const name = data.name || params.name;

    if (data.setupStatus === "failed") {
      throw new TapInError(502, "Community setup failed. Please try again.");
    }

    if (status === 202 || data.setupStatus === "pending") {
      return {
        handle,
        name,
        setupStatus: "pending",
        retryAfterSeconds: parseRetryAfterSeconds(headers.get("retry-after")),
      };
    }

    return {
      handle,
      name,
      setupStatus: "ready",
    };
  } catch (error) {
    if (error instanceof TapInError && error.status === 409) {
      const existing = await findOwnCommunity(params.handle);
      if (!existing) {
        throw new TapInError(
          409,
          `TapIn already has another community named "${params.name}" or using the handle "${params.handle}". Choose a different name or handle.`,
        );
      }
      if (existing.setupStatus === "failed") {
        throw new TapInError(502, "Community setup failed. Please try again.");
      }
      return existing.setupStatus === "pending"
        ? {
            handle: params.handle,
            name: params.name,
            setupStatus: "pending",
            retryAfterSeconds: DEFAULT_COMMUNITY_SETUP_RETRY_SECONDS,
          }
        : { handle: params.handle, name: params.name, setupStatus: "ready" };
    }
    if (error instanceof TapInError && error.status === 503) {
      return {
        handle: params.handle,
        name: params.name,
        setupStatus: "pending",
        retryAfterSeconds: error.retryAfterSeconds ?? DEFAULT_COMMUNITY_SETUP_RETRY_SECONDS,
      };
    }
    throw error;
  }
}

interface Offer {
  communityHandle: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  priceCents: number;
}

const identifier = z.string().min(1);
const bookableWindow = z.object({
  id: identifier,
  input: z.object({ communityHandle: identifier, openStageMode: z.boolean().nullish() }),
  withdrawnAt: z.string().nullish(),
  slots: z.array(z.object({
    id: identifier, eventId: identifier, start: z.string().datetime({ offset: true }),
    end: z.string().datetime({ offset: true }), capacity: z.number(), priceCents: z.number(),
    status: z.string(), bookedCount: z.number(),
  })),
});
type BookableWindow = z.infer<typeof bookableWindow>;

function bookablePath(handle: string) {
  return `/v1/communities/${encodeURIComponent(handle)}/bookable-events`;
}

// TapIn takes minute-precision wall times on one calendar day. A fixed-offset
// zone preserves the same instants when a session would span midnight UTC.
function availabilityRule(offer: Offer) {
  const start = Date.parse(offer.startsAt);
  const end = Date.parse(offer.endsAt);
  const crossesMidnight = new Date(start).getUTCDate() !== new Date(end).getUTCDate();
  const local = (time: number) => new Date(time - (crossesMidnight ? 6 * 3600_000 : 0)).toISOString();
  return {
    startDate: local(start).slice(0, 10), timezone: crossesMidnight ? "Etc/GMT+6" : "UTC",
    cadence: "once", startTime: local(start).slice(11, 16), endTime: local(end).slice(11, 16),
    durationMinutes: (end - start) / 60_000,
  };
}

function availableSlot(offer: Offer, window: BookableWindow) {
  const slot = window.slots.find(slot => Date.parse(slot.start) === Date.parse(offer.startsAt));
  if (window.input.communityHandle !== offer.communityHandle || window.input.openStageMode === false ||
      window.withdrawnAt || !slot || slot.eventId !== window.id || slot.status !== "available" ||
      slot.capacity !== 1 || slot.bookedCount !== 0 || slot.priceCents !== offer.priceCents ||
      Date.parse(slot.end) !== Date.parse(offer.endsAt)) {
    throw new TapInError(409, "This session changed or is no longer available.");
  }
  return slot;
}

export async function checkBookableTime(offer: Offer) {
  // A window can start before the proposed session and still overlap it.
  const query = new URLSearchParams({
    from: new Date(Date.parse(offer.startsAt) - 86_400_000).toISOString(), to: offer.endsAt,
  });
  const { events } = z.object({ events: z.array(bookableWindow) }).parse(
    await tapinRequest("GET", `${bookablePath(offer.communityHandle)}?${query}`),
  );
  if (events.some(window => window.slots.some(slot =>
    slot.status !== "cancelled" && Date.parse(slot.end) > Date.parse(offer.startsAt) &&
    Date.parse(slot.start) < Date.parse(offer.endsAt)))) {
    throw new TapInError(409, "This time overlaps an existing Bookable session.");
  }
}

export async function ensureBookableWindow(offer: Offer, availabilityId?: string) {
  const path = bookablePath(offer.communityHandle);
  // One window per community/start, even across checkout retries or competing discounts.
  const key = deterministicId("acmefans", `${offer.communityHandle}:${Date.parse(offer.startsAt)}`, 32);
  const data = availabilityId
    ? await tapinRequest("GET", `${path}/${encodeURIComponent(availabilityId)}`)
    : await tapinRequest("POST", path, {
        title: offer.title, description: offer.description, currency: "USD", capacity: 1,
        priceCents: offer.priceCents, openStageMode: true, availability: availabilityRule(offer),
      }, { "Idempotency-Key": key });
  const window = bookableWindow.parse(data);
  if (availabilityId && window.id !== availabilityId) throw new TapInError(409, "Bookable window changed.");
  return { id: window.id, slot: availableSlot(offer, window) };
}

export async function bookAvailableSlot(offer: Offer, window: Awaited<ReturnType<typeof ensureBookableWindow>>) {
  const prepare = (id: string) => tapinRequest("POST",
    `/v1/communities/${encodeURIComponent(offer.communityHandle)}/bookable-slots/${encodeURIComponent(id)}/book`);
  const { slot } = window;
  let result: unknown;
  try {
    result = await prepare(slot.id);
  } catch (error) {
    if (!(error instanceof TapInError && error.status === 409)) throw error;
    // An edit can replace a free slot's opaque ID. Never move the fan to another time or price.
    const { slot: next } = await ensureBookableWindow(offer, window.id);
    if (next.id === slot.id) throw error;
    result = await prepare(next.id);
  }
  return z.object({ scheduledEventId: identifier, ticketDefinitionId: identifier }).parse(result);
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
  user: {
    id: string;
    name: string;
    username?: string;
    email?: string | null;
    emailVerified?: boolean;
  };
  role: "viewer" | "host";
  scheduledEventId?: string | null;
  ticketId?: string | null;
  couponCode?: string | null;
}): Promise<TapInSignInLink> {
  const parts = params.user.name.trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] || "AcmeFan";
  const lastName = parts.length > 1 ? parts.slice(1).join(" ") : undefined;
  const verifiedEmail =
    params.user.emailVerified === true ? normalizeEmail(params.user.email) : undefined;

  const userPayload: Record<string, string> = {
    id: params.user.id,
    ...(params.user.username ? { username: params.user.username } : {}),
    firstName,
    ...(lastName ? { lastName } : {}),
    ...(verifiedEmail ? { email: verifiedEmail } : {}),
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

interface EventRef {
  communityHandle: string;
  eventId: string;
}

function eventPath({ communityHandle, eventId }: EventRef) {
  return `/v1/communities/${encodeURIComponent(communityHandle)}/scheduled-events/${encodeURIComponent(eventId)}`;
}

export async function eventIsLive(ref: EventRef) {
  const event = await tapinRequest<{ scheduledEventId: string; status: string }>("GET", eventPath(ref));
  return event.scheduledEventId === ref.eventId && event.status === "STARTED";
}

// Operators can pre-provision full talent accounts once via trusted sign-in with a verified email
// (automated go-live celebrity persona and broadcast/start omit email and otherwise create guests).
// Legacy acmefans_host_ IDs are already bound to demo guests and cannot be upgraded by SSO.
export function talentExternalId(celebrityId: string) {
  return `acmefans_talent_${celebrityId}`;
}

export async function startBroadcast(ref: EventRef, celebrity: { id: string; name: string }) {
  const data = await tapinRequest("POST", eventPath(ref) + "/broadcast/start", {
    host: { id: talentExternalId(celebrity.id), firstName: celebrity.name }, openStageMode: true,
  });
  return z.object({
    scheduledEventId: z.literal(ref.eventId),
    roomId: z.string().min(1),
    livekitUrl: z.string().url().startsWith("wss://"),
    token: z.string().min(1),
    expiresAt: z.string().refine(value => Date.parse(value) > Date.now()),
  }).parse(data);
}

export async function endBroadcast(ref: EventRef, roomId: string) {
  await tapinRequest("POST", eventPath(ref) + "/broadcast/end", { roomId });
}

function controllerPath(communityHandle: string) {
  return `/v1/communities/${encodeURIComponent(communityHandle)}/controller`;
}

async function controllerCall(
  communityHandle: string,
  roomId: string,
  operation: string,
  args: Record<string, unknown>,
) {
  const { result } = await tapinRequest<{ result?: unknown }>("POST", controllerPath(communityHandle), {
    roomId, operation, arguments: args,
  });
  return result;
}

/** Read the show the API key's owner is hosting. Pass roomId to fail if a new show replaced it. */
export async function readLiveShow(communityHandle: string, roomId?: string): Promise<LiveShow> {
  const query = roomId ? `?roomId=${encodeURIComponent(roomId)}` : "";
  const state = liveState.parse(await tapinRequest("GET", controllerPath(communityHandle) + query));
  const [chat, stage] = await Promise.all([
    controllerCall(communityHandle, state.roomId, "get_chat", { limit: 30 }),
    controllerCall(communityHandle, state.roomId, "list_widgets", { limit: 30 }),
  ]);
  return { ...state, messages: liveChat.parse(chat).messages, widgets: liveWidgets.parse(stage).widgets };
}

/** Never retry this automatically: a command may have run before a timeout. */
export async function sendLiveCommand(communityHandle: string, roomId: string, command: LiveCommand) {
  await controllerCall(communityHandle, roomId, command.operation, command.arguments);
}
