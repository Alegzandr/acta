/** Who reaches which browser, and the handshake. */
import { duplexPair } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, test } from "vitest";
import type { Reply, Request } from "../../src/core/browser/args.ts";
import { browsersLine, IN_USE, NO_PAGE, Server } from "../../src/core/browser/server.ts";
import { Conn, endpoint, greetServer, type Hello, PROTOCOL, proof, REPLY_MAX } from "../../src/core/browser/wire.ts";
import { consoleOf, FakeHost, FakePages } from "./fake.ts";

const KEY = Buffer.alloc(32, 9);
const NOBODY: Hello = { session: null, page: null, launch: null, agent: "claude" };
/** A session that the terminal `launch` of `page` started. */
const from = (page: string, launch: string): Hello => ({
  session: page,
  page,
  launch: `${page}/${launch}`,
  agent: "claude",
});

async function connect(server: Server, hello: Hello, key = KEY) {
  const [mine, theirs] = duplexPair();
  const served = server.serve(theirs).catch((error: Error) => error.message);
  const conn = new Conn(mine, REPLY_MAX);
  await greetServer(conn, key, hello);
  const call = async (request: object) => {
    conn.send(request);
    return (await conn.receive()) as unknown as Reply;
  };
  return { conn, stream: mine, served, call, look: (browser?: number) => call(consoleOf(browser ? { browser } : {})) };
}
const firstLine = ({ text }: Reply) => text.split("\n")[0];
const handoff = { op: "handoff", args: { message: "Sign in, then press Done." } } as Request;

describe("browsers of a page", () => {
  test("each session drives its own, by default", async () => {
    const server = new Server(new FakePages(), KEY);
    const a = await connect(server, from("T-42", "a"));
    const b = await connect(server, from("T-42", "b"));
    expect(firstLine(await a.look())).toBe("browsers: 1 (yours)");
    expect(firstLine(await b.look())).toBe("browsers: 2 (yours), 1");
    expect(firstLine(await a.look())).toBe("browsers: 1 (yours), 2");
  });

  test("others are reached by number, never those of another page", async () => {
    const pages = new FakePages();
    pages.add("T-42");
    pages.add("T-51");
    pages.add("T-51");
    const server = new Server(pages, KEY);
    const a = await connect(server, from("T-42", "a"));
    expect(firstLine(await a.look(1))).toBe("browsers: 1");
    expect(await a.look(2)).toEqual({ ok: false, text: "no browser 2 on this page; browsers: 1" });
    expect(await (await connect(server, NOBODY)).look()).toEqual({ ok: false, text: NO_PAGE });
  });

  test("the limit of a page is one line", async () => {
    const server = new Server(new FakePages(), KEY);
    for (const launch of ["a", "b", "c"]) await (await connect(server, from("E-3", launch))).look();
    const last = await connect(server, from("E-3", "d"));
    expect(await last.look()).toEqual({ ok: false, text: "3 is the most on one page" });
  });

  test("a launch token decides the page, whatever the session names", async () => {
    const pages = new FakePages();
    pages.add("T-42");
    pages.add("T-51");
    pages.launches.set("real", "T-42");
    const server = new Server(pages, KEY);
    const forged = await connect(server, { session: "T-51", page: "T-51", launch: "real", agent: "claude" });
    expect((await forged.look(1)).ok).toBe(true);
    expect(pages.seen).toEqual(["T-42/1 T-51"]);
    const unknown = await connect(server, { session: null, page: "T-51", launch: "gone", agent: "claude" });
    expect(await unknown.look(1)).toEqual({ ok: false, text: NO_PAGE });
    const outside = await connect(server, { session: null, page: "T-51", launch: null, agent: "codex" });
    expect((await outside.look(1)).ok).toBe(true);
    const lost = await connect(server, { ...NOBODY, agent: "codex" });
    expect((await lost.look()).text).toBe(NO_PAGE.replace("Claude Code", "Codex"));
  });

  test("the caller's own comes first", () => {
    const list = [
      { n: 1, opener: null },
      { n: 2, opener: "me" },
      { n: 3, opener: "other" },
    ];
    expect(browsersLine(list, "me")).toBe("browsers: 2 (yours), 1, 3");
    expect(browsersLine([], "me")).toBe("browsers: none");
    const named = [
      { n: 1, opener: null, profile: "Sales" },
      { n: 2, opener: "me", profile: "Admin" },
    ];
    expect(browsersLine(named, "me")).toBe('browsers: 2 (yours, profile "Admin"), 1 (profile "Sales")');
  });
});

describe("one session drives a browser at a time", () => {
  test("until its connection ends", async () => {
    const pages = new FakePages();
    pages.add("T-42");
    const server = new Server(pages, KEY);
    const a = await connect(server, from("T-42", "a"));
    const b = await connect(server, from("T-42", "b"));
    await a.look(1);
    expect(await b.look(1)).toEqual({ ok: false, text: IN_USE });
    a.stream.end();
    await a.served;
    expect((await b.look(1)).ok).toBe(true);
    b.stream.end();
    await b.served;
    expect(pages.seen).toEqual(["T-42/1 T-42", "T-42/1 -", "T-42/1 T-42", "T-42/1 -"]);
  });

  test("a long call keeps it, an idle session does not", async () => {
    const pages = new FakePages();
    const host = new FakeHost();
    host.handoffMs = 300;
    pages.add("T-1", null, host);
    const server = new Server(pages, KEY, { idle: 50 });
    const a = await connect(server, from("T-1", "a"));
    const b = await connect(server, from("T-1", "b"));
    const waiting = a.call({ ...handoff, args: { ...handoff.args, browser: 1 } });
    await sleep(120);
    expect((await b.look(1)).text).toBe(IN_USE);
    expect((await waiting).ok).toBe(true);
    await sleep(80);
    expect((await b.look(1)).ok).toBe(true);
  });
});

describe("the connection", () => {
  test("a line too long, or no operation, is refused and the next one answered in step", async () => {
    const server = new Server(new FakePages(), KEY);
    const { stream, conn, call, look } = await connect(server, from("T-1", "a"));
    stream.write(`{"op":"type","args":{"ref":"e2","text":"${"a".repeat(600_000)}"}}\n`);
    expect(((await conn.receive()) as unknown as Reply).text).toMatch(/^bad request/);
    expect((await call({ op: "eval", args: { script: "document.cookie" } })).text).toMatch(/^bad request/);
    expect((await call({ op: "type", args: { ref: "e2", text: "a".repeat(3_000) } })).text).toContain("at most 2000");
    expect((await look()).ok).toBe(true);
  });

  test("without the vault, its tools say so and the others go on", async () => {
    const { call, look } = await connect(new Server(new FakePages(), KEY), from("T-1", "a"));
    expect(await call({ op: "vault_list", args: {} })).toEqual({ ok: false, text: "Acta's vault is not available" });
    expect((await call({ op: "vault_list", args: { query: "a".repeat(500) } })).text).toContain("at most 200");
    expect((await look()).ok).toBe(true);
  });

  test("without the key, neither side is believed", async () => {
    const pages = new FakePages();
    const server = new Server(pages, KEY);
    const [mine, theirs] = duplexPair();
    const served = expect(server.serve(theirs)).rejects.toThrow("not authenticated");
    const client = greetServer(new Conn(mine, REPLY_MAX), Buffer.alloc(32, 2), from("T-1", "a"));
    await expect(client).rejects.toThrow("the app refused this client: not authenticated");
    await served;
    expect(pages.seen).toEqual([]);

    const [ours, squatter] = duplexPair();
    const fake = new Conn(squatter, REPLY_MAX);
    fake.send({ protocol: PROTOCOL, nonce: "ab".repeat(32) });
    const believed = expect(greetServer(new Conn(ours, REPLY_MAX), KEY, NOBODY)).rejects.toThrow("not the Acta app");
    const hello = await fake.receive();
    // Its own proof given back is not the server's.
    fake.send({ mac: hello.mac });
    await believed;
  });

  test("another version says to reopen Acta, and gets no proof", async () => {
    const [mine, theirs] = duplexPair();
    const other = new Conn(theirs, REPLY_MAX);
    other.send({ protocol: "acta-agent-browser/1", nonce: "00".repeat(32) });
    const conn = new Conn(mine, REPLY_MAX);
    await expect(greetServer(conn, KEY, NOBODY)).rejects.toThrow("another version; ask the user to quit and reopen");
    mine.end();
    await expect(other.receive()).rejects.toThrow("closed");
  });

  test("proofs do not cross", () => {
    const [s, c] = [Buffer.alloc(32, 2), Buffer.alloc(32, 3)];
    const all = [proof(KEY, "client", s, c), proof(KEY, "server", s, c), proof(KEY, "client", c, s)];
    expect(new Set(all.map((mac) => mac.toString("hex"))).size).toBe(3);
  });

  test("the name depends on the key and the directory, and fits", () => {
    const names = [
      endpoint("C:\\a", KEY, "windows"),
      endpoint("C:\\b", KEY, "windows"),
      endpoint("C:\\a", Buffer.alloc(32), "windows"),
    ];
    expect(new Set(names).size).toBe(3);
    expect(names[0]).toMatch(/^\\\\\.\\pipe\\acta-browser-[0-9a-f]{32}$/);
    expect(endpoint("/home/alexandre/.local/share/acta/store", KEY, "linux")).toBe(
      "/home/alexandre/.local/share/acta/store/browser.sock",
    );
    expect(endpoint(`/home/${"a".repeat(120)}`, KEY, "linux")).toMatch(/acta-[0-9a-f]{32}\.sock$/);
  });
});

test("a session that goes away ends what it was waiting for", async () => {
  const pages = new FakePages();
  pages.add("T-42");
  const host = pages.host("T-42", 1) as FakeHost;
  let abandoned = 0;
  let done = (_end: "timeout") => {};
  host.handoff = () => new Promise((resolve) => (done = resolve));
  host.abandon = () => {
    abandoned++;
    done("timeout");
  };
  const server = new Server(pages, KEY);
  const a = await connect(server, from("T-42", "a"));
  void a.call({ ...handoff, args: { ...handoff.args, browser: 1 } }).catch(() => {});
  await sleep(20);
  a.stream.end();
  await a.served;
  expect(abandoned).toBe(1);
  const b = await connect(server, from("T-42", "b"));
  expect((await b.look(1)).ok).toBe(true);
});
