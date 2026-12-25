/** The web pages of a page of Acta: where a chat may go, what is kept, what is closed, whose keys. */
import { describe, expect, test } from "vitest";
import {
  chatTarget,
  keptAddress,
  nextNumber,
  readKept,
  typedAddress,
  WEB_IDLE_MS,
  webToClose,
  writeKept,
} from "../../src/shared/web.ts";
import { keptCommand } from "../../src/shared/web-keys.ts";

const NONE = { blocked: [] };

test("only claude.ai and its sign-in stay in the chat", () => {
  const cases = {
    panel: [
      ...["https://claude.ai/new", "https://api.claude.ai/x?y=1", "about:blank", "blob:https://claude.ai/1234"],
      ...["https://accounts.google.com/o/oauth2/v2/auth", "https://appleid.apple.com/auth"],
    ],
    outside: [
      ...["https://claude.ai.example.com/login", "https://notclaude.ai/", "https://user@claude.ai@example.com/"],
      ...["http://claude.ai/", "https://claude.ai:8443/", "https://alexandre@claude.ai/"],
      ...["https://github.com/Alexandre/project", "https://evil.accounts.google.com/", "http://accounts.google.com/"],
    ],
    nowhere: [
      ...["file:///C:/Users/Alexandre/x", "javascript:alert(1)", "ms-msdt:/id", "mailto:alexandre@example.com"],
      ...["not a url", "blob:https://example.com/1", "data:text/html,x", "acta://app/index.html"],
    ],
  };
  for (const [target, urls] of Object.entries(cases)) for (const url of urls) expect(chatTarget(url), url).toBe(target);
});

describe("what is kept of a page", () => {
  test("an address without what can be a token", () => {
    expect(keptAddress("browser", "https://example.com/a/b?token=abc#top")).toBe("https://example.com/a/b");
    expect(keptAddress("chat", "https://claude.ai/magic-link?token=x#y")).toBe("https://claude.ai/magic-link");
    for (const url of ["about:blank", "", "file:///x"]) expect(keptAddress("browser", url)).toBe(null);
    expect(keptAddress("chat", "https://accounts.google.com/o/oauth2")).toBe(null);
  });

  test("comes back as it was", () => {
    const chats = [
      { n: 1, address: "https://claude.ai/chat/1" },
      { n: 3, address: null },
    ];
    expect(readKept("chat", writeKept("chat", chats) ?? "", NONE)).toEqual(chats);
    expect(writeKept("browser", chats)).toBe('["https://claude.ai/chat/1"]');
    // The first profile is written as before there were several.
    const browsers = [
      { n: 1, address: "https://a.example/" },
      { n: 2, address: "https://b.example/", profile: "4f" },
    ];
    expect(writeKept("browser", browsers)).toBe('["https://a.example/",["https://b.example/","4f"]]');
    expect(readKept("browser", writeKept("browser", browsers) ?? "", NONE)).toEqual(browsers);
    expect(writeKept("chat", [])).toBe(null);
  });

  test("whatever is wrong is left out", () => {
    const text = '[[1,"https://example.com/"],[1,null],[0,null],[4,null],["2",null],7,[2]]';
    expect(readKept("chat", text, NONE)).toEqual([
      { n: 1, address: null },
      { n: 2, address: null },
    ]);
    const browsers = '["https://claude.ai/","file:///x",3,"http://localhost:5173/","https://example.com/?q=1"]';
    expect(readKept("browser", browsers, NONE).map(({ address }) => address)).toEqual([
      "http://localhost:5173/",
      "https://example.com/",
    ]);
    expect(readKept("chat", "{", NONE)).toEqual([]);
  });
});

test("an address typed without its scheme", () => {
  expect(typedAddress(" example.com/a ")).toBe("https://example.com/a");
  expect(typedAddress("localhost:5173")).toBe("http://localhost:5173");
  expect(typedAddress("127.0.0.1:80")).toBe("http://127.0.0.1:80");
  expect(typedAddress("file:///etc/hosts")).toBe("file:///etc/hosts");
});

test("a page has three of each, the lowest number first", () => {
  expect(nextNumber([])).toBe(1);
  expect(nextNumber([1, 3])).toBe(2);
  expect(nextNumber([1, 2, 3])).toBe(null);
});

test("what is unused is closed, never what is seen or works", () => {
  const now = WEB_IDLE_MS * 2;
  const use = (key: string, age: number, more = {}) => ({
    key,
    onScreen: false,
    busy: false,
    usedAt: now - age,
    ...more,
  });
  expect(webToClose([use("old", WEB_IDLE_MS), use("recent", WEB_IDLE_MS - 1)], now)).toEqual(["old"]);
  const kept = [use("seen", WEB_IDLE_MS * 2, { onScreen: true }), use("busy", WEB_IDLE_MS * 2, { busy: true })];
  expect(webToClose(kept, now)).toEqual([]);
  // The seventh takes the place of the one unused for longest.
  const seven = [...kept, ...["a", "b", "c", "d", "e"].map((key, i) => use(key, 1_000 - i))];
  expect(webToClose(seven, now)).toEqual(["a"]);
});

describe("keys while a web page has the keyboard", () => {
  const press = (key: string, held = "", code = `Key${key.toUpperCase()}`) => ({
    ...{ key, code, ctrlKey: held.includes("C"), shiftKey: held.includes("S") },
    ...{ altKey: held.includes("A"), metaKey: held.includes("M") },
  });
  const digit = (n: number, held: string, key = String(n)) => press(key, held, `Digit${n}`);

  test("those of Acta run its commands", () => {
    const run = (...args: Parameters<typeof press>) => keptCommand(press(...args), false);
    expect(run("K", "CS")).toBe("palette");
    expect(run("H", "CS")).toBe("view.toggle.chat");
    expect(run("J", "CS")).toBe("view.toggle.terminal");
    expect(run("²", "C", "Backquote")).toBe("view.toggle.terminal");
    expect(run("B", "CS")).toBe("area.right");
    expect(run("Tab", "CS", "Tab")).toBe("tab.previous");
    expect(run("F6", "", "F6")).toBe("area.next");
    expect(run("F6", "S", "F6")).toBe("area.previous");
    expect(run("Enter", "CS", "Enter")).toBe("layout.maximize");
    expect(run("PageDown", "C", "PageDown")).toBe("instance.next");
    expect(run("PageUp", "C", "PageUp")).toBe("instance.previous");
    expect(run("PageUp", "CS", "PageUp")).toBe(null);
    expect(run("+", "CS", "Equal")).toBe("zoom.in");
    expect(run("-", "C", "Minus")).toBe("zoom.out");
    // AZERTY: a digit by its place.
    expect(keptCommand(digit(4, "C", "'"), false)).toBe("focus.chat");
    expect(keptCommand(digit(0, "C", "à"), false)).toBe("zoom.reset");
  });

  test("every other key is the page's", () => {
    const none = [
      ...["k", "w", "n", "c", "b", "a", "z"].map((key) => press(key, "C")),
      ...[press("k"), press("k", "CSA"), press("K", "MS"), press("Enter", "C", "Enter"), press("F12", "", "F12")],
      ...[digit(1, ""), digit(5, "C"), digit(2, "CA", "~")],
    ];
    for (const key of none) expect(keptCommand(key, false), JSON.stringify(key)).toBe(null);
  });

  test("macOS has Cmd, and Ctrl for the terminal and the tabs", () => {
    const run = (...args: Parameters<typeof press>) => keptCommand(press(...args), true);
    expect(run("k", "MS")).toBe("palette");
    expect(run("`", "C", "Backquote")).toBe("view.toggle.terminal");
    expect(run("Tab", "C", "Tab")).toBe("tab.next");
    expect(run("K", "CS")).toBe(null);
    expect(run("k", "M")).toBe(null);
  });
});
