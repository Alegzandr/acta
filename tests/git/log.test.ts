import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { type GraphRow, LaneBuilder, lanesOf } from "../../src/core/git/graph.ts";
import { headOid } from "../../src/core/git/info.ts";
import { type Commit, findCommit, type LogQuery, logPage, matching, PAGE_SIZE, refs } from "../../src/core/git/log.ts";
import { commitDetails, openRepo } from "../../src/core/git/repo.ts";
import { T0, TestRepo, untouched } from "./repo.ts";

async function allCommits(r: TestRepo, query: LogQuery = {}): Promise<Commit[]> {
  const repo = await openRepo(r.dir);
  const all: Commit[] = [];
  for (;;) {
    const page = await untouched(r.dir, () => logPage(repo, query, all.length));
    all.push(...page.commits);
    if (!page.more) return all;
  }
}

const rowsOf = (commits: Commit[], head: string | null): GraphRow[] => {
  const lanes = new LaneBuilder(head);
  return commits.map((commit) => lanes.push(commit.id, commit.parents));
};

const lanes = (row: GraphRow | undefined, ...parts: string[]) =>
  [...new Set(row?.lines.filter(({ part }) => parts.includes(part)).map(({ lane }) => lane))].sort();
const subjects = (commits: Commit[]) => commits.map((commit) => commit.subject);

/** What leaves a row's bottom edge enters the next one's top. */
function expectContinuous(rows: GraphRow[]) {
  expect(lanes(rows[0], "through", "in")).toEqual([]);
  rows.forEach((row, i) => {
    expect(lanes(row, "through", "out"), `row ${i}`).toEqual(lanes(rows[i + 1], "through", "in"));
  });
}

test("a linear history is one lane", async () => {
  const r = new TestRepo();
  const ids = ["First", "Second", "Third"].map((message, i) => r.commit("a.txt", `${i}\n`, message)).reverse();
  const commits = await allCommits(r);
  expect(commits.map(({ id }) => id)).toEqual(ids);
  expect(commits[0]).toMatchObject({ head: true, author: "Alexandre", refs: [{ kind: "branch", name: "main" }] });
  expect(commits[0]?.time).toBeGreaterThan(T0 * 1000);
  const rows = rowsOf(commits, ids[0] ?? null);
  expectContinuous(rows);
  expect(rows.every((row) => row.lane === 0 && row.mine && row.lines.every((line) => line.mine))).toBe(true);
  expect(rows.map((row) => row.node)).toEqual(["head", "commit", "commit"]);
});

test("a branch and its merge bend in and out", async () => {
  const r = new TestRepo();
  const base = r.commit("a.txt", "1\n", "Base");
  r.git("switch", "-q", "-c", "resize");
  const side = r.commit("b.txt", "b\n", "Resize");
  r.git("switch", "-q", "main");
  const main = r.commit("a.txt", "2\n", "Main work");
  r.git("merge", "-q", "--no-ff", "-m", "Merge branch resize", "resize");
  const merge = r.head();
  const commits = await allCommits(r);
  const ids = commits.map(({ id }) => id);
  expect([ids[0], ids[3]]).toEqual([merge, base]);
  const rows = rowsOf(commits, merge);
  const rowOf = (id: string) => rows[ids.indexOf(id)];
  expectContinuous(rows);
  expect(rows[0]).toMatchObject({
    node: "head",
    lines: [
      { part: "out", lane: 0, mine: true },
      { part: "out", lane: 1, mine: false },
    ],
  });
  expect(rowOf(main)).toMatchObject({ mine: true, lane: 0 });
  expect(rowOf(side)).toMatchObject({ mine: false, lane: 1 });
  // The base is awaited by the side lane first: the main line bends out to it.
  expect(rowOf(main)?.lines).toContainEqual({ part: "out", lane: 1, mine: true });
  expect(rows[3]).toMatchObject({ mine: true, lines: [{ part: "in", lane: 1, mine: true }] });
});

test("an octopus merge fans out", async () => {
  const r = new TestRepo();
  r.commit("a.txt", "1\n", "Base");
  for (const name of ["x", "y", "z"]) {
    r.git("switch", "-q", "-c", name, "main");
    r.commit(`${name}.txt`, "1\n", name);
  }
  r.git("switch", "-q", "main");
  r.git("merge", "-q", "-m", "Octopus", "x", "y", "z");
  const commits = await allCommits(r);
  expect(commits[0]?.parents).toHaveLength(3);
  const rows = rowsOf(commits, r.head());
  expectContinuous(rows);
  expect(lanes(rows[0], "out")).toHaveLength(3);
  expect(Math.max(...rows.map(lanesOf))).toBeGreaterThanOrEqual(3);
});

test("a criss-cross and two roots stay continuous", async () => {
  const r = new TestRepo();
  const merge = (message: string, ...args: string[]) => r.git("merge", "-q", "--no-ff", "-m", message, ...args);
  r.commit("a.txt", "1\n", "Base");
  r.git("switch", "-q", "-c", "side");
  r.commit("s.txt", "1\n", "Side 1");
  r.git("switch", "-q", "main");
  r.commit("m.txt", "1\n", "Main 1");
  merge("Merge side", "side");
  r.git("switch", "-q", "side");
  merge("Merge main", "main~1");
  r.git("switch", "-q", "main");
  merge("Merge side again", "side");
  r.git("switch", "-q", "--orphan", "other");
  r.commit("o.txt", "1\n", "Other root");
  r.git("switch", "-q", "main");
  merge("Join roots", "--allow-unrelated-histories", "other");
  const commits = await allCommits(r);
  expect(commits.filter(({ parents }) => parents.length === 0)).toHaveLength(2);
  const rows = rowsOf(commits, r.head());
  expectContinuous(rows);
  expect(rows.filter((row) => row.mine)).toHaveLength(5);
});

test("a detached HEAD is marked and chained", async () => {
  const r = new TestRepo();
  r.commit("a.txt", "1\n", "One");
  const two = r.commit("a.txt", "2\n", "Two");
  r.commit("a.txt", "3\n", "Three");
  r.git("switch", "-q", "--detach", "HEAD~1");
  const repo = await openRepo(r.dir);
  expect(await untouched(r.dir, () => refs(repo))).toMatchObject({ branch: null, head: two });
  const commits = await allCommits(r);
  expect(commits.map(({ head }) => head)).toEqual([false, true, false]);
  expect(rowsOf(commits, two).map(({ mine, node }) => [mine, node])).toEqual([
    [false, "commit"],
    [true, "head"],
    [true, "commit"],
  ]);
  expect(await allCommits(r, { select: "head" })).toHaveLength(2);
});

test("refs on one commit, and what tells that they moved", async () => {
  const r = new TestRepo();
  const id = r.commit("a.txt", "1\n", "Release");
  r.git("tag", "v1");
  r.git("tag", "-a", "-m", "Annotated", "v1-note");
  r.git("update-ref", "refs/remotes/origin/main", "HEAD");
  r.git("update-ref", "refs/stash", "HEAD");
  r.git("remote", "add", "origin", "https://example.invalid/acta.git");
  r.git("config", "branch.main.remote", "origin");
  r.git("config", "branch.main.merge", "refs/heads/main");
  r.git("branch", "feature");
  const commits = await allCommits(r);
  const expected = [
    { kind: "branch", name: "feature" },
    { kind: "branch", name: "main" },
    { kind: "remote", name: "origin/main" },
    { kind: "tag", name: "v1" },
    { kind: "tag", name: "v1-note" },
  ];
  expect(commits[0]?.refs.toSorted((a, b) => (a.name < b.name ? -1 : 1))).toEqual(expected);
  const repo = await openRepo(r.dir);
  const now = await untouched(r.dir, () => refs(repo));
  expect(now).toEqual({
    head: id,
    branch: "main",
    refs: expected.map((ref) => ({ ...ref, oid: id })),
    upstreams: { main: "origin/main" },
    shallow: [],
  });
  expect(await refs(repo)).toEqual(now);
  r.commit("a.txt", "2\n", "Next");
  expect(await refs(repo)).not.toEqual(now);
  expect(await allCommits(r, { select: "refs/heads/feature" })).toHaveLength(1);
  await expect(logPage(repo, { select: "--all" as "all" })).rejects.toMatchObject({ problem: "branch_not_found" });
});

/** `n` commits on main, and a long branch that forks and joins at the given ones. */
function importHistory(r: TestRepo, n: number, fork: number, join: number) {
  let stream = "";
  const commit = (mark: number, ref: string, from?: number, merge?: number) => {
    const who = `Alexandre <alexandre@example.com> ${T0 + mark} +0000`;
    const message = `Commit ${mark}`;
    stream += `commit ${ref}\nmark :${mark}\nauthor ${who}\ncommitter ${who}\ndata ${message.length}\n${message}\n`;
    if (from) stream += `from :${from}\n`;
    if (merge) stream += `merge :${merge}\n`;
    stream += `M 100644 inline f${mark % 7}.txt\ndata ${String(mark).length}\n${mark}\n`;
  };
  for (let mark = 1, tip = 0; mark <= n; mark++) {
    if (mark === fork + 1) commit(mark, "refs/heads/long", tip);
    else {
      commit(mark, "refs/heads/main", tip || undefined, mark === join ? fork + 1 : undefined);
      tip = mark;
    }
  }
  const { status, stderr } = r.tryGit(r.dir, ["fast-import", "--quiet"], stream);
  expect(status, stderr).toBe(0);
}

test("a page boundary inside a merge gives the lanes of one page", async () => {
  const r = new TestRepo();
  importHistory(r, 1_600, 300, 1_400);
  const repo = await openRepo(r.dir);
  const first = await logPage(repo, {});
  expect(first).toMatchObject({ more: true, capped: false });
  expect(first.commits).toHaveLength(PAGE_SIZE);
  const paged = await allCommits(r);
  expect(paged.map(({ id }) => id)).toEqual(
    r.git("log", "--topo-order", "--format=%H", "--branches").trim().split("\n"),
  );
  const rows = rowsOf(paged, await headOid(repo.info));
  expectContinuous(rows);
  expect([rows[999]?.lines.length, rows[1000]?.lines.length].every((n) => n && n > 1)).toBe(true);
  // A filter pages through what it finds.
  const found = await logPage(repo, { text: "commit 1" }, 0);
  expect(found.commits).toHaveLength(712);
  expect(found.more).toBe(false);
  expect(await logPage(repo, { text: "alexandre" }, 1_000)).toMatchObject({ more: false, capped: false });
  expect(await logPage(repo, {}, 100_000)).toMatchObject({ commits: [], capped: true });
});

test("a path filter rewrites the parents across two branches", async () => {
  const r = new TestRepo();
  r.commit("f.txt", "1\n", "Base");
  r.commit("other.txt", "1\n", "Not f");
  r.git("switch", "-q", "-c", "side");
  r.commit("f.txt", "1\nside\n", "Side changes f");
  r.commit("g.txt", "1\n", "Side changes g");
  r.git("switch", "-q", "main");
  r.commit("f.txt", "main\n1\n", "Main changes f");
  r.git("merge", "-q", "--no-ff", "-m", "Merge side", "side");
  const commits = await allCommits(r, { path: "f.txt" });
  const names = subjects(commits);
  expect(names).toEqual(expect.arrayContaining(["Side changes f", "Main changes f", "Base"]));
  expect(names).not.toContain("Not f");
  expect(names).not.toContain("Side changes g");
  const ids = new Set(commits.map(({ id }) => id));
  expect(commits.flatMap(({ parents }) => parents).every((id) => ids.has(id))).toBe(true);
  expectContinuous(rowsOf(commits, r.head()));
});

test("paths are literal, never globs", async () => {
  const r = new TestRepo();
  r.commit("app/[id]/page.tsx", "1\n", "Dynamic route");
  r.commit("app/i/page.tsx", "1\n", "Static route");
  expect(subjects(await allCommits(r, { path: "app/[id]/page.tsx" }))).toEqual(["Dynamic route"]);
  if (process.platform !== "win32") expect(await allCommits(r, { path: ":(glob)app/*" })).toEqual([]);
});

test("the oldest commits of a shallow clone are told", async () => {
  const r = new TestRepo();
  for (let i = 0; i < 4; i++) r.commit("a.txt", `${i}\n`, `C${i}`);
  r.gitIn(r.tmp, "clone", "-q", "--depth", "2", pathToFileURL(r.dir).href, "shallow");
  const repo = await openRepo(path.join(r.tmp, "shallow"));
  const { commits } = await logPage(repo, {});
  expect(commits).toHaveLength(2);
  expect((await refs(repo)).shallow).toEqual([commits[1]?.id]);
});

test("a subject keeps its separators and its accents", async () => {
  const r = new TestRepo();
  const subject = "Fix \x1ffield\x1e and café 日本";
  r.write("a.txt", "1\n");
  r.git("add", "a.txt");
  r.git("commit", "-q", "-m", subject, "-m", "Body line");
  const [commit] = await allCommits(r);
  expect(commit?.subject).toBe(subject);
  expect(await commitDetails(await openRepo(r.dir), commit?.id ?? "")).toMatchObject({
    ...{ subject, body: "Body line", author: "Alexandre", authorEmail: "alexandre@example.com", parents: [] },
    files: [{ path: "a.txt", kind: "A", stats: { added: 1, removed: 0 } }],
  });
});

test("a filter matches the message or the author, and a hash finds its commit", async () => {
  const r = new TestRepo();
  r.commit("a.txt", "1\n", "Unrelated");
  r.write("b.txt", "1\n");
  r.git("add", "b.txt");
  r.git("commit", "-q", "-m", "Plain", "--author", "Bob Martin <bob@example.com>");
  const bob = r.head();
  r.commit("c.txt", "1\n", "Fix BOB's resize");
  expect(subjects(await allCommits(r, { text: " Bob " }))).toEqual(["Fix BOB's resize", "Plain"]);
  const repo = await openRepo(r.dir);
  expect(await untouched(r.dir, () => findCommit(repo, bob.slice(0, 8)))).toMatchObject({
    ...{ id: bob, author: "Bob Martin", subject: "Plain" },
  });
  for (const query of ["deadbeef", "--all", "HEAD"]) expect(await findCommit(repo, query)).toBeNull();
});

test("a filter's output cut in a message loses that commit only", () => {
  const record = (id: string) => `${id}\x1f\x1fAlexandre\x1fAlexandre\x1f1\x1f\x1fFix\0Fix\n\0`;
  const whole = record("a") + record("b");
  expect(matching(whole, "fix", false).found.map(({ id }) => id)).toEqual(["a", "b"]);
  expect(matching(whole.slice(0, -3), "fix", true).found.map(({ id }) => id)).toEqual([]);
  expect(matching(whole + record("c").slice(0, 30), "fix", true).scanned).toBe(1);
});

test("an empty repository has no commits", async () => {
  const r = new TestRepo();
  const repo = await openRepo(r.dir);
  expect(await logPage(repo, {})).toMatchObject({ commits: [], more: false });
  expect(await logPage(repo, { select: "head" })).toMatchObject({ commits: [] });
  expect(await refs(repo)).toEqual({ head: null, branch: "main", refs: [], upstreams: {}, shallow: [] });
});
