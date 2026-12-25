/** The chats and browsers of the app, over views that are made up. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Request } from "../../src/core/browser/args.ts";
import { type Host, run, STOPPED } from "../../src/core/browser/ops.ts";
import * as records from "../../src/core/store/records.ts";
import type { Store } from "../../src/core/store/store.ts";
import { type WebHost, WebManager } from "../../src/main/web/manager.ts";
import type { View, ViewEvents } from "../../src/main/web/view.ts";
import type { Provider } from "../../src/shared/providers.ts";
import { CHATS, WEB_IDLE_MS, type WebKind } from "../../src/shared/web.ts";
import { openStore } from "../helpers.ts";
import { FakeHost } from "./fake.ts";

const HERE = { x: 0, y: 40, width: 500, height: 400 };

class FakeView implements View {
  readonly did: string[] = [];
  readonly page = new FakeHost();
  shown = false;
  closed = false;
  hangs = false;
  readonly events: ViewEvents;
  constructor(events: ViewEvents) {
    this.events = events;
  }
  starts = async () => {};
  start() {
    return this.starts();
  }
  load(url: string) {
    this.did.push(`load ${url}`);
    this.events.moved({ address: url, canBack: true, canForward: false });
    this.events.devtools("Page.loadEventFired", {});
  }
  back() {}
  forward() {}
  reload() {
    this.did.push("reload");
  }
  stopLoading() {
    this.did.push("stop");
  }
  place(at: unknown) {
    this.shown = at !== null;
  }
  focus() {}
  toggleDevTools() {
    this.did.push("devtools");
  }
  awake(on: boolean) {
    this.did.push(on ? "awake" : "asleep");
  }
  async draw() {}
  capture() {
    return this.page.capture(null, 1024);
  }
  cdp(method: string, params?: object): Promise<unknown> {
    return this.hangs ? new Promise(() => {}) : this.page.cdp(method, params);
  }
  close() {
    this.closed = true;
  }
}

const CHAT_HOME = CHATS.claude.home;
let agents: Provider[];
let store: Store;
let page: string;
let views: FakeView[];
let outside: string[];
/** The names of the profiles, null while there is only one. */
let known: Map<string, string | null>;
let selected: string[];
let host: WebHost;
let manager: WebManager;
const settle = () => vi.advanceTimersByTimeAsync(0);
const shown = (key: string | null) => {
  const found = manager.state.instances.find((i) => i.key === key);
  if (!found) throw new Error(`no ${key}`);
  return found;
};
const opened = async (kind: WebKind, at = page) => {
  const key = manager.add(kind, at) ?? "";
  manager.place(key, HERE);
  if (kind === "browser") manager.go(key, "http://localhost/");
  await settle();
  return { key, view: views.at(-1) as FakeView };
};
const call = (n: number, request: object) => run(manager.host(page, n) as Host, request as Request);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  store = openStore();
  page = `P-${records.createProject(store, { title: "Alexandre" }, "human")}`;
  agents = ["claude"];
  views = [];
  outside = [];
  known = new Map([["main", null]]);
  selected = [];
  host = {
    store,
    agents: () => agents,
    create: (_kind, events) => {
      const view = new FakeView(events);
      views.push(view);
      return view;
    },
    clear: async () => {},
    profiles: { last: () => "main", used: () => {}, has: (id) => known.has(id), nameOf: (id) => known.get(id) ?? null },
    select: (key) => void selected.push(key),
    exposed: () => false,
    pageOfLaunch: () => page,
    outside: (url) => outside.push(url),
    ...{ changed: () => {}, focused: () => {}, command: () => {} },
  };
  manager = new WebManager(host);
});
afterEach(() => {
  manager.dispose();
  vi.useRealTimers();
});

test("a chat of another provider stays on its own site, and closes when its agent is turned off", async () => {
  expect(manager.add("chat", page, "codex")).toBe(null);
  agents = ["claude", "codex", "gemini"];
  // Google signs nobody in inside another app.
  expect(manager.add("chat", page, "gemini")).toBe(null);
  const key = manager.add("chat", page, "codex") ?? "";
  manager.place(key, HERE);
  await settle();
  const view = views.at(-1) as FakeView;
  expect(view.did).toEqual(["load https://chatgpt.com/"]);
  expect(view.events.allows("https://auth.openai.com/authorize", false)).toBe(true);
  expect(view.events.allows("https://claude.ai/new", false)).toBe(false);
  const again = new WebManager(host);
  expect(again.state.instances).toMatchObject([{ site: "codex", n: 1 }]);
  again.dispose();
  agents = ["claude"];
  manager.closeUnused();
  expect(manager.state.instances).toEqual([]);
  // Kept by an Acta that ended before it was turned off.
  store.setLocalValue(`chat.instances.${page}`, '[[1,null,"codex"],[2,null]]');
  const later = new WebManager(host);
  expect(later.state.instances).toMatchObject([{ site: "claude", n: 2 }]);
  later.dispose();
});

test("a chat opens when it is shown, and stays on claude.ai", async () => {
  const key = manager.add("chat", page);
  expect(views).toHaveLength(0);
  manager.place(key ?? "", HERE);
  await settle();
  const [view] = views as [FakeView];
  expect(view.did).toEqual([`load ${CHAT_HOME}`]);
  expect(shown(key)).toMatchObject({ phase: "open", address: CHAT_HOME });
  const { events } = view;
  expect(events.allows("https://example.com/", false)).toBe(false);
  expect(events.allows("https://example.com/", true)).toBe(true);
  expect(events.allows("file:///etc/passwd", true)).toBe(false);
  events.refused("https://example.com/", false, true);
  events.refused("https://example.com/frame", true, false);
  events.refused("file:///etc/passwd", false, true);
  events.popup("https://claude.ai/share/1", true);
  events.popup("javascript:alert(1)", true);
  expect(outside).toEqual(["https://example.com/", "https://claude.ai/share/1"]);
  expect(shown(key).leaving).toBe(null);
  // Nothing shows that the user did it: Acta asks.
  events.popup("javascript:alert(1)", false);
  expect(shown(key).leaving).toBe(null);
  events.popup("https://example.com/2", false);
  expect(shown(key).leaving).toBe("https://example.com/2");
  expect(outside).toHaveLength(2);
  // Never another one than the user read.
  events.popup("https://example.com/3", false);
  expect(shown(key).leaving).toBe("https://example.com/2");
  manager.answer(key ?? "", "https://example.com/3", true);
  expect(outside).toHaveLength(2);
  manager.answer(key ?? "", "https://example.com/2", true);
  manager.answer(key ?? "", "https://example.com/2", true);
  expect(outside.slice(2)).toEqual(["https://example.com/2"]);
  expect(shown(key).leaving).toBe(null);
  // A site that the user said no to asks no more, nor does anyone after a few.
  events.popup(`https://example.com/${"a".repeat(9_000)}`, false);
  expect(shown(key).leaving).toBe(null);
  for (const n of [1, 2, 3, 4, 5]) {
    events.popup(`https://${n}.example.com/`, false);
    manager.answer(key ?? "", `https://${n}.example.com/`, false);
    events.popup(`https://${n}.example.com/again`, false);
    expect(shown(key).leaving).toBe(null);
  }
  events.popup("https://6.example.com/", false);
  expect(shown(key).leaving).toBe(null);
  expect(outside).toHaveLength(3);
  manager.toggleDevTools(key ?? "");
  expect(view.did).not.toContain("devtools");
});

test("a browser without an address takes no memory", async () => {
  manager.place(manager.add("browser", page) ?? "", HERE);
  await settle();
  expect(views).toHaveLength(0);
});

test("a browser stays where it was when a page sends it where it may not go", async () => {
  const { key, view } = await opened("browser");
  view.events.failed("http://localhost/", "ERR_CONNECTION_REFUSED");
  view.load = () => view.events.refused("https://claude.ai/x", false, false);
  manager.go(key, "http://localhost/redirect");
  expect(shown(key)).toMatchObject({ address: "http://localhost/", error: null });
});

test("a browser opens nothing that Acta blocks, and says so once", async () => {
  const { key, view } = await opened("browser");
  expect(manager.go(key, "claude.ai/new")).toBe(false);
  expect(manager.go(key, "file:///etc/passwd")).toBe(false);
  expect(manager.go(key, "localhost:5173")).toBe(true);
  expect(view.did.at(-1)).toBe("load http://localhost:5173/");
  view.events.popup("https://example.com/a", false);
  expect(view.did.at(-1)).toBe("load https://example.com/a");
  view.events.popup("https://claude.ai/", false);
  view.events.refused("mailto:alexandre@example.com", false, false);
  view.events.refused("https://sub.anthropic.com/x?token=1", true, false);
  expect(outside).toEqual([]);
  const { text } = await call(1, { op: "network", args: {} });
  expect(text).toMatch(/new window opened here instead: https:\/\/example.com; pop-up to https:\/\/claude.ai;/);
  expect(text).toMatch(/mailto: link to another application; navigation to https:\/\/sub.anthropic.com \[end/);
  expect((await call(1, { op: "network", args: {} })).text).not.toContain("blocked:");
});

test("three on a page, and a closed one gives its number back", async () => {
  const keys = [1, 2, 3].map(() => manager.add("browser", page));
  expect(manager.add("browser", page)).toBe(null);
  expect(() => manager.open(page, "launch:x", "x")).toThrow("3 is the most on one page");
  manager.close(keys[1] ?? "");
  expect(manager.open(page, "launch:x", "x")).toBe(2);
  expect(manager.browsers(page)).toEqual([
    { n: 1, opener: null },
    { n: 2, opener: "launch:x" },
    { n: 3, opener: null },
  ]);
  expect(manager.add("chat", "T-999")).toBe(null);
  expect(() => manager.open("T-999", "launch:x", "x")).toThrow("no T-999");
});

test("addresses come back after a restart, encrypted and without what can be a token", async () => {
  const { view } = await opened("browser");
  view.load("https://example.com/a?token=secret#x");
  const chat = await opened("chat");
  chat.view.load("https://claude.ai/chat/1");
  manager.dispose();
  expect(views.every(({ closed }) => closed)).toBe(true);
  manager = new WebManager(host);
  expect(manager.state.instances.map(({ kind, address, phase }) => [kind, address, phase])).toEqual([
    ["chat", "https://claude.ai/chat/1", "closed"],
    ["browser", "https://example.com/a", "closed"],
  ]);
});

test("a database that is busy at the start does not keep the browsers from being there", async () => {
  const { view } = await opened("browser");
  view.load("https://example.com/a");
  // Kept for a record that is gone.
  store.setLocalValue("browser.addresses.T-999", "[]");
  const busy = vi.spyOn(store, "setLocalValue").mockImplementation(() => {
    throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
  });
  manager.dispose();
  manager = new WebManager(host);
  busy.mockRestore();
  expect(manager.state.instances).toMatchObject([{ address: "https://example.com/a" }]);
});

test("one that nobody uses is closed, and comes back where it was", async () => {
  const { key, view } = await opened("browser");
  view.load("https://example.com/a?q=1");
  manager.place(key, null);
  expect(view.shown).toBe(false);
  await vi.advanceTimersByTimeAsync(WEB_IDLE_MS - 1_000);
  expect(view.closed).toBe(false);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(view.closed).toBe(true);
  expect(shown(key).phase).toBe("closed");
  // For Claude Code too.
  expect((await call(1, { op: "read", args: {} })).ok).toBe(true);
  expect(views[1]?.did).toEqual(["load https://example.com/a?q=1", "awake"]);
  manager.busy(page, 1, false);
  expect(views[1]?.did.at(-1)).toBe("asleep");
});

test("six are open at most, never closing one on screen", async () => {
  const other = `P-${records.createProject(store, { title: "Second" }, "human")}`;
  const keys: string[] = [];
  for (const at of [page, other]) {
    for (const kind of ["chat", "browser", "browser"] as const) {
      const { key } = await opened(kind, at);
      keys.push(key);
      if (keys.length > 1) manager.place(key, null);
      await vi.advanceTimersByTimeAsync(10);
    }
  }
  expect(views.map(({ closed }) => closed)).toEqual([false, false, false, false, false, false]);
  await opened("chat", other);
  expect(views.map(({ closed }) => closed)).toEqual([false, true, false, false, false, false, false]);
});

test("Stop ends what runs and refuses the rest until Resume", async () => {
  const { key, view } = await opened("browser");
  view.hangs = true;
  const running = call(1, { op: "read", args: {} });
  await settle();
  manager.stop(key, true);
  expect(await running).toEqual({ ok: false, text: STOPPED });
  expect(view.did).toContain("stop");
  view.hangs = false;
  expect((await call(1, { op: "open", args: { url: "http://localhost/" } })).text).toBe(STOPPED);
  manager.stop(key, false);
  expect((await call(1, { op: "read", args: {} })).ok).toBe(true);
});

test("a handoff waits for Done, Stop or the end of its time", async () => {
  const { key } = await opened("browser");
  const ask = async () => {
    const reply = call(1, { op: "handoff", args: { message: "Sign in" } });
    await settle();
    expect(shown(key).handoff).toBe("Sign in");
    return reply;
  };
  const answer = async (act: () => unknown) => {
    const reply = ask();
    await settle();
    await act();
    const { text } = await reply;
    expect(shown(key).handoff).toBe(null);
    return text;
  };
  expect(await answer(() => manager.done(key))).toContain("done: the user finished");
  expect(await answer(() => vi.advanceTimersByTimeAsync(600_000))).toContain("timeout");
  expect(await answer(() => manager.host(page, 1)?.abandon())).toContain("timeout");
  expect(await answer(() => manager.stop(key, true))).toBe(STOPPED);
});

test("Stop while the browser opens again: nothing is done after it", async () => {
  const { key, view } = await opened("browser");
  manager.place(key, null);
  await vi.advanceTimersByTimeAsync(WEB_IDLE_MS + 1_000);
  expect(view.closed).toBe(true);
  let made: FakeView | undefined;
  const { create } = host;
  // Its address never finishes loading.
  host.create = (kind, events) => {
    made = create(kind, events, "main", "") as FakeView;
    made.load = () => {};
    return made;
  };
  for (const resumes of [false, true]) {
    const running = call(1, { op: "open", args: { url: "http://localhost/two" } });
    await vi.advanceTimersByTimeAsync(3_000);
    manager.stop(key, true);
    if (resumes) manager.stop(key, false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await running).text).toContain("stopped by the user");
    expect(made?.page.calls).not.toContain("Page.navigate");
    expect(shown(key).handoff).toBe(null);
    manager.stop(key, false);
    manager.place(key, null);
    await vi.advanceTimersByTimeAsync(WEB_IDLE_MS + 1_000);
  }
});

test("a page that closes itself leaves a browser that can open again", async () => {
  const { key, view } = await opened("browser");
  view.awake = () => {
    if (view.closed) throw new Error("Object has been destroyed");
  };
  manager.busy(page, 1, true);
  view.events.gone();
  manager.busy(page, 1, false);
  expect(shown(key)).toMatchObject({ phase: "failed", busy: false });
  expect((await call(1, { op: "read", args: {} })).ok).toBe(true);
  expect(views).toHaveLength(2);
});

test("a page that closes itself gives way to the one before it, whatever opens it", async () => {
  const { key, view } = await opened("browser");
  const { create } = host;
  host.create = (kind, events) => {
    const made = create(kind, events, "main", "") as FakeView;
    const load = made.load.bind(made);
    made.load = (url) => {
      load(url);
      if (url.endsWith("/closes")) events.closedItself();
    };
    return made;
  };
  // Opened by a page, and by the address field after a page.
  view.events.popup("http://localhost/closes", false);
  view.events.closedItself();
  await settle();
  expect(shown(key)).toMatchObject({ phase: "open", address: "http://localhost/" });
  manager.go(key, "http://localhost/closes");
  await settle();
  expect(shown(key)).toMatchObject({ phase: "open", address: "http://localhost/" });
  const reply = call(1, { op: "open", args: { url: "http://localhost/two" } });
  await vi.advanceTimersByTimeAsync(16_000);
  expect((await reply).ok).toBe(true);
  // One that comes after nothing.
  const alone = manager.add("browser", page) ?? "";
  manager.place(alone, HERE);
  manager.go(alone, "http://localhost/closes");
  await settle();
  expect(shown(alone)).toMatchObject({ phase: "closed", address: "" });
});

test.each(["browser", "chat"] as const)(
  "a %s whose page closes itself each time is not opened for ever",
  async (kind) => {
    const { create } = host;
    // It moves, or opens a window here, before it closes: there is always something to go back to.
    let n = 0;
    host.create = (made, events) => {
      const view = create(made, events, "main", "") as FakeView;
      view.load = (url) => {
        events.moved({ address: url, canBack: false, canForward: false });
        events.moved({ address: `${url}#${n++}`, canBack: false, canForward: false });
        setTimeout(() => events.closedItself(), 100);
      };
      return view;
    };
    const { key } = await opened(kind);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(views).toHaveLength(3);
    // The user can still ask for it, and Claude Code go elsewhere.
    expect(shown(key).phase).toBe("failed");
    expect(shown(key).address).not.toBe("");
    manager.reload(key);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(views).toHaveLength(4);
    expect(shown(key)).toMatchObject({ phase: kind === "chat" ? "failed" : "closed", address: "" });
  },
);

test("a call does not wait for a page that closed itself", async () => {
  const { view } = await opened("browser");
  const { cdp } = view;
  view.cdp = async (method, params) => {
    const answer = await cdp.call(view, method, params);
    if (method !== "Page.navigate") return answer;
    setTimeout(() => view.events.closedItself(), 100);
    return { loaderId: "1" };
  };
  const reply = call(1, { op: "open", args: { url: "http://localhost/closes" } });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await reply).toMatchObject({ ok: false, text: expect.stringContaining("the page closed itself") });
});

test("a view that never starts is given up, and tried again", async () => {
  const { create } = host;
  host.create = (kind, events) => {
    const view = create(kind, events, "main", "") as FakeView;
    view.starts = () => new Promise(() => {});
    return view;
  };
  const { key } = await opened("browser");
  expect(shown(key).phase).toBe("starting");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(shown(key).phase).toBe("failed");
  host.create = create;
  manager.reload(key);
  await settle();
  expect(shown(key).phase).toBe("open");
});

test("a page that does not answer does not hold a call for long", async () => {
  const { key, view } = await opened("browser");
  view.hangs = true;
  const reply = call(1, { op: "read", args: {} });
  await vi.advanceTimersByTimeAsync(10_000);
  expect((await reply).text).toContain("no answer in 10 s");
  const closed = call(1, { op: "read", args: {} });
  await settle();
  manager.close(key);
  expect((await closed).text).toBe(STOPPED);
});

test("what cannot be opened says why, and can be tried again", async () => {
  const { key, view } = await opened("chat");
  view.events.failed("https://claude.ai/new", "ERR_NAME_NOT_RESOLVED");
  expect(shown(key)).toMatchObject({ phase: "open", error: "ERR_NAME_NOT_RESOLVED" });
  expect(view.shown).toBe(false);
  manager.reload(key);
  expect(shown(key).error).toBe(null);
  expect(view.shown).toBe(true);
  view.events.gone();
  expect(shown(key).phase).toBe("failed");
  manager.reload(key);
  await settle();
  expect(views).toHaveLength(2);
  expect(shown(key).phase).toBe("open");
});

test("no browser while a debugging port is open on Acta, chats are not concerned", async () => {
  host.exposed = () => true;
  const { key } = await opened("browser");
  expect(views).toHaveLength(0);
  expect(shown(key).phase).toBe("refused");
  expect((await call(1, { op: "read", args: {} })).text).toContain("a debugging port is configured");
  expect(shown((await opened("chat")).key).phase).toBe("open");
});

test("clearing closes them all and forgets their addresses", async () => {
  await opened("chat");
  const { key } = await opened("browser");
  let finish = () => {};
  host.clear = () => new Promise((resolve) => (finish = resolve));
  const cleared = manager.clear("chat");
  expect(manager.state.instances.map((i) => i.key)).toEqual([key]);
  // One opened meanwhile would write in what is deleted.
  const { key: next } = await opened("chat");
  expect(shown(next).phase).not.toBe("open");
  finish();
  expect(await cleared).toBe(true);
  await settle();
  expect(shown(next).phase).toBe("open");
  expect(store.localValue(`chat.instances.${page}`)).toBe('[[1,"https://claude.ai/new"]]');
  host.clear = async () => {
    throw new Error("in use");
  };
  expect(await manager.clear("chat")).toBe(false);
});

test("another profile opens the page again with its sign-ins, and is kept", async () => {
  known = new Map([
    ["main", "Main"],
    ["4f", "Admin"],
  ]);
  const { key, view } = await opened("browser");
  expect(manager.setProfile(key, "none")).toBe(false);
  expect(manager.setProfile(key, "4f")).toBe(true);
  await settle();
  expect(view.closed).toBe(true);
  expect(views).toHaveLength(2);
  expect(views.at(-1)?.did).toContain("load http://localhost/");
  expect(shown(key)).toMatchObject({ profile: "4f", address: "http://localhost/", phase: "open" });
  // Deleted: the browser stays, in the first one.
  manager.leaveProfile("4f");
  await settle();
  expect(shown(key)).toMatchObject({ profile: "main", address: "http://localhost/" });
  const chat = await opened("chat");
  expect(manager.setProfile(chat.key, "4f")).toBe(false);
});

test("another profile while the browser starts: it opens there", async () => {
  known.set("4f", "Admin");
  const create = host.create;
  let slow = true;
  host.create = (...given) => {
    const view = create(...given);
    if (slow) view.start = () => new Promise((done) => setTimeout(done, 5_000));
    return view;
  };
  const key = manager.add("browser", page) ?? "";
  manager.place(key, HERE);
  manager.go(key, "http://localhost/");
  await settle();
  slow = false;
  expect(manager.setProfile(key, "4f")).toBe(true);
  await settle();
  expect(shown(key)).toMatchObject({ profile: "4f", phase: "open" });
  // The first one ends, and changes nothing.
  await vi.advanceTimersByTimeAsync(6_000);
  expect(shown(key)).toMatchObject({ profile: "4f", phase: "open" });
  expect(views.map(({ closed }) => closed)).toEqual([true, false]);
});

test("only a profile that is there is cleared", async () => {
  const cleared: string[] = [];
  host.clear = async (_kind, profile) => void cleared.push(profile);
  expect(await manager.clear("browser", "../..")).toBe(false);
  expect(await manager.clear("chat", "../..")).toBe(false);
  expect(await manager.clear("browser")).toBe(true);
  expect(cleared).toEqual(["main"]);
});

test("what an extension opens comes beside its page, in the same profile, never elsewhere", async () => {
  known.set("4f", "Admin");
  const { key } = await opened("browser");
  manager.setProfile(key, "4f");
  await settle();
  const beside = manager.openBeside(key, "http://localhost/other", true, true);
  await settle();
  const other = (await beside) ?? "";
  expect(shown(other)).toMatchObject({ profile: "4f", address: "http://localhost/other" });
  expect(selected).toEqual([other]);
  expect(await manager.openBeside(key, "https://claude.ai/", true, true)).toBe(null);
  expect(await manager.openBeside(key, "file:///etc/passwd", true, true)).toBe(null);
});
