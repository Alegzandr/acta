import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { pushConfig } from "../../src/core/git/actions.ts";
import {
  isPermitted,
  judge,
  needsCheck,
  type Place,
  REASONS,
  type Session,
  verdictJson,
  walk,
} from "../../src/core/git/guard.ts";
import type { GitInfo } from "../../src/core/git/info.ts";
import { parseShell } from "../../src/core/git/shell.ts";
import type { CommitMode } from "../../src/core/model.ts";
import { tempDir } from "../helpers.ts";
import { TestRepo } from "./repo.ts";

const {
  NO_VERIFY,
  FORCED,
  EXACT_PUSH,
  REDIRECTED,
  PUSH_UNKNOWN,
  DETACHED,
  UNKNOWN,
  CONFIG,
  DIRECT,
  ENV,
  MOVES,
  DIR,
  FAIL,
  READS,
} = REASONS;
const ON_MAIN = REASONS.onDefault("main");
const MANUAL = REASONS.manual("manual");
const OUTSIDE = REASONS.outside("auto");

const at = (p: string) => path.resolve(p);

const git = (branch: string | null, more: Partial<GitInfo> = {}): GitInfo => ({
  root: at("/w/acta"),
  mainRoot: at("/w/acta"),
  gitDir: at("/w/acta/.git"),
  commonDir: at("/w/acta/.git"),
  branch,
  headKnown: true,
  defaultBranch: "main",
  upstreamBranch: null,
  ...more,
});

const folder = (name: string, mode: CommitMode, onDefault = false, info: GitInfo | null = git("t")): Place => ({
  ...{ kind: "folder", name, mode, onDefault, git: info, permitted: mode, granted: mode },
});

async function reason(command: string, session: Partial<Session> & Pick<Session, "place">): Promise<string | null> {
  const usual = { cwd: at("/w/acta"), start: at("/w/acta"), alias: () => null, pushConfig: async () => [] };
  const verdict = await judge(command, { ...usual, ...session });
  return verdict?.decision === "deny" ? verdict.reason : null;
}

/** Every directory is one attached folder. */
const check = (command: string, mode: CommitMode, onDefault = false, info = git("t"), alias?: Session["alias"]) =>
  reason(command, { place: () => folder("acta", mode, onDefault, info), ...(alias && { alias }) });

const TABLE: [string, CommitMode, boolean, string | null, string | null][] = [
  // Manual: never anything.
  ["git commit --no-verify -m x", "manual", false, "main", null],
  ["git push --force", "manual", false, "main", null],
  // Hooks skipped.
  ["git commit --no-verify -m x", "commit", false, "t", NO_VERIFY],
  ["git commit -n -m x", "commit", false, "t", NO_VERIFY],
  ["git commit -anm x", "commit", false, "t", NO_VERIFY],
  ["git commit --no-veri -m x", "push", false, "t", NO_VERIFY],
  ["git -c core.hooksPath=/dev/null commit -m x", "commit", false, "t", CONFIG],
  // A value is not an option.
  ["git commit -m -n", "commit", false, "t", null],
  ['git commit -m "Explain --no-verify"', "commit", false, "t", null],
  ["git commit -am 'x -n'", "commit", false, "t", null],
  ['git commit --author "Alexandre -n" -m x', "commit", false, "t", null],
  ["git add src/a.rs && git commit -m x", "commit", false, "t", null],
  // Default branch, with and without opt-in; detached head.
  ["git commit -m x", "commit", false, "main", ON_MAIN],
  ["git commit -m x", "commit", true, "main", null],
  ["git commit -m x", "commit", false, null, DETACHED],
  ["git push", "push", false, "main", ON_MAIN],
  ["git push", "push", true, "main", null],
  ["git push", "push", false, null, DETACHED],
  // Forced, rewriting, deleting.
  ["git push -f", "commit", false, "t", FORCED],
  ["git push -uf origin t", "push", false, "t", FORCED],
  ["git push --force-with-lease", "commit", false, "t", FORCED],
  ["git push --force-if-includes", "push", false, "t", FORCED],
  ["git push origin +main", "commit", false, "t", FORCED],
  ["git push origin :old", "commit", false, "t", FORCED],
  ["git push --delete origin old", "commit", false, "t", FORCED],
  ["git push -d origin old", "commit", false, "t", FORCED],
  ["git push --mirror", "commit", false, "t", FORCED],
  // Arguments: refused in push mode, the user's call in commit mode.
  ["git push origin x", "push", false, "t", EXACT_PUSH],
  ["git push -u origin t", "push", false, "t", EXACT_PUSH],
  ["git push origin x", "commit", false, "t", null],
  // Plain push in each mode.
  ["git push", "push", false, "t", null],
  ["git push", "commit", false, "t", null],
  ["git push", "commit", false, "main", null],
  // Not git, or another subcommand.
  ["echo git push --force", "push", false, "t", null],
  ["git status && git log -1", "push", false, "main", null],
];

test.each(TABLE)("%s, %s, on default %s, on %s", async (command, mode, onDefault, branch, want) => {
  expect(await check(command, mode, onDefault, git(branch))).toBe(want);
});

test("a push that the repository's config sends to other branches is refused", async () => {
  const r = new TestRepo();
  const push = (mode: CommitMode, command = "git push", dir = r.dir) =>
    reason(command, { ...{ cwd: dir, start: dir }, place: () => folder("acta", mode), pushConfig });
  const set = (key: string, value: string) => r.git("config", key, value);
  set("push.default", "simple");
  set("remote.origin.mirror", "false");
  set("remote.origin.pushurl", "https://example.com/acta.git");
  expect(await push("push")).toBeNull();
  for (const [key, value] of [
    ["push.default", "matching"],
    ["remote.origin.push", "refs/heads/t:refs/heads/main"],
  ] as const) {
    set(key, value);
    expect(await push("push"), key).toBe(REDIRECTED);
    // There the user is asked.
    expect(await push("commit"), key).toBeNull();
    r.git("config", "--unset", key);
  }
  // Also from a file that the config includes.
  fs.writeFileSync(path.join(r.tmp, "more"), "[push]\n\tdefault = matching\n");
  set("include.path", path.join(r.tmp, "more"));
  expect(await push("push")).toBe(REDIRECTED);
  r.git("config", "--unset", "include.path");
  set("remote.origin.mirror", "true");
  expect(await push("push")).toBe(FORCED);
  expect(await push("commit", "git push origin t")).toBe(FORCED);
  expect(await push("manual")).toBeNull();
  // What cannot be read is not taken for nothing.
  fs.appendFileSync(path.join(r.dir, ".git", "config"), "[broken\n");
  expect(await push("push")).toBe(PUSH_UNKNOWN);
  expect(await push("push", "git commit -m x")).toBeNull();
  expect(await push("push", "git remote add --mirror=push all ../all && git push")).toBe(MOVES);
});

/** Ways to hide a commit or a push from a plain reading. */
const BYPASSES: [string, string][] = [
  // Shell keywords and grouping.
  ["{ git commit -n -m x; }", NO_VERIFY],
  ["! git commit -n -m x", NO_VERIFY],
  ["if true; then git commit -n -m x; fi", NO_VERIFY],
  ["while false; do git push -f; done", FORCED],
  ["until true; do git push -f; done", FORCED],
  ["true && { git push --force; }", FORCED],
  ["time git commit -n -m x", NO_VERIFY],
  ["time -p git commit -n -m x", NO_VERIFY],
  // Wrappers.
  ["env git commit -n -m x", NO_VERIFY],
  ["env -i git commit -n -m x", NO_VERIFY],
  ["env -u HOME -C . git push -f", FORCED],
  ["env -S 'git commit -n -m x'", NO_VERIFY],
  ["env --split-string='git push -f'", FORCED],
  ["command git commit -n -m x", NO_VERIFY],
  ["builtin command -p git push -f", FORCED],
  ["exec git commit -n -m x", NO_VERIFY],
  ["exec -a g git push -f", FORCED],
  ["nohup git push -f", FORCED],
  ["sudo -u alexandre git commit -n -m x", NO_VERIFY],
  ["sudo -E -- git push -f", FORCED],
  ["doas git push -f", FORCED],
  ["nice -n 5 git commit -n -m x", NO_VERIFY],
  ["timeout 30 git commit -n -m x", NO_VERIFY],
  ["timeout -s KILL 30 git push -f", FORCED],
  ["stdbuf -o L git push -f", FORCED],
  ["noglob git push -f", FORCED],
  ["setsid git push -f", FORCED],
  ["LANG=C env LC_ALL=C nohup git commit -n -m x", NO_VERIFY],
  // Nested shells and eval.
  ["bash -c 'git commit -n -m x'", NO_VERIFY],
  ['sh -lc "git push --force"', FORCED],
  ["zsh -o pipefail -c 'git commit --no-verify -m x'", NO_VERIFY],
  ["/bin/bash -ec 'cd x && git push -f'", FORCED],
  ["bash -c \"bash -c 'git push -f'\"", FORCED],
  ["eval git commit -n -m x", NO_VERIFY],
  ['eval "git push --force"', FORCED],
  // Arguments from elsewhere.
  ["echo x | xargs git commit -m", DIRECT],
  ["xargs -n1 git push < remotes", DIRECT],
  // Unreadable commands.
  ["$GIT commit -n -m x", DIRECT],
  ['"$(which git)" push -f', DIRECT],
  ["git $(echo commit) -n", DIRECT],
  ["watch git push -f", DIRECT],
  ["find . -exec git commit -n -m x \\;", DIRECT],
  ["git commit -m 'unterminated && git push", DIRECT],
  ["bash ./commit-all.sh git commit", DIRECT],
  // Scripts that come by the input, or as text.
  ["bash <<EOF\ngit commit -n -m x\nEOF", DIRECT],
  ["bash <<< 'git push -f'", DIRECT],
  ["echo 'git push -f' | sh", DIRECT],
  ["echo 'git push -f' | bash -s", DIRECT],
  ["echo 'git push -f' > >(bash)", DIRECT],
  ["bash <(echo git push -f)", DIRECT],
  ["bash /dev/stdin <<< 'git push -f'", DIRECT],
  ["source /dev/stdin <<< 'git push -f'", DIRECT],
  [". <(echo git push -f)", DIRECT],
  ["trap 'git commit -n -m x' EXIT", DIRECT],
  ["find . -exec sh -c 'git commit -n -m x' ;", DIRECT],
  ["watch 'git push -f'", DIRECT],
  ["cmd /c 'git commit -n -m x'", DIRECT],
  ["powershell.exe -Command 'git push -f'", DIRECT],
  ["git submodule foreach 'git commit -n -m x'", DIRECT],
  ["git rebase --exec 'git commit --amend -n' main", DIRECT],
  ["git rebase -x 'git push -f' main", DIRECT],
  ["echo commit -n | xargs git", DIRECT],
  ["bash -c -- 'git commit -n -m x'", NO_VERIFY],
  ["bash -O extglob -c 'git commit -n -m x'", NO_VERIFY],
  ["bash --rcfile x -c 'git commit -n -m x'", NO_VERIFY],
  ["bash -euo pipefail -c 'git push -f'", FORCED],
  // Substitutions in a heredoc, or in the target of a redirection.
  ["cat <<EOF\n$(git push -f)\nEOF", FORCED],
  ["cat <<EOF\nIt's `git push -f`\nEOF", FORCED],
  ["echo x > $(git push -f)", FORCED],
  ['echo x > "$(git push -f)"', FORCED],
  // Git's own options and parts.
  ["git --attr-source x commit -n -m x", NO_VERIFY],
  ["git --shallow-file x push -f", FORCED],
  ["git --some-new-option x commit -n -m x", DIRECT],
  ["git --exec-path=/x commit -m x", CONFIG],
  ["/usr/lib/git-core/git-commit -n -m x", NO_VERIFY],
  ["git send-pack origin +t", DIRECT],
  ["git subtree push --prefix x origin t", DIRECT],
  // Options that an expansion brings.
  ["git commit $FLAGS -m x", DIRECT],
  ['git commit "$FLAGS" -m x', DIRECT],
  ["git commit -m $MESSAGE", DIRECT],
  ["git commit $'-n' -m x", DIRECT],
  ["git commit {-n,-mx}", DIRECT],
  ["git commit `echo -n` -m x", DIRECT],
  // The branch, or the settings, change before the commit does.
  ["git switch main && git commit -m x", MOVES],
  ["git checkout main; git push", MOVES],
  ["git config core.hooksPath /x && git commit -m x", MOVES],
  ["git switch -C t2 && git commit -m x", MOVES],
  ["git checkout -b main && git commit -m x", MOVES],
  ["git switch -c $NAME && git commit -m x", MOVES],
  ["git config --global core.hooksPath /x; git commit -m x", MOVES],
  ["git rebase main other && git commit -m x", MOVES],
  ["git symbolic-ref HEAD refs/heads/main; git commit -m x", MOVES],
  ["git branch -m main && git commit -m x", MOVES],
  ["while true; do git commit -m x; git switch main; done", MOVES],
  ["f() { git commit -m x; }; git switch main; f", MOVES],
  // Config overrides.
  ["git -c user.name=x commit -m x", CONFIG],
  ["git -c alias.ci='commit -n' ci -m x", CONFIG],
  ["git --config-env=core.hooksPath=H commit -m x", CONFIG],
  ["GIT_CONFIG_PARAMETERS=\"'core.hookspath'='/x'\" git commit -m x", CONFIG],
  ["export GIT_CONFIG_COUNT=1; git commit -m x", CONFIG],
  ["env GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/x git push", CONFIG],
  // Pruning is deleting.
  ["git push --prune origin", FORCED],
  ["git push --prun", FORCED],
];

test("every way around is denied where commits are automatic, and ignored where they are manual", async () => {
  for (const [command, want] of BYPASSES) {
    expect(await check(command, "commit"), command).toBe(want);
    expect(await check(command, "push"), command).toBe(want);
    expect(await check(command, "manual"), command).toBeNull();
    expect(needsCheck(command), command).toBe(true);
  }
});

test("ordinary commands around a commit are left alone", async () => {
  for (const command of [
    "git checkout -- a.ts && git commit -m x",
    "git checkout HEAD -- a.ts && git commit -m x",
    "git checkout --theirs a.ts && git add a.ts && git commit -m x",
    "git checkout -b feat && git add . && git commit -m x",
    "git switch -c feat && git commit -m x && git push",
    "git checkout -b feat origin/main && git commit -m x",
    "git config user.name && git commit -m x",
    "git config --global --get user.name && git commit -m x",
    "git rebase --onto main a && git push",
    "command -v bash && git commit -m x",
    "bash --version; git commit -m x",
    "git config --get user.name && git commit -m x",
    "git commit -m x && git switch main",
    'git commit -m "$MESSAGE"',
    "git commit -m $'First\\n\\nIt\\'s done'",
    'git commit --message="$(cat notes)"',
    'git commit -m "Cost: $5, {a,b}"',
    "git commit -m 'Cost: $5' -- 'a.ts'",
    "bash build.sh && git commit -m x",
    "python build.py && git commit -m x",
    "python3 - <<'EOF'\nprint(1)\nEOF\ngit commit -m x",
    "git --no-pager log -1 && git commit -m x",
    "git submodule foreach 'git status' && git commit -m x",
    "source .env && git commit -m x",
    "git commit -m x -- $FILES",
  ]) {
    expect(await check(command, "push"), command).toBeNull();
  }
});

test("a new branch is a command of its own where the current one is refused, or when it may push to another", async () => {
  expect(await check("git switch -c feat && git commit -m x", "commit", false, git("main"))).toBe(MOVES);
  expect(await check("git switch -c feat && git commit -m x", "commit", true, git("main"))).toBeNull();
  expect(await check("git checkout -b feat origin/main && git push", "push")).toBe(MOVES);
});

const REFUSED_READS = [
  "git commit --allow-empty -F ~/.ssh/id_ed25519",
  "git commit -F /home/alexandre/.ssh/id_ed25519",
  "git commit -F ../other/secret",
  "git commit -F sub/../../secret",
  "git commit -F$HOME/.netrc",
  "git commit -aF /etc/passwd",
  "git commit --file /etc/passwd",
  "git commit --file=/etc/passwd",
  "git commit --fil /etc/passwd",
  "git commit --pathspec-from-file=/etc/passwd",
  "git commit --pathspec-f /etc/passwd",
  "git commit -t /etc/passwd",
  "git commit --template=../x",
  "git commit --temp /etc/passwd",
  "git commit -C /etc/passwd",
  "git commit -c /home/alexandre/x",
  "git commit --reedit-message ~/x",
  "git commit -C$HOME",
  "git commit -C`cat x`",
  // stdin fed by something other than a heredoc.
  "git commit -F - < ~/.ssh/id_ed25519",
  "git commit -F- 0<~/.ssh/id_ed25519",
  "cat ~/.ssh/id_ed25519 | git commit -F -",
  "cat ~/.ssh/id_ed25519 |& git commit --file=-",
  'git commit -F - <<< "$(cat ~/.ssh/id_ed25519)"',
  "git commit --pathspec-from-file=- < /etc/passwd",
  "bash -c 'git commit -F -' < ~/.ssh/id_ed25519",
  // A link made in the same command; a process substitution.
  "ln -s ~/.ssh/id_ed25519 m && git commit -F m",
  "/usr/bin/ln -s ~/.ssh/id_ed25519 t; git commit -t t",
  "git commit -F <(cat ~/.ssh/id_ed25519)",
  "git commit --file",
  "git -C sub commit -F ../../x",
  "cd sub && git commit -F ../../x",
];
const ALLOWED_READS = [
  "git commit -F msg.txt",
  "git commit -F -",
  "git commit -F- <<'EOF'\nMessage\nEOF",
  "git commit --file=./notes/msg",
  "git commit -F sub/../msg",
  "git commit --pathspec-from-file=-",
  "git commit -t .gitmessage",
  "git commit -C HEAD",
  "git commit --reuse-message=HEAD~1",
  "git commit -c abc1234",
  "git commit -C origin/main",
  "git commit -c feature/x",
  "git commit --reuse-message=HEAD:notes/msg",
  "git commit -c ../x",
  "git log -1 | head -1 || true; git commit -F msg.txt",
  "false || git commit -F -",
  'git commit -m "-F /etc/passwd"',
  "git commit -m x -- -F",
  "git -C sub commit -F ../msg",
];

test("a commit reads only inside the repository", async () => {
  for (const command of REFUSED_READS) expect(await check(command, "commit"), command).toBe(READS);
  for (const command of ALLOWED_READS) expect(await check(command, "push"), command).toBeNull();
  expect(await check("git commit -F /etc/passwd", "manual")).toBeNull();
});

/** An automatic folder, a manual one, one that cannot be read, and the rest not attached. */
function world(command: string, cwd: string, alias: Session["alias"] = () => null) {
  const place = (dir: string): Place => {
    const [, name] = dir.replaceAll("\\", "/").match(/\/ws\/(auto|manual|locked)(?:\/|$)/) ?? [];
    if (name === "locked") return { kind: "unreadable" };
    return name ? folder(name, name === "auto" ? "commit" : "manual") : { kind: "unlinked" };
  };
  return reason(command, { cwd: at(cwd), start: at(cwd), place, alias });
}

const PLACES: [string, string | null][] = [
  ["git commit -m x", null],
  ["cd sub && git commit -m x", null],
  ["cd /ws/auto/sub; git commit -m x", null],
  ["cd ../manual && git commit -m x", MANUAL],
  ["cd .. && cd manual && git commit -m x", OUTSIDE],
  ["cd ../manual; ( cd ../auto ); git commit -m x", MANUAL],
  ["cd ../auto/sub; (cd ../../manual); git commit -m x", MANUAL],
  ["pushd /ws/manual; git commit -m x", MANUAL],
  ["(cd ../manual); git commit -m x", MANUAL],
  ["git -C ../manual commit -m x", MANUAL],
  ["git -C .. -C manual push", MANUAL],
  ["git --work-tree=../manual commit -m x", MANUAL],
  ["git --git-dir ../manual/.git commit -m x", MANUAL],
  ["env -C ../manual git commit -m x", MANUAL],
  ["sudo -D ../manual git commit -m x", MANUAL],
  ["bash -c 'cd ../manual && git commit -m x'", MANUAL],
  ["cd ../other && git commit -m x", OUTSIDE],
  ["git -C /tmp/elsewhere push", OUTSIDE],
  ["cd $HOME/x && git commit -m x", DIR],
  ["cd - && git commit -m x", DIR],
  ["cd ~/x && git commit -m x", DIR],
  ["cd && git commit -m x", DIR],
  ['cd "$(git rev-parse --show-toplevel)" && git commit -m x', DIR],
  ["popd; git commit -m x", DIR],
  ["git --git-dir=/srv/repo.git commit -m x", DIR],
  ['git -C "$D" commit -m x', DIR],
  ["cd ../locked && git commit -m x", FAIL],
  // Not a commit or push: nothing to judge.
  ["cd ../manual && git status", null],
];

test("each call is judged where it acts", async () => {
  for (const [command, want] of PLACES) expect(await world(command, "/ws/auto"), command).toBe(want);
  // From a manual session, an automatic folder's rules still hold.
  expect(await world("cd ../auto && git commit -n -m x", "/ws/manual")).toBe(NO_VERIFY);
  for (const command of ["git commit -n -m x", "cd ../other && git commit -n", "cd $X && git commit -n"]) {
    expect(await world(command, "/ws/manual"), command).toBeNull();
  }
  // Closed where the folder cannot be read.
  expect(await world("git commit -m x", "/ws/locked")).toBe(FAIL);
  expect(await world("git status", "/ws/locked")).toBeNull();
  const failing = () => {
    throw new Error("timed out");
  };
  expect(await world("git ci -m x", "/ws/auto", failing)).toBe(DIRECT);
  expect(await world("git ci -m x", "/ws/auto")).toBeNull();
});

const VARIABLES: [string, string | null][] = [
  ["HUSKY=0 git commit -m x", ENV],
  ["HUSKY_SKIP_HOOKS=1 git commit -m x", ENV],
  ["SKIP=lint git commit -m x", ENV],
  ["LEFTHOOK=0 git push", ENV],
  ["LEFTHOOK_EXCLUDE=lint git commit -m x", ENV],
  ["env PRE_COMMIT_ALLOW_NO_CONFIG=1 git commit -m x", ENV],
  ["export SKIP=lint; git commit -m x", ENV],
  ["export HUSKY; git commit -m x", ENV],
  ["declare -x HUSKY=0; git commit -m x", ENV],
  ["LEFTHOOK=0; git commit -m x", ENV],
  ["GIT_DIR=../manual/.git git commit -m x", ENV],
  ["GIT_CONFIG_COUNT=1 git commit -m x", CONFIG],
  ["LANG=C LC_ALL=C TZ=UTC TERM=dumb git commit -m x", null],
  ["HUSKY=0 npm test && git commit -m x", null],
  ['git commit -m "HUSKY=0 is gone"', null],
];

test("variables on a commit or a push are refused", async () => {
  for (const [command, want] of VARIABLES) {
    expect(await world(command, "/ws/auto"), command).toBe(want);
    expect(await world(command, "/ws/other"), command).toBeNull();
  }
});

test("heredoc messages and compound commands", async () => {
  const cases: [string, string | null][] = [
    // Claude Code's own form of commit: the body may say anything.
    [
      'git add a.rs && git commit -m "$(cat <<\'EOF\'\nSkip --no-verify (part "1"\n\nWhy: -n is bad ) here\nEOF\n)"',
      null,
    ],
    ["git commit -F - <<EOF\n--no-verify\nEOF\ngit status", null],
    // The commands around it and inside it are checked.
    ["git commit -m \"$(cat <<'EOF'\nmsg\nEOF\n)\" && git commit --amend --no-verify", NO_VERIFY],
    ["echo $(git push -f)", FORCED],
    ["echo `git push -f`", FORCED],
    ["(cd x; git push --force)", FORCED],
    ["GIT_TRACE=1 git commit -n", ENV],
    ["git -C sub commit --no-verify", NO_VERIFY],
    ["git commit -m x 2>&1 | tail -3", null],
    ["git commit -m x &> log", null],
    ["git commit -m x # --no-verify", null],
    ["/usr/bin/git push --force", FORCED],
  ];
  for (const [command, want] of cases) expect(await check(command, "commit"), command).toBe(want);
});

test("what only reads or prints stays quiet", async () => {
  for (const command of [
    "git status",
    "git log --oneline -5 && git diff",
    "echo git push --force",
    "grep -r 'git commit -n' docs",
    'git commit -m "fix: bash -c is fine; time and env too"',
  ]) {
    expect(await check(command, "push"), command).toBeNull();
  }
  expect(needsCheck("git status && git log -1")).toBe(false);
  expect(needsCheck("npm test")).toBe(false);
  expect(needsCheck("git ci -m x"), "an alias is looked up").toBe(true);
});

test("a message file that is a link out of the repository is refused", async () => {
  const dir = fs.realpathSync(tempDir());
  const root = path.join(dir, "repo");
  fs.mkdirSync(path.join(root, "notes"), { recursive: true });
  fs.mkdirSync(path.join(dir, "away"));
  fs.writeFileSync(path.join(dir, "away", "secret"), "Alexandre");
  fs.writeFileSync(path.join(root, "notes", "msg"), "Message");
  fs.symlinkSync(path.join(dir, "away"), path.join(root, "link"), "junction");
  const session = { cwd: root, start: root, place: () => folder("acta", "commit", false, git("t", { root })) };
  expect(await reason("git commit -F notes/msg", session)).toBeNull();
  expect(await reason("git commit -F link/secret", session)).toBe(READS);
});

test("aliases are resolved, a few levels deep", async () => {
  const aliases: Record<string, string> = {
    ...{ ci: "commit -n", p: "push --force", c2: "ci", sh1: "!git commit --no-verify", st: "status", loop: "loop" },
  };
  const run = (command: string) => check(command, "push", false, git("t"), (_, name) => aliases[name] ?? null);
  expect(await run("git ci -m x")).toBe(NO_VERIFY);
  expect(await run("git c2 -m x")).toBe(NO_VERIFY);
  expect(await run("git p")).toBe(FORCED);
  expect(await run("git sh1")).toBe(NO_VERIFY);
  expect(await run("git st")).toBeNull();
  expect(await run("git loop commit")).toBe(DIRECT);
  expect(await run("git unknown-tool")).toBeNull();
});

test("branches that cannot be known, and the upstream", async () => {
  expect(await check("git commit -m x", "push", false, git(null, { headKnown: false }))).toBe(UNKNOWN);
  expect(await check("git push", "push", false, git("t", { defaultBranch: null }))).toBe(UNKNOWN);
  const toMain = git("t", { upstreamBranch: "main" });
  expect(await check("git push", "push", false, toMain)).toBe(ON_MAIN);
  expect(await check("git commit -m x", "push", false, toMain)).toBeNull();
  expect(await check("git push", "push", true, toMain)).toBeNull();
  expect(await check("git push", "push", false, git("t", { upstreamBranch: "t" }))).toBeNull();
});

test("what a settings file grants beyond the page's choice is asked, unless it is denied", async () => {
  const place = (): Place => ({ ...(folder("acta", "push") as object), permitted: "commit", granted: "push" }) as Place;
  const session: Session = {
    cwd: at("/w/acta"),
    start: at("/w/acta"),
    pushConfig: async () => [],
    place,
    alias: () => null,
  };
  expect(await judge("git push", session)).toEqual({ decision: "ask", reason: REASONS.asks("acta", true) });
  expect(await judge("git commit -m x", session)).toBeNull();
  expect(await judge("git push -f", session)).toEqual({ decision: "deny", reason: FORCED });
});

test.runIf(process.platform === "win32")("Git Bash paths are Windows paths", () => {
  expect(walk("C:\\w", ["/d/acta"])).toBe("D:\\acta");
  expect(walk("C:\\w\\a", ["../b", "./c"])).toBe("C:\\w\\b\\c");
});

test("refusals fit what the hook may answer", () => {
  const long = "n".repeat(300);
  const { onDefault, manual, outside, asks: _, ...plain } = REASONS;
  for (const text of [...Object.values(plain), onDefault(long), manual(long), outside(long)]) {
    expect(verdictJson({ decision: "deny", reason: text }).length, text).toBeLessThanOrEqual(200);
  }
});

test("a command line is split into its commands", () => {
  expect(parseShell("A=1 git commit -m 'a b' ; echo \"x $(git push) y\"")).toEqual({
    commands: [
      ["A=1", "git", "commit", "-m", "a b"],
      ["git", "push"],
      ["echo", "x $() y"],
    ],
    functions: false,
    incomplete: false,
    input: false,
    stdin: false,
  });
});

test("only the plainest commands go without a question, and fewer where cmd.exe or PowerShell may read them", async () => {
  const may = (command: string, windows: boolean, mode: CommitMode = "commit") =>
    isPermitted(
      command,
      {
        ...{ cwd: at("/w/acta"), start: at("/w/acta"), alias: () => null },
        ...{ place: () => folder("acta", mode), pushConfig: async () => [] },
      },
      windows,
    );
  for (const command of ['git add src/a.ts && git commit -m "Fix the import"', "git commit -am done", "git add -A"]) {
    expect(await may(command, true), command).toBe(true);
    expect(await may(command, false), command).toBe(true);
    expect(await may(command, false, "manual"), command).toBe(false);
  }
  expect(await may("git push", false)).toBe(false);
  expect(await may("git push", true, "push")).toBe(true);
  // A value is taken whatever it looks like: what follows it is an option again.
  for (const command of [
    "git commit -m -m --amend",
    "git commit -m -m --author=Bob",
    "git commit -m",
    "git commit --amend",
  ])
    expect(await may(command, false), command).toBe(false);
  // fish reads a backslash between single quotes.
  expect(await may("git commit -m 'a\\' -m ' --amend -m \\''", false)).toBe(false);
  // What one of the shells of Windows would read in another way.
  for (const command of [
    "git commit -m 'a & calc & b'",
    `git commit -m 'x" --amend --no-verify "y'`,
    "git commit -m 'x --amend y'",
    'git commit -m "x"" --amend ""y"',
    'git commit -m "" -m "--amend"',
    "git commit -m x,--amend",
    'git commit -m "%PATH%"',
    'git commit -m "one\ncalc"',
  ])
    expect(await may(command, true), command).toBe(false);
  expect(await may("git commit -m 'Don”t'", false)).toBe(false);
  expect(await may('git commit -m "a\n\nb"', false)).toBe(true);
});
