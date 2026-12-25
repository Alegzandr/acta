/**
 * `acta transcript` (ADR 0016). Claude Code reads transcripts and marks them
 * processed; the user alone adds, edits and deletes them.
 */
import path from "node:path";
import { type Agent, checkProject, idOf, projectOf } from "../core/agent/agent.ts";
import { parseOwner } from "../core/agent/session.ts";
import { transcripts } from "../core/agent/transcripts.ts";
import { type IsoDate, parseIsoDate } from "../core/date.ts";
import { invalid } from "../core/error.ts";
import { type Owner, ownerId, shortId } from "../core/model.ts";
import { addTranscript, editTranscript, transcript } from "../core/store/transcripts.ts";
import { moveToTrash } from "../core/store/trash.ts";
import { parsePastedTranscript, parseTranscriptFile } from "../core/transcript.ts";
import { agentHere, type Command, command, onlyTheUser, readFile, readStdin } from "./cli.ts";

const human = () =>
  onlyTheUser(
    "Adding, editing and deleting transcripts is for you to do, not Claude Code; Claude Code reads them and marks them processed.",
  );

function idArg(text = ""): number {
  const id = idOf("transcript", text);
  if (id === null) throw invalid("a transcript id looks like R-3");
  return id;
}

/** In this folder's project. */
function ownTranscript(agent: Agent, text: string | undefined): number {
  const id = idArg(text);
  checkProject(agent, transcript(agent.store, id).projectId, shortId("transcript", id));
  return id;
}

function day(text: string): IsoDate {
  const date = parseIsoDate(text.trim());
  if (!date) throw invalid("a date looks like 2026-11-28");
  return date;
}

const people = (text: string): number[] =>
  text
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => {
      const id = idOf("contact", name);
      if (id === null) throw invalid(`${name} is not a contact id (C-n)`);
      return id;
    });

function ownerArg(agent: Agent, text: string | undefined): Owner {
  projectOf(agent);
  const owner = text === undefined ? agent.session.focus : parseOwner(text);
  if (!owner) {
    throw invalid(
      text === undefined
        ? "no focus topic or epic here: pass --owner T-n, E-n or P-n"
        : "--owner takes T-n, E-n or P-n",
    );
  }
  return owner;
}

const PEOPLE = { type: "text", value: "C-1,C-4", about: "The contacts who were there" } as const;

export const TRANSCRIPT_COMMANDS: Record<string, Command> = {
  "transcript list": command({
    about: "The transcripts of a topic, an epic or a project (default: the focus)",
    args: "[id]",
    async run(cli, [id]) {
      cli.print(transcripts(await agentHere(cli), { id }));
    },
  }),
  "transcript read": command({
    about: "Read a transcript by lines",
    args: "<id>",
    options: { lines: { type: "text", value: "1-150", about: "Default: from the start" } },
    async run(cli, [id], { lines }) {
      cli.print(transcripts(await agentHere(cli), { id: shortId("transcript", idArg(id)), lines }));
    },
  }),
  "transcript processed": command({
    about: "Mark a transcript processed with what came out of it",
    args: "<id>",
    options: { outputs: { type: "text", value: "IDS", about: "T-12#14,Q-3,K-4,T-9 (none: nothing filed)" } },
    async run(cli, [id], { outputs = "" }) {
      cli.print(transcripts(await agentHere(cli), { id: shortId("transcript", idArg(id)), processed: outputs }));
    },
  }),
  "transcript add": command({
    about: "Add a transcript (you only): pasted text on stdin, or --file (.vtt, .srt, .txt, .md, .docx)",
    options: {
      owner: { type: "text", value: "ID", about: "T-n, E-n or P-n (default: the focus)" },
      date: { type: "text", value: "DATE", about: "Of the meeting, YYYY-MM-DD (default: today)" },
      participants: PEOPLE,
      title: { type: "flag", about: "The first line of stdin is the title (default: the file's name, or the date)" },
      file: { type: "text", value: "PATH", about: "Import this file instead of reading text from stdin" },
    },
    async run(cli, _, { owner: given, date, participants, title: withTitle, file }) {
      human();
      const agent = await agentHere(cli);
      const owner = ownerArg(agent, given);
      const metOn = date === undefined ? agent.session.today() : day(date);
      const contacts = people(participants ?? "");
      const input = withTitle || file === undefined ? await readStdin() : "";
      const [first = "", ...rest] = withTitle ? input.split("\n") : [];
      const parsed =
        file === undefined
          ? parsePastedTranscript(withTitle ? rest.join("\n") : input)
          : parseTranscriptFile(path.basename(file), readFile(file));
      const source = file === undefined ? "" : path.basename(file);
      const title = first.trim() || path.parse(source).name.trim() || `Meeting ${metOn}`;
      const { text, speakers } = parsed;
      const id = addTranscript(
        agent.store,
        { owner, title, metOn, participants: contacts, source, text },
        agent.session.author,
      );
      cli.print(`ok ${shortId("transcript", id)} · ${parsed.lines} lines · on ${ownerId(owner)} · not processed`);
      if (speakers.length > 0) cli.print(`speakers: ${speakers.slice(0, 8).join(", ")}`);
    },
  }),
  "transcript edit": command({
    about: "Change a transcript's title (from stdin), date or participants (you only)",
    args: "<id>",
    options: {
      title: { type: "flag", about: "Read the new title from stdin" },
      date: { type: "text", value: "DATE", about: 'YYYY-MM-DD, or "" to clear' },
      participants: PEOPLE,
    },
    async run(cli, [text], { title, date, participants }) {
      human();
      const agent = await agentHere(cli);
      const id = ownTranscript(agent, text);
      const patch = {
        ...(title && { title: (await readStdin()).trim() }),
        ...(date !== undefined && { metOn: date.trim() ? day(date) : null }),
        ...(participants !== undefined && { participants: people(participants) }),
      };
      editTranscript(agent.store, id, patch, agent.session.author);
      cli.print(`ok ${shortId("transcript", id)}`);
    },
  }),
  "transcript delete": command({
    about: "Move a transcript to the trash (you only)",
    args: "<id>",
    async run(cli, [text]) {
      human();
      const agent = await agentHere(cli);
      const id = ownTranscript(agent, text);
      moveToTrash(agent.store, { kind: "transcript", id }, agent.session.author);
      cli.print(`ok ${shortId("transcript", id)} · in the trash`);
    },
  }),
};
