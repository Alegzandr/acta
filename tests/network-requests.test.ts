/** Acta's requests through a proxy, with a made-up Chromium: who gets the password, and how often. */
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { beforeEach, expect, test, vi } from "vitest";
import type { StoredProxy } from "../src/core/net/settings.ts";
import type { Store } from "../src/core/store/store.ts";
import type { NetworkAnswer } from "../src/shared/network.ts";

type Login = { isProxy: boolean; scheme: string; host: string; port: number };
/** What the proxy or the server does with one request. */
type Play = (request: FakeRequest) => void;

class FakeRequest extends EventEmitter {
  url: string;
  headers: Record<string, string>;
  sent: string[] = [];
  constructor(url: string, headers: Record<string, string>) {
    super();
    this.url = url;
    this.headers = headers;
  }
  end() {
    chromium.requests.push(this);
    setTimeout(() => chromium.play(this));
  }
  abort() {}
  /** Asks to sign in; the answer is what was sent. */
  ask(login: Partial<Login> = {}): string | null {
    let given: string | null = null;
    const at = { isProxy: true, scheme: "basic", host: "proxy.example.com", port: 8080, ...login };
    this.emit("login", at, (username?: string, password?: string) => {
      given = username === undefined ? null : `${username}:${password}`;
    });
    if (given) this.sent.push(given);
    return given;
  }
  answer(statusCode: number, headers: Record<string, string> = {}) {
    this.emit("response", Object.assign(Readable.from([]), { statusCode, headers }));
  }
}

const chromium = vi.hoisted(() => ({
  requests: [] as FakeRequest[],
  play: (() => {}) as Play,
  /** Hosts that go around the proxy. */
  direct: [] as string[],
  proxy: "PROXY proxy.example.com:8080",
  cleared: 0,
  verify: null as ((request: object, answer: (code: number) => void) => void) | null,
}));
vi.mock("electron", () => ({
  net: { request: ({ url, headers }: FakeRequest) => new FakeRequest(url, headers) },
  session: {
    defaultSession: {
      setProxy: async () => {},
      closeAllConnections: async () => {},
      forceReloadProxyConfig: async () => {},
      clearAuthCache: async () => void chromium.cleared++,
      resolveProxy: async (url: string) =>
        chromium.direct.includes(new URL(url).hostname) ? "DIRECT" : chromium.proxy,
      setCertificateVerifyProc: (proc: typeof chromium.verify) => {
        chromium.verify = proc;
      },
    },
  },
}));
const settings = vi.hoisted(() => ({
  stored: null as StoredProxy | null,
  entry: { id: 1, updatedAt: 1, secrets: [] as object[] },
}));
vi.mock("../src/core/net/settings.ts", async (original) => ({
  ...(await original<object>()),
  followedProxy: () => settings.stored,
  proxyEntry: () => (settings.stored?.password_kept ? settings.entry : null),
}));
vi.mock("../src/core/net/system-bypass.ts", () => ({ systemBypass: async () => ["*.intra.example.com", "<local>"] }));

const { Network } = await import("../src/main/network.ts");

const manual: StoredProxy = {
  ...{ mode: "manual", address: "proxy.example.com:8080", bypass: [], username: "alexandre" },
  ...{ entry: "some-uuid", password_kept: true },
};
let network: InstanceType<typeof Network>;
let password: string | null;
const follow = () => network.follow({} as Store, () => password);
const sent = () => chromium.requests.flatMap((request) => request.sent);
async function answers(): Promise<Record<string, NetworkAnswer>> {
  const got: Record<string, NetworkAnswer> = {};
  await network.test((place, answer) => {
    got[place] = answer;
  });
  return got;
}

beforeEach(() => {
  for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY"]) {
    vi.stubEnv(name, "");
    vi.stubEnv(name.toLowerCase(), "");
  }
  vi.stubEnv("NODE_EXTRA_CA_CERTS", "/some/roots.pem");
  Object.assign(chromium, { requests: [], direct: [], proxy: "PROXY proxy.example.com:8080", cleared: 0 });
  settings.stored = manual;
  settings.entry = { id: 1, updatedAt: 1, secrets: [] };
  password = "good words";
  network = new Network("/nowhere");
  network.start(null);
  follow();
});

/** Signs in with the right password, else is refused a second time. */
const proxied: Play = (request) => {
  if (request.ask() === "alexandre:good words") return request.answer(200);
  request.ask();
  request.answer(407);
};

test("the rest of a file can be asked for, and the answer says what it is", async () => {
  chromium.play = (request) => request.answer(206, { "content-range": `${request.headers.range} of 9` });
  const answer = await network.fetch("https://huggingface.co/", { headers: { range: "bytes 4-8" } });
  expect(answer.status).toBe(206);
  expect(answer.headers.get("content-range")).toBe("bytes 4-8 of 9");
});

test("the password goes to its own proxy and to no other", async () => {
  chromium.play = (request) => {
    expect(request.ask({ host: "other.example.com" })).toBeNull();
    request.answer(407);
  };
  await expect(network.fetch("https://github.com/")).rejects.toMatchObject({ failure: { why: "proxy_auth" } });
  chromium.play = (request) => {
    // A server's own question is never answered.
    expect(request.ask({ isProxy: false })).toBeNull();
    request.answer(401);
  };
  expect((await network.fetch("https://github.com/")).status).toBe(401);
  chromium.play = proxied;
  expect((await network.fetch("https://github.com/")).status).toBe(200);
  expect(sent()).toEqual(["alexandre:good words"]);
});

test("with the vault locked, nothing is sent, the name neither", async () => {
  password = null;
  chromium.play = proxied;
  expect(await answers()).toEqual({
    ...{ updates: { why: "proxy_auth" }, models: { why: "proxy_auth" }, claude: { why: "proxy_auth" } },
  });
  expect(sent()).toEqual([]);
});

test("a wrong password is tried once, whatever goes around the proxy", async () => {
  password = "wrong";
  chromium.play = proxied;
  expect(await answers()).toMatchObject({ updates: { why: "proxy_auth" }, claude: { why: "proxy_auth" } });
  expect(sent()).toEqual(["alexandre:wrong"]);

  chromium.requests = [];
  chromium.direct = ["github.com"];
  chromium.play = (request) => (request.url.includes("github.com") ? request.answer(200) : proxied(request));
  expect(await answers()).toMatchObject({
    updates: null,
    models: { why: "proxy_auth" },
    claude: { why: "proxy_auth" },
  });
  expect(sent()).toEqual(["alexandre:wrong"]);
});

test("a place that fails around the proxy says nothing of the others", async () => {
  chromium.direct = ["github.com"];
  chromium.play = (request) =>
    request.url.includes("github.com") ? request.emit("error", new Error("net::ERR_FAILED")) : proxied(request);
  expect(await answers()).toMatchObject({ updates: { why: "other" }, models: null, claude: null });
});

test("two tests asked for at once run one after the other", async () => {
  let open = 0;
  let most = 0;
  chromium.play = (request) => {
    most = Math.max(most, ++open);
    setTimeout(() => {
      open--;
      proxied(request);
    }, 5);
  };
  await Promise.all([answers(), answers()]);
  expect(chromium.requests).toHaveLength(6);
  expect(most).toBe(1);
});

test("a password changed in the vault makes Chromium forget the one before", async () => {
  const before = chromium.cleared;
  follow();
  expect(chromium.cleared).toBe(before);
  settings.entry = { ...settings.entry, updatedAt: 2 };
  follow();
  await vi.waitFor(() => expect(chromium.cleared).toBe(before + 1));
});

test("who signed a certificate is known after the first time, and it proves the password", async () => {
  chromium.play = (request) => {
    request.ask();
    if (!request.url.includes("github.com")) return request.answer(200);
    request.emit("error", new Error("net::ERR_CERT_AUTHORITY_INVALID"));
  };
  const issuer = { commonName: "Example Root", organizations: [] };
  const untrusted = { hostname: "github.com", certificate: { issuer, issuerName: "" }, errorCode: -202 };
  chromium.verify?.(untrusted, () => {});
  for (let i = 0; i < 2; i++) {
    expect(await answers()).toEqual({ updates: { why: "cert", issuer: "Example Root" }, models: null, claude: null });
  }
});

test("the terminal gets the address without its sign-in, and the hosts around it", async () => {
  settings.stored = { ...manual, bypass: ["*.example.org", "10.*"] };
  follow();
  expect(await network.terminalEnv()).toEqual({
    ...{ HTTPS_PROXY: "http://proxy.example.com:8080", HTTP_PROXY: "http://proxy.example.com:8080" },
    NO_PROXY: "localhost,127.0.0.1,::1,.example.org",
    ACTA_NETWORK_ENV: "HTTPS_PROXY,HTTP_PROXY,NO_PROXY",
  });
  // The computer's own: how it is spoken to, and its exceptions.
  settings.stored = { ...manual, mode: "system" };
  chromium.proxy = "HTTPS secure.example.com:443";
  follow();
  expect(await network.terminalEnv()).toEqual({
    ...{ HTTPS_PROXY: "https://secure.example.com:443", HTTP_PROXY: "https://secure.example.com:443" },
    NO_PROXY: "localhost,127.0.0.1,::1,.intra.example.com",
    ACTA_NETWORK_ENV: "HTTPS_PROXY,HTTP_PROXY,NO_PROXY",
  });
  chromium.proxy = "SOCKS5 socks.example.com:1080";
  expect(await network.terminalEnv()).toEqual({});
  // What the person's environment says is left alone.
  chromium.proxy = "PROXY proxy.example.com:8080";
  vi.stubEnv("https_proxy", "http://alexandre:secret@env.example.com:3128");
  expect(await network.terminalEnv()).toEqual({});
  settings.stored = { ...manual, mode: "system", bypass: ["x"] };
  follow();
  expect((await network.route()).source).toMatchObject({ from: "env" });
});
