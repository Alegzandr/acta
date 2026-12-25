import { expect, test } from "vitest";
import { OutlineError, type OutlineLine, parseOutline, titleOf } from "../../src/core/agent/fill/parse.ts";
import { suspiciousLines } from "../../src/core/agent/fill/secrets.ts";

function problems(outline: string) {
  try {
    parseOutline(outline);
  } catch (error) {
    if (error instanceof OutlineError) return error.problems;
    throw error;
  }
  throw new Error(`nothing is wrong with: ${outline}`);
}

/** The only problem of an outline. */
function one(outline: string): string {
  const all = problems(outline);
  expect(all, outline).toHaveLength(1);
  return all[0]?.text ?? "";
}

const EXAMPLE = `project "Harbour" · link
contact "Marie Dubois" · Head of legal, Acme [csv:12]
epic "Storage" · due 2027-01-15 [notes:storage]
  > Encrypted local storage, snapshots and backups.
  topic "Encrypted database" · active · report Marie Dubois [todo:TODO.md:4]
    > Choose the cipher and where the key lives.
    state: SQLCipher works on Windows; key in Credential Manager. Next: WAL test.
    question "May backups leave the EU?" · asked Marie Dubois · due 2027-01-10
    entry decision 2026-10-02: Raw 32-byte key, no KDF (from notes.md, Alexandre)
  topic "Snapshots" · planned [gh#14]
  doc "Storage requirements" · file docs/storage.md
    summary: What storage must guarantee; read before changing the storage layer.
topic "Release checklist" · draft [todo:RELEASING.md:40]
note "Ask Alexandre about the logo" [notes.md:3]
memory project "Clippy runs with -D warnings" [file:CONTRIBUTING.md]
  summary: CI fails on any clippy warning; run it before proposing a commit.
  > The CI job runs cargo clippy --workspace --all-targets -- -D warnings.
`;

test("the example of ADR 0020 parses", () => {
  const lines = parseOutline(EXAMPLE);
  expect(lines).toHaveLength(11);
  const at = (i: number) => lines[i] as OutlineLine;
  expect(at(0).link).toEqual({ keepMemory: false });
  expect(at(1)).toMatchObject({ job: "Head of legal", company: "Acme", key: "csv:12" });
  expect(at(3)).toMatchObject({ parent: 2, status: "active", person: "Marie Dubois", key: "todo:TODO.md:4" });
  expect(at(3).state).toMatch(/WAL test\.$/);
  expect(at(4).parent).toBe(3);
  expect(at(5).entry).toEqual({ type: "decision", date: "2026-10-02" });
  expect(titleOf(at(5))).toMatch(/\(from notes\.md, Alexandre\)$/);
  expect(at(7).file).toBe("docs/storage.md");
  expect(at(10).level).toBe("project");
  expect(at(10).body).toContain("--workspace");
});

test("references and what settles a memory", () => {
  const nested =
    'epic = e-5 [gh#1]\n  topic = [gh#2]\n    memory "A" · keep · supersedes K-4, K-5\n      summary: s\n      > b';
  expect(problems(`${nested}\nproject "x"`)[0]?.text).toContain("first line");
  const [epic, topic, memory] = parseOutline(nested);
  expect(epic?.head).toEqual({ type: "id", id: 5 });
  expect(topic).toMatchObject({ head: { type: "key" }, key: "gh#2" });
  expect(memory).toMatchObject({ keep: true, supersedes: [4, 5] });
  const [note] = parseOutline('note "a \\"b\\" c"');
  expect(titleOf(note as OutlineLine)).toBe('a "b" c');
});

test.each([
  ['feature "b"', "unknown kind"],
  ["topic a", "double quotes"],
  ['topic "a', "closing quote"],
  ['topic ""', "empty"],
  ['topic "a" active', "properties"],
  ['topic "a" · someday', "no property"],
  ['topic "a" · active · done', "twice"],
  ['topic "a" · due 2027-13-01', "not a date"],
  ['topic "a" · due tomorrow', "not a date"],
  ['topic "a" · report', "no property"],
  ['note "a" · due 2027-01-01', "no property"],
  ['epic "a"\n  epic "b"', "top level"],
  ['question "a"', "under a topic or an epic"],
  ['epic "a"\n  entry progress 2026-01-01: x', "under a topic"],
  ['topic "a"\n  entry system 2026-01-01: x', "an entry is"],
  ['topic "a"\n  entry progress 2026-01-01 x', "an entry is"],
  ['topic "a"\n  entry progress 2026-01-01:', "an entry is"],
  ['topic "a"\n   > x', "two spaces"],
  ['topic "a"\n\t> x', "tabs"],
  ['topic "a"\n> x', "right under"],
  ['topic "a"\n    topic "b"', "more than one level"],
  ['topic "a"\n  summary: x', "takes no"],
  ["topic = T-3\n  > x", "takes no"],
  ['topic "a"\n  state: x\n  state: y', "twice"],
  ['topic "a"\n  state:', "empty"],
  ["project = P-3 [x]", "cannot be adopted"],
  ["project = [x]", "cannot be adopted"],
  ["topic = E-3 [x]", "T-n"],
  ["topic =", "id or a [key]"],
  ['topic "a" []', "empty key"],
  ['topic "a" [~x]', "cannot start"],
  ['topic "a" [x]\ntopic "b" [x]', "line 1"],
  ['memory "a"\n  > b', "summary"],
  ['memory "a"\n  summary: b', "text is missing"],
  ['memory "a" · file x.md\n  summary: b\n  > c', "no property"],
  ['doc "a" · file x.md\n  summary: b\n  > c', "not both"],
  ['doc "a" · secrets checked\n  summary: b\n  > c', "goes with file"],
  ['memory "a" · supersedes T-4\n  summary: b\n  > c', "K ids"],
  ['project "a" · link forever', "keep-memory"],
  ["", "empty"],
])("refused: %j", (outline, text) => {
  expect(one(outline)).toContain(text);
});

test("a problem names its line, once for all that is under it", () => {
  expect(problems('topic "a"\nfeature "b"')[0]?.line).toBe(2);
  expect(problems('epik "a"\n  > x\n  topic "b"\n    state: y')).toHaveLength(1);
});

test.each([
  [120, 'topic "X"'],
  [1_500, 'note "X"'],
  [80, 'contact "X"'],
  [80, 'contact "Marie" · X'],
  [300, 'topic "t"\n  question "X"'],
  [1_500, 'topic "t"\n  entry progress 2026-01-01: X'],
  [2_000, 'topic "t"\n  > X'],
  [600, 'topic "t"\n  state: X'],
  [120, 'memory "t"\n  summary: X\n  > b'],
  [800, 'memory "t"\n  summary: s\n  > X'],
  [16_000, 'doc "t"\n  summary: s\n  > X'],
  [60, 'topic "t" [X]'],
])("a limit of %i holds at its edge: %j", (max, line) => {
  parseOutline(line.replace("X", "a".repeat(max)));
  expect(one(line.replace("X", "a".repeat(max + 1)))).toContain(String(max));
});

test("the limits of a call", () => {
  parseOutline('topic "t"\n'.repeat(150));
  expect(one('topic "t"\n'.repeat(151))).toContain("150");
  expect(one("a".repeat(24_001))).toContain("24000");
});

// ---- lines that look like secrets ----

test("what looks like a secret is flagged by its line", () => {
  const text = [
    "# Setup",
    "password=hunter2",
    'DB_PASSWORD = "x"',
    "export TOKEN='abc'",
    "client_secret=1",
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    "postgres://app:s3cr3t@db.local/acta",
    "the key is 9f86d081884c7d659a2feaa0c55ad015",
    "token: a8Bf02kdL1",
    "use ghp_abcdefghijklmnop1234",
  ].join("\n");
  expect(suspiciousLines(text)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test.each([
  "The password is kept in the system keychain.",
  "Passwords: at least twelve characters.",
  "if token == expected { }",
  "See https://example.org/docs/key and docs/decisions/0003-storage-and-key-handling.md",
  "The key lives in Credential Manager; see 2026-10-02.",
  "The commit 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b fixed it.",
  "contact alexandre@example.org",
  "password=",
])("prose is not: %s", (line) => {
  expect(suspiciousLines(line)).toEqual([]);
});
