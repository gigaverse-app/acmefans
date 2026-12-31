"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import type { LiveCommand, LiveShow } from "@/lib/live-controller";

const POLL_MS = 10_000;
const button =
  "rounded-full border border-stone-300 bg-white px-3 py-1 text-xs font-medium text-neutral-800 hover:bg-stone-100 disabled:opacity-50";
const input = "w-full rounded-xl border border-stone-300 px-3 py-2 text-sm";
const panel = "space-y-3 rounded-3xl border border-stone-200 bg-white p-5";

class RequestError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new RequestError(response.status, data.error ?? "Something went wrong.");
  return data;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

export function LiveController({ hosts }: { hosts: { id: string; name: string }[] }) {
  const [celebrityId, setCelebrityId] = useState(hosts[0]?.id ?? "");
  const [show, setShow] = useState<LiveShow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Ignore a slow answer for a show the user has already left.
  const session = useRef(0);

  const disconnect = useCallback((reason: string | null = null) => {
    session.current += 1;
    setShow(null);
    setError(reason);
  }, []);

  const load = useCallback(async (roomId?: string) => {
    const current = session.current;
    const query = new URLSearchParams({ celebrityId, ...(roomId ? { roomId } : {}) });
    try {
      const next = await call<LiveShow>(`/api/studio/controller?${query}`);
      if (current !== session.current) return;
      setShow(next);
      setError(null);
    } catch (failure) {
      if (current !== session.current) return;
      // The show ended, was replaced or this key lost access. Never move to another show silently.
      const stopped = failure instanceof RequestError && [401, 403, 404, 409].includes(failure.status);
      if (stopped) disconnect(messageOf(failure));
      else setError(messageOf(failure));
    }
  }, [celebrityId, disconnect]);

  const roomId = show?.roomId;
  useEffect(() => {
    if (!roomId) return;
    const timer = setInterval(() => {
      if (!document.hidden) void load(roomId);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [roomId, load]);

  const connect = async () => {
    setBusy(true);
    await load();
    setBusy(false);
  };

  const send = async (command: LiveCommand) => {
    if (!roomId || busy) return false;
    setBusy(true);
    try {
      await call("/api/studio/controller", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ celebrityId, roomId, command }),
      });
      if (command.operation === "end_room") disconnect("The show has ended.");
      else await load(roomId);
      return true;
    } catch (failure) {
      setError(messageOf(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submitChat = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const text = String(new FormData(form).get("text"));
    if (await send({ operation: "send_chat", arguments: { text } })) form.reset();
  };

  const submitPoll = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const command: LiveCommand = {
      operation: "publish_widget",
      arguments: {
        type: "poll",
        question: String(data.get("question")),
        options: [String(data.get("first")), String(data.get("second"))],
      },
    };
    if (await send(command)) form.reset();
  };

  const can = (operation: LiveCommand["operation"]) => !busy && !!show?.capabilities.includes(operation);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium" htmlFor="host">Host</label>
        <select
          id="host"
          className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
          value={celebrityId}
          onChange={(event) => {
            disconnect();
            setCelebrityId(event.target.value);
          }}
        >
          {hosts.map((host) => <option key={host.id} value={host.id}>{host.name}</option>)}
        </select>
        {!show && (
          <button type="button" className={button} disabled={busy || !celebrityId} onClick={() => void connect()}>
            {busy ? "Connecting..." : "Connect"}
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </p>
      )}

      {show && (
        <>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{show.title || "Live now"}</h2>
            <button
              type="button"
              className={`${button} text-rose-700`}
              disabled={!can("end_room")}
              onClick={() => {
                if (window.confirm("End the show for everyone?")) void send({ operation: "end_room", arguments: {} });
              }}
            >
              End show
            </button>
          </div>

          <div className="grid items-start gap-5 md:grid-cols-3">
            <section className={panel}>
              <h3 className="font-semibold">People ({show.participants.length})</h3>
              <ul className="space-y-3">
                {show.participants.map((person, index) => {
                  const userId = person.userId;
                  const act = (
                    operation: "invite_to_stage" | "approve_stage_request" | "mute_participant" | "remove_from_stage",
                    label: string,
                  ) => (
                    <button
                      type="button"
                      className={button}
                      disabled={!can(operation) || !userId}
                      onClick={() => userId && void send({ operation, arguments: { userId } })}
                    >
                      {label}
                    </button>
                  );
                  return (
                    <li key={userId ?? `guest-${index}`} className="space-y-1.5 text-sm">
                      <p className="truncate">
                        {person.displayName || person.username || "Guest"}
                        <span className="text-xs text-neutral-500">
                          {person.isCreator ? " · Host" : person.onStage ? " · On stage" : ""}
                          {person.onStage && person.isMuted ? " · Muted" : ""}
                        </span>
                      </p>
                      {!person.isCreator && (
                        <div className="flex flex-wrap gap-1.5">
                          {person.onStage ? (
                            <>
                              {!person.isMuted && act("mute_participant", "Mute")}
                              {act("remove_from_stage", "Remove from stage")}
                            </>
                          ) : person.stageRequested ? (
                            act("approve_stage_request", "Let on stage")
                          ) : person.stageInvited ? (
                            <span className="text-xs text-neutral-500">Invited</span>
                          ) : (
                            act("invite_to_stage", "Invite to stage")
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className={panel}>
              <h3 className="font-semibold">Chat</h3>
              <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">
                {show.messages.map((message) => (
                  <li key={message.messageId} className="break-words">
                    <span className="font-medium">{message.author?.name || message.author?.username || "Guest"}</span>{" "}
                    {message.text}
                  </li>
                ))}
              </ul>
              <form className="flex gap-2" onSubmit={submitChat}>
                <input className={input} name="text" aria-label="Message" placeholder="Message" maxLength={1000} required />
                <button className={button} disabled={!can("send_chat")}>Send</button>
              </form>
            </section>

            <section className={panel}>
              <h3 className="font-semibold">Cards on stage</h3>
              <ul className="space-y-3 text-sm">
                {show.widgets.filter((card) => card.widgetId && card.isActive).map((card) => {
                  const target = { widgetId: card.widgetId! };
                  const pin = card.isPinned ? "unpin_widget" : "pin_widget";
                  return (
                    <li key={card.widgetId} className="space-y-1.5">
                      <p className="break-words">
                        {card.question || card.statement || card.title || card.type.replaceAll("_", " ")}
                      </p>
                      <div className="flex gap-1.5">
                        <button type="button" className={button} disabled={!can(pin)}
                          onClick={() => void send({ operation: pin, arguments: target })}>
                          {card.isPinned ? "Unpin" : "Pin"}
                        </button>
                        <button type="button" className={button} disabled={!can("dismiss_widget")}
                          onClick={() => void send({ operation: "dismiss_widget", arguments: target })}>
                          Dismiss
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <form className="space-y-2" onSubmit={submitPoll}>
                <input className={input} name="question" aria-label="Poll question" placeholder="Poll question" maxLength={200} required />
                <input className={input} name="first" aria-label="First answer" placeholder="First answer" maxLength={100} required />
                <input className={input} name="second" aria-label="Second answer" placeholder="Second answer" maxLength={100} required />
                <button className={button} disabled={!can("publish_widget")}>Publish poll</button>
              </form>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
