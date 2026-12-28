/** The tools as commands, for the user, scripts, and a session without the MCP server. */
import { projectOf, word } from "../core/agent/agent.ts";
import { ARGS, type Args } from "../core/agent/args.ts";
import { brief } from "../core/agent/brief.ts";
import { create } from "../core/agent/create.ts";
import { readAttachment } from "../core/agent/files.ts";
import { find, findJson } from "../core/agent/find.ts";
import { briefJson, createJson, entriesJson, logJson, recordJson, sessionsJson } from "../core/agent/json.ts";
import { logEntry, readEntries } from "../core/agent/timeline.ts";
import { sessionsText } from "../core/agent/tracker.ts";
import { update } from "../core/agent/update.ts";
import { invalid } from "../core/error.ts";
import { isAgent } from "../core/model.ts";
import {
  agentHere,
  author,
  type Command,
  command,
  FILE,
  JSON_OUT,
  jsonAllowed,
  jsonObject,
  readStdin,
  readText,
  readTextFile,
} from "./cli.ts";
import { fileReaders } from "./readers.ts";

/** What the user writes, as one JSON object on stdin: never an argument. */
const TEXT_FIELDS = ["title", "description", "state", "answer", "asked_to", "report_to"] as const;
type TextFields = Partial<Record<(typeof TEXT_FIELDS)[number], string>>;

function textFields(text: string, option: string): TextFields {
  const given = jsonObject(text, `${option} takes one JSON object`);
  for (const [name, value] of Object.entries(given)) {
    if (!(TEXT_FIELDS as readonly string[]).includes(name)) throw invalid(`${option}: unknown field ${name}`);
    if (value !== null && typeof value !== "string") throw invalid(`${option}: ${name} must be text`);
  }
  return Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null));
}

export const RECORD_COMMANDS: Record<string, Command> = {
  brief: command({
    about: "Where things stand: the focus topic, an epic or the project",
    args: "[id]",
    options: { focus: { type: "flag", about: "Make ID the focus of this folder and branch" }, ...JSON_OUT },
    async run(cli, [id], { focus, json }) {
      const args = { id, focus };
      const asJson = jsonAllowed(json, "brief");
      const agent = await agentHere(cli);
      cli.print(asJson ? briefJson(agent, args) : brief(agent, args));
    },
  }),
  entries: command({
    about: "A topic's timeline, newest first",
    options: {
      topic: { type: "text", value: "T-n", about: "Default: the focus" },
      type: { type: "text", value: "TYPE", about: "progress, decision or discussion" },
      before: { type: "int", value: "N", about: "Older than this entry number" },
      limit: { type: "int", value: "N", about: "Default 5, max 20" },
      id: { type: "text", value: "T-n#m", about: "One entry in full" },
      ...JSON_OUT,
    },
    async run(cli, _, { json, ...args }) {
      const asJson = jsonAllowed(json, "entries");
      const agent = await agentHere(cli);
      cli.print(asJson ? entriesJson(agent, args) : readEntries(agent, args));
    },
  }),
  log: command({
    about: "Append a timeline entry: progress, decision or discussion (text on stdin or --file)",
    args: "<type>",
    options: {
      topic: { type: "text", value: "T-n", about: "Default: the focus" },
      status: { type: "text", value: "STATUS", about: "Also set the topic's status" },
      "state-file": { type: "text", value: "PATH", about: "Also replace the topic's state with this file's content" },
      ...JSON_OUT,
      ...FILE,
    },
    async run(cli, [type = ""], { topic, status, "state-file": stateFile, json, file }) {
      const state = stateFile === undefined ? undefined : readTextFile(stateFile, "the state file");
      const args = { type, topic, status, state, text: await readText(file) };
      const agent = await agentHere(cli);
      cli.print(json ? logJson(agent, args) : logEntry(agent, args).ack);
    },
  }),
  update: command({
    about: "Change a topic, epic, note, question or contact",
    args: "<id>",
    options: {
      status: {
        type: "text",
        value: "STATUS",
        about: "As in log; a note: open or dismissed; a question: open, answered or dropped",
      },
      epic: { type: "text", value: "E-n", about: "A topic's epic, or none" },
      due: { type: "text", value: "DATE", about: 'YYYY-MM-DD, or "" to clear' },
      priority: { type: "text", value: "LEVEL", about: "A topic's: critical, high, medium, low or none" },
      "log-decision": { type: "flag", about: "A question answered on a topic: also log the answer as a decision" },
      reported: { type: "text", value: "BOOL", about: "Reported to its contact: true or false" },
      level: { type: "text", value: "LEVEL", about: "A contact's: all, P-n or E-n" },
      field: {
        type: "text",
        value: "NAME",
        about: `Read this field from stdin or --file: ${TEXT_FIELDS.join(", ")}, or json (an object with those names)`,
      },
      json: { type: "flag", about: "Print the record's fields as JSON" },
      ...FILE,
    },
    async run(
      cli,
      [id = ""],
      { status, epic, due, priority, "log-decision": decision, reported, level, field, json, file },
    ) {
      if (reported !== undefined && reported !== "true" && reported !== "false") {
        throw invalid("--reported is true or false");
      }
      let fields: TextFields = {};
      if (field !== undefined) {
        const name = TEXT_FIELDS.find((f) => f === field);
        if (!name && field !== "json") throw invalid(`--field must be ${TEXT_FIELDS.join(", ")} or json`);
        const value = (await readText(file)).trimEnd();
        fields = name ? { [name]: value } : textFields(value, "--field json");
      }
      const agent = await agentHere(cli);
      const ack = update(agent, {
        ...{ id, status, epic, due, priority, level, ...fields },
        reported: reported === undefined ? undefined : reported === "true",
        log_decision: decision || undefined,
      });
      cli.print(json ? recordJson(agent, id) : ack);
    },
  }),
  find: command({
    about: "Find records by a query or by filters",
    options: {
      query: { type: "flag", about: "Read the query from stdin" },
      kind: { type: "text", value: "KIND", about: "topic, epic, note, entry, question or contact" },
      status: { type: "text", value: "STATUS", about: "A status, or open (default), closed, all" },
      epic: { type: "text", value: "E-n", about: "In this epic" },
      due: { type: "text", value: "WHEN", about: "overdue, or week: due before today, or within 7 days" },
      person: { type: "text", value: "-", about: "Read a person's name from stdin: everything open that names them" },
      limit: { type: "int", value: "N", about: "Default 8, max 20" },
      cursor: { type: "int", value: "N", about: "The next page" },
      ...JSON_OUT,
    },
    async run(cli, _, { query, person, json, ...filters }) {
      if (person !== undefined && person !== "-") throw invalid("a person is read from stdin: --person -");
      if (query && person) throw invalid("--query and --person both read stdin; use one");
      const asJson = jsonAllowed(json, "find");
      const text = query || person ? (await readStdin()).trim() : undefined;
      const args = { ...filters, ...(person ? { person: text } : { query: text }) };
      const agent = await agentHere(cli);
      cli.print(asJson ? findJson(agent, args) : find(agent, args));
    },
  }),
  create: command({
    about:
      "Create a topic, epic, note, question or contact (the first line of stdin is the title, the rest the description), file notes into a topic (entry), dismiss notes, or apply a triage plan (plan: the create parameters as JSON)",
    args: "<kind>",
    options: {
      epic: { type: "text", value: "E-n", about: "Of a new topic" },
      topic: { type: "text", value: "T-n", about: "For entry" },
      due: { type: "text", value: "DATE", about: "Due date, or a question's answer date: YYYY-MM-DD" },
      priority: { type: "text", value: "LEVEL", about: "Of a new topic: critical, high, medium or low" },
      owner: { type: "text", value: "ID", about: "A question's: T-n, E-n or P-n (default: the focus)" },
      level: { type: "text", value: "LEVEL", about: "A contact's: all, P-n or E-n (default: the project)" },
      "from-notes": {
        type: "text",
        list: true,
        value: "N-1,N-2",
        about: "Notes to file into the new item, or to dismiss",
      },
      json: { type: "flag", about: "Stdin is one JSON object with the item's fields instead of text" },
      "json-output": { type: "flag", about: "Structured output: the ids created" },
      ...FILE,
    },
    async run(cli, [kind = ""], { json, "json-output": jsonOutput, file, "from-notes": notes, ...given }) {
      const fromNotes = notes === undefined ? undefined : notes.split(",");
      const args = await createArgs(kind, { ...given, from_notes: fromNotes }, json, () => readText(file));
      const agent = await agentHere(cli);
      cli.print(jsonOutput ? createJson(agent, args) : create(agent, args));
    },
  }),
  attachment: command({
    about: "Read an attached file (A-n): its text, a PDF's text, or what an image is",
    args: "<id>",
    options: {
      lines: { type: "text", value: "40-80", about: "Of a text" },
      pages: { type: "text", value: "3-5", about: "Of a PDF" },
      size: { type: "text", value: "full", about: "Of an image: 1568 pixels" },
    },
    async run(cli, [id = ""], options) {
      const { text, image } = await readAttachment(await agentHere(cli), { id, ...options }, fileReaders);
      cli.print(text);
      if (image) cli.print("The image itself reaches Claude through the attachment tool of Acta's MCP server.");
    },
  }),
  sessions: command({
    about: "The Claude Code sessions running now in linked folders, and what they do",
    options: JSON_OUT,
    async run(cli, _, { json }) {
      if (jsonAllowed(json, "sessions")) return cli.print(sessionsJson(cli.store()));
      const projectId = isAgent(author()) ? projectOf(await agentHere(cli)) : null;
      cli.print(sessionsText(cli.store(), projectId));
    },
  }),
};

type Item = NonNullable<Args["create"]["items"]>[number];

async function createArgs(
  kind: string,
  options: Omit<Item, "kind">,
  json: boolean,
  text: () => Promise<string>,
): Promise<Args["create"]> {
  switch (word(kind)) {
    case "plan":
      return ARGS.create.read(jsonObject(await text(), "create plan takes the create parameters as JSON"), "");
    case "dismiss":
      if (!options.from_notes) throw invalid("dismiss needs --from-notes N-1,N-2");
      return { dismiss: options.from_notes };
    case "entry":
      // Its text is the notes' own.
      return { items: [{ kind, topic: options.topic, from_notes: options.from_notes }] };
  }
  const given = (await text()).trim();
  let fields: TextFields;
  if (json) fields = textFields(given, "--json");
  // A question or a contact is all of its text.
  else if (["question", "contact"].includes(word(kind) ?? "")) fields = { title: given };
  else {
    const [title = "", ...rest] = given.split("\n");
    fields = { title: title.trim(), description: rest.join("\n").trim() || undefined };
  }
  return { items: [{ kind, ...options, title: "", ...fields }] };
}
