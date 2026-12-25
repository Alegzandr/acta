/** The tools of `acta mcp`. Compact by design: every character here is read by a model (ADR 0005). */
import { type Agent, refusal } from "../core/agent/agent.ts";
import { ARGS, type Args } from "../core/agent/args.ts";
import { brief } from "../core/agent/brief.ts";
import { hook } from "../core/agent/briefing.ts";
import { create } from "../core/agent/create.ts";
import { readAttachment } from "../core/agent/files.ts";
import type { Desk } from "../core/agent/fill/desk.ts";
import { find } from "../core/agent/find.ts";
import { writeKb } from "../core/agent/kb-write.ts";
import { kb, readKb } from "../core/agent/knowledge.ts";
import { message } from "../core/agent/message.ts";
import { logEntry, readEntries } from "../core/agent/timeline.ts";
import type { Tracker } from "../core/agent/tracker.ts";
import { transcripts } from "../core/agent/transcripts.ts";
import { update } from "../core/agent/update.ts";
import { invalid } from "../core/error.ts";
import type { Content, ToolInfo, ToolResult } from "./mcp.ts";
import { fileReaders } from "./readers.ts";

export interface Tool extends ToolInfo {
  /** Only the plugin's hooks call it: the model is never offered it. */
  internal: boolean;
  /** Runs beside the other calls: it writes nothing, and may be long. */
  aside: boolean;
  /** May create the project of a session that has none. */
  binds: boolean;
  run(agent: Agent, args: Record<string, unknown>, desk: Desk): Promise<ToolResult>;
  /** What a success tells the session's presence. */
  after(tracker: Tracker, agent: Agent, args: Record<string, unknown>): void;
}

interface Spec<K extends keyof Args> {
  name: string;
  description: string;
  run(agent: Agent, args: Args[K], desk: Desk): string | Content[] | Promise<string | Content[]>;
  after?(tracker: Tracker, agent: Agent, args: Args[K]): void;
  reads?: true;
  /** In the model's context from the start, never searched for. */
  always?: true;
  aside?: true;
  binds?: true;
  internal?: true;
}

export const refused = (error: unknown): ToolResult => ({
  content: [{ type: "text", text: refusal(error) }],
  isError: true,
});

function tool<K extends keyof Args>(key: K, spec: Spec<K>): Tool {
  const { schema, read } = ARGS[key] as { schema: object; read(value: unknown, name: string): Args[K] };
  return {
    name: spec.name,
    description: spec.description,
    inputSchema: schema,
    ...(spec.reads && { annotations: { readOnlyHint: true } }),
    ...(spec.always && { _meta: { "anthropic/alwaysLoad": true } }),
    internal: spec.internal ?? false,
    aside: spec.aside ?? false,
    binds: spec.binds ?? false,
    async run(agent, args, desk) {
      try {
        const answer = await spec.run(agent, read(args, ""), desk);
        return { content: typeof answer === "string" ? [{ type: "text", text: answer }] : answer };
      } catch (error) {
        return refused(error);
      }
    },
    after: (tracker, agent, args) => spec.after?.(tracker, agent, read(args, "")),
  };
}

export const TOOLS: readonly Tool[] = [
  tool("attachment", {
    name: "attachment",
    description: "Reads a file (A-n) of a files: segment when the task needs it: text, PDF text or the image.",
    reads: true,
    aside: true,
    async run(agent, args) {
      const { text, image } = await readAttachment(agent, args, fileReaders);
      const picture = image && {
        type: "image" as const,
        data: Buffer.from(image.data).toString("base64"),
        mimeType: image.mediaType,
      };
      return [{ type: "text", text }, ...(picture ? [picture] : [])];
    },
  }),
  tool("brief", {
    name: "brief",
    description:
      "When unsure where things stand: the focus topic's state and last entries, an epic's topics, or the project overview. focus=true moves the focus to id.",
    reads: true,
    always: true,
    run: brief,
    after: (tracker, { session }) => tracker.follow(session),
  }),
  tool("create", {
    name: "create",
    description:
      "Creates up to 10 items of any kind, or applies an agreed inbox triage: from_notes, kind=entry, dismiss.",
    run: create,
  }),
  tool("entries", {
    name: "entries",
    description: "To answer a question about a topic's history: its timeline, newest first; id: one entry in full.",
    reads: true,
    run: readEntries,
  }),
  tool("fill", {
    name: "fill",
    description:
      "Only under /acta:init, after the user agreed to the outline: call without confirm for a dry run, then with its code to write.",
    binds: true,
    async run(agent, args, desk) {
      const { text, isRefused } = await desk.call(agent, args);
      if (isRefused) throw invalid(text);
      return text;
    },
  }),
  tool("find", {
    name: "find",
    description:
      "Finds records by query or filters. kind=note alone: the inbox; due: deadlines; person: what is open with someone.",
    reads: true,
    run: find,
  }),
  tool("hook", {
    name: "hook",
    description: "Internal: called by Acta's hooks. Never call it yourself.",
    internal: true,
    run: hook,
  }),
  tool("kb", {
    name: "kb",
    description:
      "Before an unfamiliar area: knowledge in scope (topic, epic, project), one line each; query searches it.",
    reads: true,
    run: kb,
  }),
  tool("kbRead", {
    name: "kb_read",
    description:
      "Reads a knowledge entry whose summary fits the task: whole if small, else its outline, then a section or lines.",
    reads: true,
    run: readKb,
  }),
  tool("kbWrite", {
    name: "kb_write",
    description:
      "Saves a durable fact (memory) or reference (document), or edits, verifies, retires or supersedes one. Search kb first.",
    run: writeKb,
  }),
  tool("log", {
    name: "log",
    description:
      "After a decision, a finished step or a dead end (never per file edit): appends to the topic's timeline; can set its state and status.",
    always: true,
    run: (agent, args) => logEntry(agent, args).ack,
    after: (tracker, _, { text }) => tracker.activity(text),
  }),
  tool("message", {
    name: "message",
    description: "Only under /acta:message: leaves an e-mail or a Teams message in Acta for the user to read and send.",
    run: message,
  }),
  tool("transcript", {
    name: "transcript",
    description: "Meeting transcripts (R-n) of a topic, epic or project: list, read by lines, mark processed.",
    run: transcripts,
  }),
  tool("update", {
    name: "update",
    description: "Changes a topic, epic, note, question (its answer) or contact (its level).",
    run: update,
  }),
];

/** What `tools/list` says, under 7,800 characters (ADR 0005). */
export const OFFERED: readonly ToolInfo[] = TOOLS.filter(({ internal }) => !internal).map(
  ({ name, description, inputSchema, annotations, _meta }) => ({
    ...{ name, description, inputSchema },
    ...(annotations && { annotations }),
    ...(_meta && { _meta }),
  }),
);
