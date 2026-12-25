/**
 * `acta fill` and `acta imports` (ADR 0020, 4): an outline written from a file,
 * the imports there are, and the undo of the newest one of a project. The
 * user's only: Claude Code has the `fill` tool, where the conversation is the
 * consent, and undoes nothing.
 */
import { Desk } from "../core/agent/fill/desk.ts";
import { MAX_OUTLINE } from "../core/agent/fill/parse.ts";
import { oneLine, plural } from "../core/agent/render.ts";
import { ifThere, invalid } from "../core/error.ts";
import {
  type Import,
  type ImportCounts,
  importCounts,
  importId,
  importSources,
  parseImportId,
  shortId,
} from "../core/model.ts";
import { imports } from "../core/store/imports.ts";
import { undoImport, undoPreview } from "../core/store/imports-settings.ts";
import { blockedReason, type UndoPreview } from "../core/store/imports-undo.ts";
import { project } from "../core/store/records.ts";
import type { Store } from "../core/store/store.ts";
import { agentHere, author, type Cli, type Command, command, confirmed, onlyTheUser, readTextFile } from "./cli.ts";

/** Imports listed without `--all`. */
const LISTED = 20;

/** Stored text on a terminal: no control characters, which could rewrite the numbers the person is about to agree to. */
const printable = (text: string) => oneLine(text).replace(/\p{Cc}/gu, "");

/** `2026-12-16 14:05 UTC`. */
const stamp = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const total = (counts: ImportCounts) => Object.values(counts).reduce((sum, n) => sum + n, 0);

function lineOf(store: Store, one: Import): string {
  const { id, projectId, parts, createdAt, undoneAt } = one;
  const of = ifThere(() => project(store, projectId));
  const name = shortId("project", projectId);
  return [
    importId(id),
    stamp(createdAt),
    of ? `${name} ${printable(of.title)}` : `${name} in the trash`,
    printable(importSources(one).join(", ")),
    `${total(importCounts(one, "created"))} created, ${total(importCounts(one, "updated"))} updated`,
    ...(parts.length > 1 ? [`${parts.length} parts`] : []),
    ...(undoneAt === null ? [] : [`undone ${stamp(undoneAt)}`]),
  ].join(" · ");
}

/** What the undo does, a line for each fact, as the app's dialog says it. */
function factsOf({ project, records, added, edited, values, valuesKept, contactsKept, link }: UndoPreview): string {
  const counted = (n: number, one: string, many: string) => (n === 0 ? [] : [plural(n, one, many)]);
  const facts = [
    ...(project
      ? [
          `The project ${shortId("project", project.id)} ${printable(project.title)} goes to the trash, with everything in it.`,
        ]
      : []),
    ...counted(records, "record goes to the trash", "records go to the trash").map(
      (text) => `${text}${added > 0 ? `, ${added} of them added since the import` : ""}.`,
    ),
    ...counted(
      edited,
      "of the import's records was changed since it was written.",
      "of the import's records were changed since they were written.",
    ),
    ...counted(
      values,
      "value goes back to what it was before the import.",
      "values go back to what they were before the import.",
    ),
    ...counted(valuesKept, "value stays: it was changed since.", "values stay: they were changed since."),
    ...counted(contactsKept, "contact stays: it is named elsewhere.", "contacts stay: they are named elsewhere."),
  ];
  if (link) {
    if (link.unlinked) facts.push(`${printable(link.path)} is no longer linked to this project.`);
    if (link.shared) facts.push("It stays linked elsewhere in Acta, with its settings.");
    else if (link.unreachable) {
      facts.push("The folder's settings for Claude Code cannot be reached now; it keeps them.");
    } else if (link.settings > 0) facts.push("Acta's settings for Claude Code are removed from it.");
    facts.push(
      ...counted(link.settingsKept, "setting stays: it was changed since.", "settings stay: they were changed since."),
    );
  }
  return facts.join("\n") || "Nothing of it is left to take back; it is marked undone.";
}

async function undo(cli: Cli, given: string, yes: boolean): Promise<void> {
  const id = parseImportId(given);
  if (id === null) throw invalid("undo takes an import id such as I-3");
  const store = cli.store();
  const preview = await undoPreview(store, id);
  if (preview.blocked) throw invalid(blockedReason(id, preview.blocked));
  cli.print(factsOf(preview));
  if (!(await confirmed(`Undo import ${importId(id)}?`, { yes, what: "undo" }))) return cli.print("nothing undone");
  const done = await undoImport(store, { id, expected: preview }, author());
  if (!done.undone) {
    const { blocked } = done.preview;
    const now = blocked ? blockedReason(id, blocked) : factsOf(done.preview);
    throw invalid(`nothing undone: this changed meanwhile. Now:\n${now}\nRun it again to undo.`);
  }
  const left = done.settingsLeft ? "; the folder could not be reached: it keeps Acta's settings for Claude Code" : "";
  cli.print(`ok ${importId(id)} undone${left}`);
}

const YES = (what: string) => ({ yes: { type: "flag", about: `${what} without asking` } }) as const;

export const IMPORT_COMMANDS: Record<string, Command> = {
  fill: command({
    about: "Fill a project from an outline file (the format of /acta:init): shows what it would write, then asks",
    options: { file: { type: "text", value: "OUTLINE", about: "The outline" }, ...YES("Write") },
    async run(cli, _, { file, yes }) {
      onlyTheUser("Fill is for you to run, not Claude Code: it has /acta:init.");
      if (file === undefined) throw invalid("pass the outline with --file");
      if (!yes && !process.stdin.isTTY) throw invalid("no terminal to ask on; pass --yes to write without asking");
      // No more of it than says that it is too long.
      const outline = readTextFile(file, "the outline").slice(0, MAX_OUTLINE * 2 + 2);
      const agent = await agentHere(cli);
      const desk = new Desk();
      const { text, isRefused, isBlocked, code } = await desk.call(agent, { outline });
      // What must be settled first is a failure, for a script too; nothing to write is not.
      if (isRefused || isBlocked) throw invalid(text);
      cli.print(text);
      if (code === null) return;
      if (!(await confirmed("Write this?", { yes, what: "write" }))) return cli.print("nothing written");
      const written = await desk.call(agent, { confirm: code });
      if (written.isRefused) throw invalid(written.text);
      cli.print(written.text);
    },
  }),
  imports: command({
    about: "The imports by Claude Code, newest first",
    options: { all: { type: "flag", about: "List every one of them" } },
    run(cli, _, { all }) {
      onlyTheUser("Imports are for you to list and undo, not Claude Code.");
      const store = cli.store();
      const found = imports(store, null);
      const shown = all ? found : found.slice(0, LISTED);
      const older = found.length - shown.length;
      cli.print(
        [
          ...shown.map((one) => lineOf(store, one)),
          ...(older > 0 ? [`+${older} older; --all lists them`] : []),
          ...(found.length === 0 ? ["no imports yet"] : []),
        ].join("\n"),
      );
    },
  }),
  "imports undo": command({
    about:
      "Take back a project's newest import: its records go to the trash, the values it changed go back, its folder is unlinked",
    args: "<I-n>",
    options: YES("Undo"),
    async run(cli, [id = ""], { yes }) {
      onlyTheUser("Imports are for you to list and undo, not Claude Code.");
      await undo(cli, id, yes);
    },
  }),
};
