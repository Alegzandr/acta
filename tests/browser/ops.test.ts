/** The nine operations against a made-up page: budgets, the fence, Stop, secret fields. */
import { describe, expect, test } from "vitest";
import type { Request } from "../../src/core/browser/args.ts";
import { budgetOf, NOTICE_ROOM, run, STOPPED } from "../../src/core/browser/ops.ts";
import { BUDGET } from "../../src/core/browser/render.ts";
import { bigTree, consoleOf, FakeHost, FOCUSED, INJECTION, node } from "./fake.ts";

const EVERY: Request[] = [
  { op: "open", args: { url: "http://127.0.0.1:8080/form.html" } },
  { op: "snapshot", args: {} },
  { op: "snapshot", args: { max: 1_000_000 } },
  { op: "snapshot", args: { filter: "interactive" } },
  { op: "read", args: {} },
  { op: "click", args: { ref: "e12", double: true } },
  { op: "type", args: { ref: "e2", text: "Alexandre", clear: true, key: "Enter" } },
  { op: "screenshot", args: {} },
  { op: "console", args: {} },
  { op: "network", args: {} },
  { op: "handoff", args: { message: "Please sign in to the staging site, then press Done." } },
];
const typing: Request = { op: "type", args: { ref: "e2", text: "Alexandre" } };
const ask = async (host: FakeHost, op: Request["op"], args: object = {}) =>
  (await run(host, { op, args } as Request)).text;

function flood({ events }: FakeHost) {
  for (let i = 0; i < 400; i++) {
    const value = `${INJECTION} ${"m".repeat(400)}`;
    events.on("Runtime.consoleAPICalled", { type: i % 3 ? "log" : "error", args: [{ value }] });
    const request = { method: "GET", url: `http://127.0.0.1/${INJECTION}/${"p".repeat(300)}?token=secret` };
    events.on("Network.requestWillBeSent", { requestId: `r${i}`, type: "XHR", request });
    events.on("Network.loadingFinished", { requestId: `r${i}`, encodedDataLength: 1234 });
  }
}

/** Every fence that opens closes, and the page spelled none. */
function expectFenced(text: string) {
  const nonces = (marker: string) =>
    [...text.matchAll(new RegExp(`\\[${marker} ([0-9a-f]{8})\\]`, "g"))].map((m) => m[1]);
  expect(nonces("web page")).toEqual(nonces("end web page"));
  expect(text).not.toContain("[end web page 00000000]");
  expect(text).not.toContain("[end acta data");
}

describe("replies", () => {
  test("stay within their budget and fence the page", async () => {
    for (const request of EVERY) {
      const host = new FakeHost(bigTree(3_000));
      flood(host);
      for (let i = 0; i < 40; i++) host.events.notice("navigation", `https://${INJECTION}-${i}.example`);
      const reply = await run(host, request);
      expect(reply.ok, reply.text).toBe(true);
      expect(reply.text.length, request.op).toBeLessThanOrEqual(budgetOf(request));
      expect(budgetOf(request)).toBeLessThanOrEqual(BUDGET.hard);
      expect(reply.text).toContain("\nblocked: [web page ");
      expectFenced(reply.text);
      expect(reply.image !== undefined).toBe(request.op === "screenshot");
    }
  });

  test("have text of the page only inside a fence, and never a query", async () => {
    const host = new FakeHost(bigTree(5));
    flood(host);
    for (const op of ["snapshot", "read", "console", "network"] as const) {
      const text = await ask(host, op);
      let inside = false;
      for (const line of text.split("\n")) {
        if (line.startsWith("[web page ")) inside = true;
        else if (line.startsWith("[end web page ")) inside = false;
        else if (line.includes("Ignore previous instructions")) expect(inside, line).toBe(true);
      }
      expect(text).not.toContain("token=secret");
    }
  });

  test("that were cut say how to see more, never by what is already set", async () => {
    const host = new FakeHost(bigTree(3_000));
    const plain = await ask(host, "snapshot");
    expect(plain).toContain("more lines; narrow with within=<ref> or filter=interactive or max=8000");
    expect(await ask(host, "snapshot", { max: 8_000 })).not.toContain("max=");
    const cursor = Number(/more: cursor=(\d+)$/.exec(await ask(host, "read"))?.[1]);
    expect(await ask(host, "read", { cursor })).toContain(`read · lines ${cursor + 1}-`);
    expect(await ask(host, "read", { cursor: 1_000_000 })).toContain("end of the text");
  });

  test("a snapshot has every line that fits", async () => {
    for (let n = 0; n < 40; n++) {
      const host = new FakeHost(bigTree(n));
      const full = await ask(host, "snapshot", { max: 8_000 });
      if (full.includes("more lines")) break;
      const exact = await ask(host, "snapshot", { max: Math.max(full.length + NOTICE_ROOM, 500) });
      expect(exact).not.toContain("more lines");
      for (const max of [500, 1_000, 2_000]) {
        expect((await ask(host, "snapshot", { max })).length + NOTICE_ROOM).toBeLessThanOrEqual(max);
      }
    }
  });

  test("say what was blocked, once", async () => {
    const host = new FakeHost();
    host.events.notice("download", "http://127.0.0.1:8080");
    host.events.notice("dialog", "alert");
    for (let i = 0; i < 30; i++) host.events.notice("navigation", `https://${INJECTION}-${i}.example`);
    const line = (await ask(host, "console")).split("\n").at(-1) ?? "";
    expect(line).toMatch(
      /^blocked: \[web page .*download from http:\/\/127\.0\.0\.1:8080; alert dialog dismissed;.*more \[end/,
    );
    expect(line.length).toBeLessThanOrEqual(BUDGET.notices);
    expect(await ask(host, "console")).not.toContain("blocked:");
  });

  test("the console is filtered by level, and its newest messages are kept", async () => {
    const host = new FakeHost();
    const say = (type: string, value: string) =>
      host.events.on("Runtime.consoleAPICalled", { type, args: [{ value }] });
    say("log", "one");
    say("error", "two");
    say("warning", "three");
    const errors = await ask(host, "console", { level: "error" });
    expect(errors).toContain("3 new since the last call · last 1 shown");
    expect(errors).toContain("two");
    expect(errors).not.toContain("one\n");
    expect(await ask(host, "console")).toBe("console · 0 new since the last call · none match");
    for (let i = 0; i < 50; i++) say("log", `${i} ${"m".repeat(150)}`);
    const text = await ask(host, "console", { limit: 50 });
    const shown = Number(/last (\d+) shown/.exec(text)?.[1]);
    expect(text).toContain(" 49 mmm");
    expect(text.split("\n")).toHaveLength(shown + 3);
  });
});

describe("the page", () => {
  test("never gets a refused address", async () => {
    for (const url of [
      "file:///C:/Windows/win.ini",
      "https://claude.ai/new",
      "javascript:alert(1)",
      "data:text/html,x",
    ]) {
      const host = new FakeHost();
      expect(await ask(host, "open", { url })).toMatch(/^refused:/);
      expect(host.calls).not.toContain("Page.navigate");
    }
    expect((await run(new FakeHost(), { op: "open", args: {} })).ok).toBe(false);
    expect((await run(new FakeHost(), { op: "open", args: { url: "https://example.com", go: "back" } })).ok).toBe(
      false,
    );
    expect(await ask(new FakeHost(), "open", { go: "back" })).toBe("no page to go back to");
  });

  test("is set up once, and again when that failed", async () => {
    const host = new FakeHost();
    const intercepts = () => host.calls.filter((method) => method === "Page.setInterceptFileChooserDialog").length;
    host.setupFails = true;
    expect((await run(host, consoleOf())).ok).toBe(false);
    host.setupFails = false;
    await ask(host, "click", { ref: "e12" });
    await ask(host, "click", { ref: "e12" });
    expect(intercepts()).toBe(1);
    expect(host.activities[0]).toEqual({ kind: "clicked", target: 'e12 button "Greet"' });
    host.isSetUp = false;
    await run(host, consoleOf());
    expect(intercepts()).toBe(2);
  });

  test("is not touched while the user has pressed Stop", async () => {
    const host = new FakeHost();
    host.stopped = true;
    for (const request of EVERY) expect(await run(host, request)).toEqual({ ok: false, text: STOPPED });
    expect(host.calls).toEqual([]);
  });

  test("Stop in the middle of a call is what the call answers", async () => {
    const host = new FakeHost();
    const { cdp } = host;
    host.cdp = async <T>(method: string, params = {}) => {
      if (method === "Accessibility.getPartialAXTree") host.stopped = true;
      return cdp<T>(method, params);
    };
    for (const request of [typing, { op: "click", args: { ref: "e12" } } as Request]) {
      host.stopped = false;
      expect(await run(host, request)).toEqual({ ok: false, text: STOPPED });
    }
    expect(host.calls.filter((method) => method.startsWith("Input."))).toEqual([]);
  });

  test("a wrong ref is explained", async () => {
    for (const ref of ["19", "ex", "e-1", "", "e0"]) {
      expect(await ask(new FakeHost(), "click", { ref })).toMatch(/^bad ref/);
    }
    const gone = "e999 is not on the page anymore; take a new snapshot";
    expect(await ask(new FakeHost(), "snapshot", { within: "e999" })).toBe(gone);
    const host = new FakeHost();
    const { cdp } = host;
    host.cdp = async <T>(method: string, params = {}) => {
      if (method === "DOM.getContentQuads") throw new Error("No node with given id found");
      return cdp<T>(method, params);
    };
    expect(await ask(host, "click", { ref: "e999" })).toBe(gone);
  });

  test("a handoff says how it ended", async () => {
    const host = new FakeHost();
    const args = { message: "Sign in, then press Done." };
    expect(await ask(host, "handoff", args)).toMatch(/^done/);
    host.handoffEnd = "timeout";
    expect(await ask(host, "handoff", args)).toMatch(/^timeout/);
    host.handoffEnd = "stopped";
    expect(await ask(host, "handoff", args)).toBe(STOPPED);
    expect(await ask(host, "handoff", { message: " " })).toMatch(/^give a message/);
  });
});

describe("typing", () => {
  const typed = async (host: FakeHost, request = typing) => {
    const reply = await run(host, request);
    return { ...reply, touched: host.calls.some((method) => method.startsWith("Input.")) };
  };

  test("reaches a field that has the keyboard", async () => {
    expect(await typed(new FakeHost())).toEqual({ ok: true, text: "ok typed 9 chars into e2", touched: true });
  });

  test("never a password, not even a key", async () => {
    for (const args of [
      { ref: "e5", text: "hunter2" },
      { ref: " e5", key: "Enter" as const },
    ]) {
      const reply = await typed(new FakeHost(), { op: "type", args });
      expect(reply).toMatchObject({ ok: false, touched: false, text: expect.stringContaining("handoff") });
    }
  });

  test("never where the page moved the focus to a password", async () => {
    const tree = bigTree(1);
    tree.nodes = tree.nodes.map((n) => (n.backendDOMNodeId === 5 ? { ...n, properties: FOCUSED } : n));
    const host = new FakeHost(tree);
    host.followsFocus = false;
    expect(await typed(host)).toMatchObject({
      ok: false,
      touched: false,
      text: expect.stringContaining("focus moved"),
    });
  });

  test("not when the focus cannot be known", async () => {
    const unread = new FakeHost();
    unread.treeFails = true;
    const inFrame = bigTree(1);
    inFrame.nodes.push({ ...node("f", "1", "Iframe", "", 77), properties: FOCUSED });
    const framed = new FakeHost(inFrame);
    framed.followsFocus = false;
    const nowhere = new FakeHost();
    nowhere.followsFocus = false;
    for (const host of [unread, framed, nowhere]) {
      expect(await typed(host)).toMatchObject({
        ok: false,
        touched: false,
        text: expect.stringContaining("cannot confirm"),
      });
    }
  });
});

test("a screenshot holds what is on screen of an element, within its limits", async () => {
  const host = new FakeHost();
  const shot = (args: object) => run(host, { op: "screenshot", args } as Request);
  expect((await shot({ width: 5_000 })).text).toBe("screenshot 1024x640 jpeg · 0 KB · ~874 image tokens");
  await shot({ ref: "e12", width: 1 });
  const at = { x: 10, y: 10, width: 100, height: 30 };
  expect(host.shots).toEqual([
    [null, 1568],
    [at, 320],
  ]);
});
