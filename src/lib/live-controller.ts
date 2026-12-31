import { z } from "zod";

/** Experimental: the controller endpoint is not in the released Developer API yet. */
export function liveControllerEnabled() {
  return process.env.ACME_LIVE_CONTROLLER === "true";
}

const id = z.string().min(1).max(255);
const person = z.object({ userId: z.string().uuid() }).strict();
const widget = z.object({ widgetId: id }).strict();

/** The commands this page may send. TapIn still checks every one against the live show. */
export const liveCommand = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("invite_to_stage"), arguments: person }),
  z.object({ operation: z.literal("approve_stage_request"), arguments: person }),
  z.object({ operation: z.literal("mute_participant"), arguments: person }),
  z.object({ operation: z.literal("remove_from_stage"), arguments: person }),
  z.object({
    operation: z.literal("send_chat"),
    arguments: z.object({ text: z.string().trim().min(1).max(1000) }).strict(),
  }),
  z.object({
    operation: z.literal("publish_widget"),
    arguments: z.object({
      type: z.literal("poll"),
      question: z.string().trim().min(1).max(200),
      options: z.array(z.string().trim().min(1).max(100)).min(2).max(6),
    }).strict(),
  }),
  z.object({ operation: z.literal("pin_widget"), arguments: widget }),
  z.object({ operation: z.literal("unpin_widget"), arguments: widget }),
  z.object({ operation: z.literal("dismiss_widget"), arguments: widget }),
  z.object({ operation: z.literal("end_room"), arguments: z.object({}).strict() }),
]);
export type LiveCommand = z.infer<typeof liveCommand>;

export const liveCommandRequest = z.object({
  celebrityId: id,
  roomId: id,
  command: liveCommand,
}).strict();

const participant = z.object({
  userId: z.string().uuid().nullable(),
  displayName: z.string().nullish(),
  username: z.string().nullish(),
  onStage: z.boolean().default(false),
  isMuted: z.boolean().default(false),
  stageInvited: z.boolean().default(false),
  stageRequested: z.boolean().default(false),
  isCreator: z.boolean().default(false),
});

export const liveState = z.object({
  roomId: id,
  title: z.string().nullish(),
  capabilities: z.array(z.string()),
  participants: z.array(participant),
});

export const liveChat = z.object({
  messages: z.array(z.object({
    messageId: id,
    text: z.string().nullish(),
    author: z.object({ name: z.string().nullish(), username: z.string().nullish() }).nullish(),
  })),
});

// New card types appear over time, so keep only the fields every card has.
export const liveWidgets = z.object({
  widgets: z.array(z.object({
    widgetId: id.nullable(),
    type: z.string(),
    isPinned: z.boolean().default(false),
    isActive: z.boolean().default(false),
    question: z.string().nullish(),
    statement: z.string().nullish(),
    title: z.string().nullish(),
  })),
});

export type LiveShow = z.infer<typeof liveState> & {
  messages: z.infer<typeof liveChat>["messages"];
  widgets: z.infer<typeof liveWidgets>["widgets"];
};
