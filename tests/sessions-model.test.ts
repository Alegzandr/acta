import { describe, expect, test } from "vitest";
import { copiedText } from "../src/renderer/terminal/clipboard.ts";
import { detail } from "../src/renderer/terminal/detail.ts";
import { agentIdle, QUIET_MS } from "../src/renderer/terminal/idle.ts";
import { keptByApp, terminalCommand } from "../src/renderer/terminal/keys.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { findLinks, isWebLink } from "../src/shared/links.ts";
import { parsePreferences } from "../src/shared/preferences.ts";
import {
  afterClosing,
  here,
  type Instance,
  type InstanceState,
  keptSessions,
  type LiveSession,
  newlyWaiting,
  nextNumber,
  numberAmong,
  ofLaunch,
  pageOf,
  parsePage,
  placeOf,
  stateCounts,
} from "../src/shared/sessions.ts";

const [en, fr] = [translator("en"), translator("fr")];

const live = (id: string, more: Partial<LiveSession> = {}): LiveSession => ({
  ...{
    id,
    provider: "claude",
    projectId: 1,
    focus: "T-12",
    worksOn: "T-12",
    launch: null,
    instance: null,
    startedAt: 0,
  },
  ...{ activityAt: 0, aliveAt: 0, state: "working", tool: null, activity: null, ...more },
});
const instance = (page: string | null, n: number, state: InstanceState): Instance => ({
  ...{
    key: `${page}#${n}`,
    page,
    provider: "claude",
    n,
    title: null,
    run: 1,
    cwd: null,
    leftOut: [],
    rules: null,
    token: null,
    waiting: null,
    state,
  },
});

describe("pages and their sessions", () => {
  test("the inbox stands for its project, and Settings owns nothing", () => {
    expect(pageOf({ page: "inbox", id: 3 })).toBe("P-3");
    expect(pageOf({ page: "epic", id: 2 })).toBe("E-2");
    expect(pageOf({ page: "topic", id: 12 })).toBe("T-12");
    expect(pageOf({ page: "settings" })).toBeNull();
    expect(parsePage("T-12")).toEqual({ level: "topic", id: 12 });
    for (const wrong of ["T-0", "T-01", "K-1", "T-1 ", "", 3, null]) expect(parsePage(wrong)).toBeNull();
  });

  test("the lowest free number is used again, up to four", () => {
    expect(nextNumber([])).toBe(1);
    expect(nextNumber([1, 3])).toBe(2);
    expect(nextNumber([4, 2, 1])).toBe(3);
    expect(nextNumber([1, 2, 3, 4])).toBeNull();
  });

  test("closing one shows the next, else the one before", () => {
    expect(afterClosing([1, 2, 3], 2)).toBe(3);
    expect(afterClosing([1, 2, 3], 3)).toBe(2);
    expect(afterClosing([1], 1)).toBeNull();
  });

  test("what runs, or waits to be seen again, starts again next time, once a page", () => {
    const all = [
      instance("T-1", 1, { phase: "running" }),
      instance("T-1", 2, { phase: "running" }),
      instance("E-2", 1, { phase: "kept" }),
      instance("P-1", 1, { phase: "ended", code: 0 }),
      instance(null, 1, { phase: "running" }),
    ];
    expect(keptSessions(all)).toEqual(["T-1", "E-2"]);
  });

  test("the preferences take page ids only", () => {
    const { sessions, terminalTextSize } = parsePreferences({
      sessions: ["T-1", "/home/alexandre", "T-1", 4, "P-2"],
      terminalTextSize: 40,
    });
    expect(sessions).toEqual(["T-1", "P-2"]);
    expect(terminalTextSize).toBe(18);
  });
});

describe("live sessions", () => {
  test("they land on their focus, or on their project", () => {
    expect(placeOf(live("a"))).toBe("T-12");
    expect(placeOf(live("a", { focus: null }))).toBe("P-1");
    const all = [live("a", { state: "idle" }), live("b", { state: "waiting" }), live("c", { focus: "E-1" })];
    expect(here(all, "T-12")).toEqual({ state: "waiting", count: 2, agent: "claude" });
    expect(here(all, "P-1")).toBeNull();
  });

  test("the most urgent state comes first", () => {
    const all = [live("a"), live("b", { state: "idle" }), live("c", { state: "waiting" }), live("d")];
    expect(stateCounts(en, all)).toEqual(["1 waiting for you", "2 working", "1 idle"]);
    expect(stateCounts(fr, all)).toEqual(["1 vous attend", "2 au travail", "1 inactive"]);
    expect(stateCounts(en, [])).toEqual([]);
  });

  test("only Acta's sessions that begin to wait flash", () => {
    const before = [live("a", { launch: "x" }), live("b", { launch: "y", state: "waiting" }), live("c")];
    const after = before.map((session): LiveSession => ({ ...session, state: "waiting" }));
    expect(newlyWaiting(before, after).map(({ id }) => id)).toEqual(["a"]);
  });

  test("a session is numbered only beside another of its page", () => {
    const [one, two] = [live("a", { instance: 1 }), live("b", { instance: 2 })];
    expect(numberAmong(one, [one])).toBeNull();
    expect(numberAmong(two, [one, two])).toBe(2);
    expect(numberAmong(one, [one, live("child", { instance: 1 })])).toBeNull();
    expect(numberAmong(one, [one, live("b", { instance: 2, focus: "E-1" })])).toBeNull();
  });

  test("a launch finds its session, never one without a token", () => {
    const all = [live("a"), live("b", { launch: "x" })];
    expect(ofLaunch(all, "x")?.id).toBe("b");
    expect(ofLaunch(all, null)).toBeUndefined();
  });

  test("the detail line says since when, what last and where", () => {
    const now = new Date(2026, 11, 24, 18, 0).getTime();
    const startedAt = new Date(2026, 11, 24, 14, 5).getTime();
    expect(detail(en, "en", live("a", { startedAt, launch: "x", activity: "Fixed the resize" }), now)).toBe(
      "since 14:05, last: Fixed the resize, in Acta’s terminal",
    );
    const earlier = live("a", { startedAt: new Date(2026, 10, 18, 9, 12).getTime(), tool: "Bash" });
    expect(detail(en, "en", earlier, now)).toContain("18 Nov 2026");
    expect(detail(en, "en", earlier, now)).toContain("last tool: Bash, in another terminal");
  });

  test("French chooses its article by the word that follows", () => {
    expect(fr("tool.claude_none", { level_lower: "epic" })).toBe("Pas de Claude Code sur cet epic");
    expect(fr("tool.claude_none", { level_lower: "sujet" })).toBe("Pas de Claude Code sur ce sujet");
  });
});

describe("keys", () => {
  const press = (key: string, mods = "", code = "") => ({
    key,
    code,
    ctrlKey: mods.includes("c"),
    altKey: mods.includes("a"),
    shiftKey: mods.includes("s"),
    metaKey: mods.includes("m"),
  });

  test("Windows and Linux: Acta keeps its own, the rest is Claude Code's", () => {
    const kept = (...args: Parameters<typeof press>) => keptByApp(press(...args), false);
    expect(kept("F6")).toBe(true);
    expect(kept("Tab", "c")).toBe(true);
    expect(kept("`", "c", "Backquote")).toBe(true);
    expect(kept("²", "c", "Backquote")).toBe(true);
    expect(kept("PageDown", "c")).toBe(true);
    expect(kept("K", "cs")).toBe(true);
    expect(kept("=", "c")).toBe(true);
    expect(kept("&", "c", "Digit1")).toBe(true);
    expect(kept("j", "ca", "KeyJ")).toBe(true);
    for (const key of ["k", "c", "v", "j", "-", "_", "z", "o", "r"]) expect(kept(key, "c"), key).toBe(false);
    expect(kept("Tab", "s")).toBe(false);
    expect(kept("Enter", "s")).toBe(false);
    expect(kept("Escape")).toBe(false);
    expect(kept("_", "cs")).toBe(false);
    expect(kept("5", "c", "Digit5")).toBe(false);
  });

  test("macOS: Cmd is Acta's but for undo, Ctrl is Claude Code's", () => {
    const kept = (...args: Parameters<typeof press>) => keptByApp(press(...args), true);
    expect(kept("k", "m")).toBe(true);
    expect(kept("z", "m")).toBe(false);
    expect(kept("k", "c")).toBe(false);
    expect(kept("=", "c")).toBe(false);
    expect(kept("`", "c", "Backquote")).toBe(true);
    // Option changes the character: the key is known by its place.
    expect(kept("∆", "ma", "KeyJ")).toBe(true);
  });

  test("copy, paste and the text size are the terminal's", () => {
    expect(terminalCommand(press("C", "cs"), false)).toBe("copy");
    expect(terminalCommand(press("v", "cs"), false)).toBe("paste");
    expect(terminalCommand(press("c", "c"), false)).toBeNull();
    expect(terminalCommand(press("=", "ca"), false)).toBe("larger");
    expect(terminalCommand(press("-", "ca"), false)).toBe("smaller");
    // AltGr with that key types a character.
    expect(terminalCommand(press("}", "ca"), false)).toBeNull();
    expect(terminalCommand(press("c", "m"), true)).toBe("copy");
    expect(terminalCommand(press("+", "ms"), true)).toBe("larger");
    expect(terminalCommand(press("c", "cs"), true)).toBeNull();
  });
});

describe("whether Claude Code is idle", () => {
  const box = (typed: string) => ["╭──────────╮", `│ > ${typed} │`, "╰──────────╯", "  ? for shortcuts"];
  const idle = (screen: string[], plain = screen, quiet = QUIET_MS) => agentIdle(screen, plain, quiet);

  test("an empty prompt on a still screen is idle", () => {
    expect(idle(box(""))).toBe(true);
    expect(idle(["❯ ", "  ⏵⏵ accept edits on"])).toBe(true);
    // Its hint is dimmed, or whole.
    expect(idle(box('Try "fix the tests"'), box(""))).toBe(true);
    expect(idle(box('Try "fix the tests"'))).toBe(true);
    // An answer above quotes with the same mark.
    expect(idle(["> an earlier message", ...box("")])).toBe(true);
  });

  test("work, a question, typed text or recent output is busy", () => {
    expect(idle(["✻ Thinking (esc to interrupt)", ...box("")])).toBe(false);
    expect(idle(["Do you want to proceed?", "❯ 1. Yes", "  2. No"])).toBe(false);
    expect(idle(["│ ❯ 1. Yes │", ...box("")])).toBe(false);
    expect(idle(box("half a sentence"))).toBe(false);
    expect(idle(box(""), box(""), QUIET_MS - 1)).toBe(false);
    expect(idle(["$ "])).toBe(false);
  });
});

describe("web addresses", () => {
  const found = (text: string) => findLinks(text).map(({ url }) => url);

  test("they are found in text, without its punctuation", () => {
    expect(findLinks("See https://example.com/a?b=1#c, then")).toEqual([
      { start: 4, url: "https://example.com/a?b=1#c" },
    ]);
    expect(found("(https://example.com/a).")).toEqual(["https://example.com/a"]);
    expect(found("https://example.com/a_(b)")).toEqual(["https://example.com/a_(b)"]);
    expect(found("│https://example.com/a│")).toEqual(["https://example.com/a"]);
    expect(found("xhttps://example.com https:// ftp://example.com")).toEqual([]);
  });

  test("only http and https with a host may be opened", () => {
    expect(isWebLink("https://example.com")).toBe(true);
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "https:///a", "https://a b", "ms-word:x", ""]) {
      expect(isWebLink(url), url).toBe(false);
    }
  });
});

test("a program copies only with the focus, just after a key, a text of a sane size", () => {
  const sent = (text: string) => `c;${Buffer.from(text).toString("base64")}`;
  expect(copiedText(sent("déjà vu"), true, 10)).toBe("déjà vu");
  expect(copiedText(sent("x".repeat(64 * 1024)), true, 10)).toHaveLength(64 * 1024);
  expect(copiedText(sent("x".repeat(64 * 1024 + 1)), true, 10)).toBeNull();
  expect(copiedText(sent("a"), false, 10)).toBeNull();
  expect(copiedText(sent("a"), true, 5_001)).toBeNull();
  expect(copiedText("c;?", true, 10)).toBeNull();
  expect(copiedText("c;/w==", true, 10)).toBeNull();
});
