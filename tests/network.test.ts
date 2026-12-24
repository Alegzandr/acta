import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
import { expect, test } from "vitest";
import { MemoryKeyStore } from "../src/core/keys.ts";
import { exportRoots } from "../src/core/net/certs.ts";
import {
  bypassRules,
  labelOf,
  noProxyOf,
  parseProxy,
  parseTyped,
  splitList,
  urlOf,
  withoutSignIn,
} from "../src/core/net/proxy.ts";
import {
  changeProxy,
  followedProxy,
  makeProxyEntry,
  proxyAtLaunch,
  proxyEntry,
  proxySettings,
} from "../src/core/net/settings.ts";
import { gnomeBypass, macosBypass, windowsBypass } from "../src/core/net/system-bypass.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { entry, updateVaultEntry } from "../src/core/store/vault.ts";
import { UnlockedVault } from "../src/core/vault/unlocked.ts";
import { openStore, refusal, tempDir } from "./helpers.ts";

test("the typed address takes a host and a port only", () => {
  const label = (typed: string) => {
    const proxy = parseTyped(typed);
    return proxy && labelOf(proxy);
  };
  expect(label("proxy.example.com:8080")).toBe("proxy.example.com:8080");
  expect(label(" http://Proxy.example.com:8080/ ")).toBe("proxy.example.com:8080");
  expect(label("proxy:3128")).toBe("proxy:3128");
  expect(label("10.0.0.1:80")).toBe("10.0.0.1:80");
  expect(label("[2001:DB8::1]:8080")).toBe("[2001:db8::1]:8080");
  const bad = [
    ...["", "proxy.example.com", "proxy.example.com:", "proxy.example.com:0", "proxy.example.com:99999"],
    ...["proxy.example.com:+80", "https://proxy.example.com:8080", "socks5://proxy.example.com:1080"],
    ...["alexandre:x@proxy.example.com:8080", "proxy.example.com:8080/pac", "2001:db8::1:8080", "[nope]:8080"],
    ...["a b:80", "é:80"],
  ];
  expect(bad.filter((typed) => parseTyped(typed) !== null)).toEqual([]);
});

test("a variable's address keeps its sign-in apart", () => {
  const proxy = parseProxy("http://alexandre:p%40ss@proxy.example.com:81/");
  expect(proxy).toMatchObject({ username: "alexandre", password: "p@ss", port: 81 });
  expect(proxy && urlOf(proxy)).toBe("http://proxy.example.com:81");
  expect(parseProxy("proxy")?.port).toBe(80);
  expect(parseProxy("socks5h://s")).toMatchObject({ scheme: "socks5", port: 1080 });
  expect(parseProxy("ftp://proxy")).toBeNull();
  expect(parseProxy("http://[::1]:81")).toMatchObject({ host: "[::1]", port: 81 });
  expect(withoutSignIn("no way to http://alexandre:x@proxy:80 or bob:y@proxy")).toBe(
    "no way to http://proxy:80 or proxy",
  );
});

test("each list of hosts has its rules", () => {
  expect(bypassRules(splitList("localhost, *.example.com;10.*"), "here")).toBe(
    "localhost,example.com,*.example.com,10.*",
  );
  expect(bypassRules(["example.com", ".corp", "10.0.0.0/8"], "env")).toBe(
    "example.com,*.example.com,corp,*.corp,10.0.0.0/8",
  );
  expect(noProxyOf(splitList("localhost, *.example.com;<local>;10.*;169.254/16"))).toEqual([
    "localhost",
    ".example.com",
  ]);
});

test("the setting is in the database, and read before it is open only when there is one", () => {
  const dir = tempDir();
  const keys = new MemoryKeyStore();
  const store = openStore(dir, keys);
  const atLaunch = () => proxyAtLaunch({ dir, keys: [keys] });
  followedProxy(store);
  expect(atLaunch()).toBeNull();
  expect(changeProxy(store, { address: "http://Proxy.example.com:8080" })).toBe(true);
  expect(changeProxy(store, { address: "proxy.example.com:8080" })).toBe(false);
  changeProxy(store, { mode: "manual" });
  changeProxy(store, { bypass: "localhost, *.example.com" });
  changeProxy(store, { username: " alexandre " });
  expect(refusal(() => changeProxy(store, { address: "nowhere" }))).toMatch(/^invalid/);
  followedProxy(store);
  expect(atLaunch()).toEqual({
    ...{ mode: "manual", address: "proxy.example.com:8080", bypass: ["localhost", "*.example.com"] },
    ...{ username: "alexandre", entry: null, password_kept: false },
  });
  changeProxy(store, { mode: "system" });
  followedProxy(store);
  expect(atLaunch()).toBeNull();
  expect(proxySettings(store).address).toBe("proxy.example.com:8080");
});

test("the password's entry is the proxy's while it is a login for its host", async () => {
  const store = openStore();
  changeProxy(store, { mode: "manual" });
  changeProxy(store, { address: "proxy.example.com:8080" });
  changeProxy(store, { username: "alexandre" });
  expect(refusal(() => makeProxyEntry(store, { title: "Proxy" }))).toMatch(/^vault_missing/);
  const vault = await UnlockedVault.create(store, [{ by: "password", secret: Buffer.from("alexandre's own words") }]);
  const id = makeProxyEntry(store, { title: "Proxy" });
  expect(makeProxyEntry(store, { title: "Proxy" })).toBe(id);
  expect(entry(store, id)).toMatchObject({ kind: "login", username: "alexandre", access: { on: false } });
  expect(proxySettings(store).entry).toEqual({ id, title: "Proxy", hasPassword: false });
  expect(followedProxy(store).password_kept).toBe(false);
  vault.setSecret(store, id, "password", Buffer.from("not a real one"), "human");
  expect(followedProxy(store).password_kept).toBe(true);
  updateVaultEntry(store, id, { sites: ["https://elsewhere.example.com"] }, "human");
  expect(proxyEntry(store)).toBeNull();
  expect(followedProxy(store).password_kept).toBe(false);
  const next = makeProxyEntry(store, { title: "Proxy" });
  expect(next).not.toBe(id);
  moveToTrash(store, { kind: "vaultEntry", id: next }, "human");
  expect(proxySettings(store).entry).toBeNull();
});

test("a company's root is exported and goes with it, Mozilla's are not", () => {
  const dir = tempDir();
  const root = fs.readFileSync(path.join(import.meta.dirname, "fixtures/net/root.pem"), "utf8");
  const mozilla = tls.getCACertificates("bundled");
  const file = exportRoots(dir, [root, root, ...mozilla.slice(0, 5)], mozilla);
  expect(file && fs.readFileSync(file, "utf8").match(/BEGIN CERTIFICATE/g)).toHaveLength(1);
  expect(exportRoots(dir, mozilla.slice(0, 5), mozilla)).toBeNull();
  expect(file && fs.existsSync(file)).toBe(false);
});

test("the computer's own exceptions are read, for a proxy that is in use", () => {
  const windows = [
    "",
    "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
    "    ProxyEnable    REG_DWORD    0x1",
    "    ProxyServer    REG_SZ    proxy.example.com:8080",
    "    ProxyOverride    REG_SZ    *.intra.example.com;10.*;<local>",
    "",
  ].join("\r\n");
  expect(windowsBypass(windows)).toEqual(["*.intra.example.com", "10.*", "<local>"]);
  expect(noProxyOf(windowsBypass(windows))).toEqual([".intra.example.com"]);
  expect(windowsBypass(windows.replace("0x1", "0x0"))).toEqual([]);

  const macos = `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : intra.example.com
  }
  HTTPSEnable : 1
  HTTPSPort : 8080
}`;
  expect(macosBypass(macos)).toEqual(["*.local", "intra.example.com"]);
  expect(macosBypass(macos.replace("Enable : 1", "Enable : 0"))).toEqual([]);

  const gnome = `org.gnome.system.proxy autoconfig-url ''
org.gnome.system.proxy ignore-hosts ['localhost', '127.0.0.0/8', '*.example.org']
org.gnome.system.proxy mode 'manual'
org.gnome.system.proxy.https host 'b.example.com'
`;
  expect(gnomeBypass(gnome)).toEqual(["localhost", "127.0.0.0/8", "*.example.org"]);
  expect(gnomeBypass(gnome.replace("['localhost', '127.0.0.0/8', '*.example.org']", "@as []"))).toEqual([]);
  expect(gnomeBypass(gnome.replace("'manual'", "'none'"))).toEqual([]);
});
