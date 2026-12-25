/** The first fill (ADR 0020) as Claude Code and the user drive it: the tool, `acta fill` and `acta imports`. */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, expect, test } from "vitest";
import skill from "../../src/core/claude/skills/init/SKILL.md?raw";
import { FIRST } from "../fill-world.ts";
import { aside, ClaudeSession, Desk, quietDesk } from "./desk.ts";

quietDesk();

let desk: Desk;
let claude: ClaudeSession;
beforeEach(() => {
  desk = new Desk();
  claude = desk.session();
});

const put = (name: string, text: string) => {
  const file = path.join(desk.repo.dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const link = () => desk.run(["link", "--keep-auto-memory"]);
const codeIn = (text: string) => /^code (.+)$/m.exec(text)?.[1] ?? "";

/** A dry run within its budget. */
async function dry(outline: string, batch?: string): Promise<{ text: string; code: string }> {
  const text = await claude.call("fill", { outline, ...(batch && { batch }) });
  expect(text).not.toMatch(/^refused/);
  expect([...text].length).toBeLessThanOrEqual(1_200);
  expect(codeIn(text), text).not.toBe("");
  return { text, code: codeIn(text) };
}

async function confirm(code: string): Promise<string> {
  const text = await claude.call("fill", { confirm: code });
  expect(text).toMatch(/^ok I-/);
  expect([...text].length).toBeLessThanOrEqual(320);
  return text;
}

const fill = async (outline: string, batch?: string) => confirm((await dry(outline, batch)).code);

test("an unlinked folder becomes a project, and the session its own", async () => {
  put("docs/storage.md", "# Storage\n\nWrites survive a power cut.\n");
  put("CONTRIBUTING.md", "Run clippy.\n");
  const far = path.join(path.dirname(aside("x", "")), "faraway");
  fs.mkdirSync(far);
  await desk.run(["link", far, "--keep-auto-memory"]);
  expect(await claude.call("brief")).toMatch(/^refused: .*not linked/);

  const { text, code } = await dry(FIRST);
  expect(text).toContain("1 project (new, links this folder)");
  expect(text, "nothing of the other project").not.toContain("faraway");
  expect(await claude.call("brief"), "a dry run links nothing").toMatch(/^refused/);
  const settings = path.join(desk.repo.dir, ".claude", "settings.local.json");
  expect(fs.existsSync(settings)).toBe(false);

  expect(await confirm(code)).toContain("P-2 linked");
  expect(JSON.parse(fs.readFileSync(settings, "utf8"))).toMatchObject({ autoMemoryEnabled: false });
  // The same server is bound to the new project now, for every tool, and presence starts for it.
  expect(await claude.call("brief")).toContain("Harbour");
  expect(await claude.call("find", { query: "encrypted" })).toContain("Encrypted database");
  expect(await claude.call("kb_read", { id: "K-1" })).toContain("Writes survive a power cut.");
  expect(await desk.run(["sessions"])).toContain("1 running");

  // No second project from here, and the code is spent.
  expect(codeIn(await claude.call("fill", { outline: 'project "Second" · link\nepic "One"\n' }))).toBe("");
  expect(await claude.call("fill", { confirm: code })).toMatch(/^refused: .*dry run/s);
});

test("another agent fills it too, and leaves Claude Code's settings alone", async () => {
  const as = async (agent: string, args: object) => {
    const session = new ClaudeSession(desk.cli, { ACTA_AGENT: agent }, desk.repo.dir);
    const { result } = await session.rpc("tools/call", { name: "fill", arguments: args, _meta: { sessionId: "c1" } });
    return (result as { content: { text: string }[] }).content[0]?.text ?? "";
  };
  // Gemini's server runs in the plugin's folder: without its session's, there is nothing to link.
  expect(await as("gemini", { outline: FIRST })).toContain("folder is not known");

  put("docs/storage.md", "# Storage\n");
  const codex = new ClaudeSession(desk.cli, { ACTA_AGENT: "codex" }, desk.repo.dir);
  const code = codeIn(await codex.call("fill", { outline: FIRST }));
  expect(await codex.call("fill", { confirm: code })).toContain("P-1 linked");
  expect(fs.existsSync(path.join(desk.repo.dir, ".claude"))).toBe(false);
  expect(await codex.call("brief")).toContain("Harbour");
});

const docks = (from: number, to: number, under: string) =>
  under +
  Array.from(
    { length: to - from },
    (_, i) =>
      `  topic "Dock number ${from + i}" · planned [csv:${from + i}]\n    > Row ${from + i} of Alexandre's list.\n`,
  ).join("");

test("a large source is written in parts of one import, by more than one session", async () => {
  await link();
  expect(await fill(docks(0, 100, 'epic "Docks" [csv:docks]\n'))).toMatch(/I-1 part 1.*T-1\.\.T-100/);
  claude = desk.session("s2");
  expect(await fill(docks(100, 180, "epic = [csv:docks]\n"), "I-1")).toMatch(/I-1 part 2.*T-101\.\.T-180/);
  expect(await claude.call("brief", { id: "T-180" })).toMatch(/Dock number 179[\s\S]*E-1|E-1[\s\S]*Dock number 179/);
  // One import, one snapshot.
  expect((await desk.run(["snapshot", "list"])).match(/-import\.db/g)).toHaveLength(1);
  expect(await claude.call("fill", { outline: docks(200, 360, "epic = [csv:docks]\n"), batch: "I-1" })).toMatch(
    /^refused: .*150/s,
  );
});

test("a second run keeps what the user edited", async () => {
  await link();
  const outline = (status: string) =>
    ["lights", "gates"].map((name, i) => `topic "Dock ${name}" · ${status} [csv:${i + 1}]\n`).join("");
  await fill(outline("planned"));
  await desk.run(["update", "T-1", "--status", "blocked"]);
  const { text, code } = await dry(outline("done"));
  expect(text).toContain("re-run of I-1");
  expect(text).toContain("1 field kept");
  expect(await confirm(code)).toContain("1 updated");
  expect(await claude.call("brief", { id: "T-1" })).toContain("blocked");
  expect(await claude.call("brief", { id: "T-2" })).toContain("done");
  expect(await claude.call("brief", { id: "T-3" })).toMatch(/^refused/);
  expect(codeIn(await claude.call("fill", { outline: outline("done") })), "nothing left to write").toBe("");
});

test("a code goes stale when the store changes, and only its own session has it", async () => {
  await link();
  await fill('topic "Dock lights" [csv:1]\n');
  const { code } = await dry('topic "Dock lights at night" · active [csv:1]\n');
  await desk.run(["update", "T-1", "--status", "done"]);
  const again = await claude.call("fill", { confirm: code });
  expect(again).toMatch(/^refused: .*changed/s);
  expect(await claude.call("brief", { id: "T-1" })).not.toContain("at night");
  // It came with the new dry run and its own code.
  expect(codeIn(again)).not.toBe(code);
  await confirm(codeIn(again));
  expect(await claude.call("brief", { id: "T-1" })).toMatch(/at night/);
  const other = await dry('topic "Dock gates" [csv:2]\n');
  expect(await desk.session("s2").call("fill", { confirm: other.code })).toMatch(/^refused/);
});

test("the user fills from a file", async () => {
  const outline = (text: string) => ["fill", "--file", aside("outline.txt", text)];
  const first = outline('project "Harbour" · link\ntopic "Dock lights"\n');
  expect(await desk.run(first, { input: "y\n" })).toMatch(/^exit 1\n.*--yes/);
  // Claude Code has its own way in, --yes or not.
  expect(await desk.run([...first, "--yes"], { env: { CLAUDECODE: "1" } })).toMatch(/^exit 1\n.*\/acta:init/);
  expect(await desk.run(["brief"])).toMatch(/^exit 1/);

  const out = await desk.run([...first, "--yes"]);
  for (const said of ["dry run", "ok I-1 part 1", "P-1 linked"]) expect(out).toContain(said);
  expect(await desk.run(["brief"])).toContain("Harbour");
  // A line to settle first is a failure, for the script that ran it. Nothing to write is not one.
  expect(await desk.run([...outline('topic "Dock gates" · report Nobody\n'), "--yes"])).toMatch(
    /^exit 1\n[\s\S]*no code: settle line 1/,
  );
  expect(await desk.run([...outline('topic "Dock lights"\n'), "--yes"])).toMatch(/^(?!exit)[\s\S]*nothing to write/);
});

test("the user undoes an import", async () => {
  expect(await desk.run(["imports"])).toBe("no imports yet");
  await fill('project "Harbour" · link\ntopic "Dock lights" · planned [csv:1]\n');
  await fill('topic "Dock lights" · done [csv:1]\ntopic "Dock gates" [csv:2]\n');
  const settings = path.join(desk.repo.dir, ".claude", "settings.local.json");
  expect(fs.existsSync(settings)).toBe(true);
  const list = (await desk.run(["imports"])).split("\n");
  expect(list).toHaveLength(2);
  expect(list[0]).toMatch(/^I-2 · .* · P-1 Harbour · csv · 1 created, 1 updated$/);

  // Not Claude Code's, neither the list nor the undo, --yes or not.
  for (const argv of [["imports"], ["imports", "undo", "I-2", "--yes"]]) {
    expect(await desk.run(argv, { env: { CLAUDECODE: "1" } })).toMatch(/^exit 1\n.*not Claude Code/);
  }
  const undo = (id: string, ...more: string[]) => desk.run(["imports", "undo", id, ...more], { input: "y\n" });
  expect(await undo("I-2")).toMatch(/^exit 1\n[\s\S]*--yes/);
  expect(await undo("I-1", "--yes")).toMatch(/^exit 1\n.*undo I-2 first/);
  expect(await undo("I-9", "--yes")).toMatch(/^exit 1\n.*I-9/);
  expect(await undo("P-1", "--yes")).toMatch(/^exit 1\n.*such as I-3/);

  expect(await undo("I-2", "--yes")).toBe(
    "1 record goes to the trash.\n1 value goes back to what it was before the import.\nok I-2 undone",
  );
  // The session that wrote it reads the old value.
  expect(await claude.call("brief", { id: "T-1" })).toContain("planned");
  expect(await claude.call("brief", { id: "T-2" })).toMatch(/^refused/);

  await claude.call("update", { id: "T-1", status: "blocked" });
  const out = await undo("I-1", "--yes");
  for (const said of [
    "\n1 of the import's records was changed since it was written.\n",
    "The project P-1 Harbour goes to the trash",
    "2 records go to the trash.",
    " is no longer linked to this project.",
    "Acta's settings for Claude Code are removed from it.",
  ]) {
    expect(out).toContain(said);
  }
  expect(out).toMatch(/ok I-1 undone$/);
  expect(fs.existsSync(settings)).toBe(false);
  expect(await desk.run(["brief"]), "not linked any more").toMatch(/^exit 1/);
  expect((await desk.run(["imports"])).match(/ · undone 20/g)).toHaveLength(2);
  expect(await undo("I-1", "--yes")).toMatch(/^exit 1\n.*already undone/);
});

test("the example of the skill is accepted whole", async () => {
  const example = /```text\r?\n([\s\S]*?)```/.exec(skill)?.[1] ?? "";
  put("docs/storage.md", "Writes survive.\n");
  put("CONTRIBUTING.md", "Run clippy.\n");
  const { text, code } = await dry(example);
  expect(text).not.toContain("\nline ");
  expect(await confirm(code)).toContain("P-1 linked");
});
