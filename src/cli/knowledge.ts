/** `acta kb`: the knowledge base, and its files in and out. */
import path from "node:path";
import { type Agent, checkProject, idOf, inReach, projectOf } from "../core/agent/agent.ts";
import { ARGS, type Args } from "../core/agent/args.ts";
import { kbJson, readKbJson, writeKbJson } from "../core/agent/json.ts";
import { kbQuality, scanKb } from "../core/agent/kb-reports.ts";
import { writeKb } from "../core/agent/kb-write.ts";
import { kb, readKb } from "../core/agent/knowledge.ts";
import { parseOwner } from "../core/agent/session.ts";
import { invalid } from "../core/error.ts";
import { isAgent, type KbKind, type Owner, ownerId, shortId } from "../core/model.ts";
import * as store from "../core/store/kb.ts";
import {
  agentHere,
  author,
  type Cli,
  type Command,
  command,
  FILE,
  JSON_OUT,
  jsonAllowed,
  jsonObject,
  readStdin,
  readText,
  readTextFile,
  writeNewFile,
} from "./cli.ts";

async function write(cli: Cli, args: Args["kbWrite"], json: boolean): Promise<void> {
  const agent = await agentHere(cli);
  cli.print(await (json ? writeKbJson(agent, args) : writeKb(agent, args)));
}

const REV = { rev: { type: "int", value: "N", about: "The revision you read" } } as const;
const PROJECT = { project: { type: "text", value: "P-n", about: "Default: this folder's project" } } as const;

export const KB_COMMANDS: Record<string, Command> = {
  kb: command({
    about: "Knowledge in scope, or matching a query",
    options: {
      query: { type: "flag", about: "Read a search query from stdin" },
      kind: { type: "text", value: "KIND", about: "document or memory" },
      id: { type: "text", value: "ID", about: "The scope: T-n, E-n or P-n (default: the focus)" },
      cursor: { type: "int", value: "N", about: "The next page" },
      ...JSON_OUT,
    },
    async run(cli, _, { query, json, ...scope }) {
      const asJson = jsonAllowed(json, "kb");
      const args = { ...scope, query: query ? (await readStdin()).trim() : undefined };
      const agent = await agentHere(cli);
      cli.print(await (asJson ? kbJson(agent, args) : kb(agent, args)));
    },
  }),
  "kb read": command({
    about: "Read an entry: whole if small, else its outline",
    args: "<id>",
    options: {
      section: { type: "text", value: "3.1", about: "Its number in the outline" },
      lines: { type: "text", value: "40-80", about: "Lines of the entry" },
      ...JSON_OUT,
    },
    async run(cli, [id = ""], { json, ...part }) {
      const asJson = jsonAllowed(json, "kb read");
      const agent = await agentHere(cli);
      cli.print(await (asJson ? readKbJson : readKb)(agent, { id, ...part }));
    },
  }),
  "kb write": command({
    about: "Create or edit an entry: the kb_write parameters as JSON on stdin or --file",
    options: { ...JSON_OUT, ...FILE },
    async run(cli, _, { json, file }) {
      const given = jsonObject(await readText(file), "kb write takes the kb_write parameters as JSON");
      await write(cli, ARGS.kbWrite.read(given, ""), json);
    },
  }),
  "kb import": command({
    about: "Create an entry from a .md or .txt file",
    args: "<path>",
    options: {
      kind: { type: "text", value: "KIND", about: "document (default) or memory" },
      level: { type: "text", value: "LEVEL", about: "topic or epic (the focus), or project (default)" },
      owner: { type: "text", value: "ID", about: "Instead of level: T-n, E-n or P-n" },
    },
    async run(cli, [file = ""], options) {
      cli.print(importKb(await agentHere(cli), file, options));
    },
  }),
  "kb export": command({
    about: "Save an entry's body to a new file",
    args: "<id> <path>",
    async run(cli, [text = "", file = ""]) {
      const id = idOf("kb", text);
      if (id === null) throw invalid("id must be K-n");
      const { body, rev, projectId } = store.entry(cli.store(), id);
      if (isAgent(author())) checkProject(await agentHere(cli), projectId, shortId("kb", id));
      writeNewFile(file, body);
      cli.print(`ok ${shortId("kb", id)} rev ${rev} saved`);
    },
  }),
  "kb verify": command({
    about: "Vouch that an entry is still true",
    args: "<id>",
    options: { ...REV, ...JSON_OUT },
    run: (cli, [id], { rev, json }) => write(cli, { id, rev, op: "verify" }, json),
  }),
  "kb retire": command({
    about: "Retire an entry that is no longer true (the reason on stdin or --file)",
    args: "<id>",
    options: { ...REV, ...JSON_OUT, ...FILE },
    run: async (cli, [id], { rev, json, file }) =>
      write(cli, { id, rev, op: "retire", text: (await readText(file)).trim() }, json),
  }),
  "kb check": command({
    about: "Find duplicate and conflicting memories among those there are",
    options: PROJECT,
    async run(cli, _, { project }) {
      cli.print(scanKb(await agentHere(cli), project));
    },
  }),
  "kb quality": command({
    about: "How good the memories are, from the entries and this computer's log",
    options: { days: { type: "int", value: "N", about: "Default 30" }, ...PROJECT },
    async run(cli, _, { days = 30, project }) {
      cli.print(kbQuality(await agentHere(cli), project, days));
    },
  }),
};

const KINDS: Record<string, KbKind> = { document: "document", doc: "document", memory: "memory", mem: "memory" };

/** A file of the user's is not limited as a memory of the agent is: an old MEMORY.md comes in whole. */
function importKb(agent: Agent, file: string, given: { kind?: string; level?: string; owner?: string }): string {
  const body = readTextFile(file);
  const kind = KINDS[given.kind ?? "document"];
  if (!kind) throw invalid("--kind must be document or memory");
  const lines = body.split("\n").map((line) => line.trim());
  const heading = lines.map((line) => /^#+\s*(.+)$/.exec(line)?.[1]).find(Boolean);
  const first = lines.find((line) => line && !line.startsWith("#")) ?? "Imported file, to be summarised.";
  const owner = importOwner(agent, given);
  const id = store.create(
    agent.store,
    {
      ...{ owner, kind, body, fromFile: true },
      title: heading ?? (path.parse(file).name || "Imported"),
      summary: [...first].slice(0, 117).join(""),
    },
    agent.session.author,
  );
  return `ok ${shortId("kb", id)} ${kind} · ${ownerId(owner)} · rev 1`;
}

function importOwner(agent: Agent, { level = "project", owner }: { level?: string; owner?: string }): Owner {
  if (owner !== undefined) {
    const at = parseOwner(owner);
    if (!at) throw invalid("--owner must be T-n, E-n or P-n");
    return inReach(agent, at);
  }
  if (level === "project") return { level, id: projectOf(agent) };
  if (level !== "topic" && level !== "epic") throw invalid("--level must be topic, epic or project");
  const { focus } = agent.session;
  if (focus?.level !== level) throw invalid(`no focus ${level}; pass --owner`);
  return focus;
}
