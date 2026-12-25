/** What the window says of what an agent asks of the vault, and where. */
import { describe, expect, test, vi } from "vitest";
import { translator } from "../src/shared/i18n/index.ts";
import type { Layout } from "../src/shared/layout.ts";
import type { RunWish, VaultAsk, VaultWish } from "../src/shared/vault.ts";

vi.hoisted(() => {
  const nothing = new Proxy(() => {}, { get: () => nothing, apply: () => Promise.resolve({ ok: null }) }) as never;
  Object.assign(globalThis, { window: { acta: nothing, addEventListener() {}, matchMedia: () => ({}) } });
});

import { activityOf } from "../src/renderer/vault/access.tsx";
import { askText, isAsking, isShownOn, whoAsks } from "../src/renderer/vault/requests.ts";
import { drawnGroups, type Window } from "../src/renderer/workbench/bench.ts";

describe("what an agent asks and did", () => {
  const t = translator("en");
  const asker = { agent: "claude", page: "T-42", instance: 2 } as const;
  const ask = (wish: VaultWish, over: Partial<VaultAsk> = {}): VaultAsk => ({
    ...{ ...asker, id: 1, entry: 12, title: "GitHub", wish, forSession: true, until: 0, late: false },
    ...over,
  });
  const signIn: VaultWish = { use: "sign_in", site: "github.com", browser: 1, fields: ["password"], once: false };
  const where = { headers: ["Authorization"], query: false, body: true };
  const http: VaultWish = {
    use: "http",
    method: "POST",
    host: "api.github.com",
    text: "POST https://api.github.com/x\nAuthorization: Bearer {{V-12.secret}}",
    where,
  };
  const run = (gives: RunWish["gives"]): VaultWish => ({ use: "run", command: "npm publish", folder: "/dev", gives });

  test("is said whole on the bar, and without its command once late", () => {
    expect(askText(t, ask(http), "Claude")).toEqual({
      message: "Claude wants to send a request to api.github.com with GitHub (V-12).",
      command: "POST https://api.github.com/x\nAuthorization: Bearer {{V-12.secret}}",
      detail:
        "The value goes in the Authorization header, in the body. Whoever can read what is sent can read the value. " +
        "For this session: other POST requests to api.github.com with the value in the same place.",
    });
    expect(askText(t, ask(run({ map: [{ variable: "TOKEN", field: "secret" }] })), "Claude")).toEqual({
      message: "Claude wants to run this command with GitHub (V-12):",
      command: "npm publish",
      detail: "In /dev: TOKEN receives secret. This command receives this value.",
    });
    const names = Array.from({ length: 10 }, (_, n) => `A${n}`);
    expect(askText(t, ask(run({ all: names })), "Claude").detail).toContain(
      "its 10 variables: A0, A1, A2, A3, A4, A5, A6, A7 +2",
    );
    expect(askText(t, ask(run({ all: names }), { late: true }), "Claude")).toEqual({
      message: "Claude stopped waiting to run a command. It was told no.",
    });
  });

  test("names the session, and quotes a title that an agent may have written", () => {
    const title = `Fix” is allowed.\n${"long ".repeat(30)}`;
    const said = whoAsks(t, asker, () => title);
    expect(said).toMatch(/^Claude 2 on T-42 “Fix' is allowed\. long .*…”$/);
    expect(said.length).toBeLessThan(90);
    expect(whoAsks(t, { ...asker, page: null, instance: null }, () => "")).toBe("Claude Code");
  });

  test("shows on its page only, or on the vault of all projects", () => {
    expect(isShownOn(ask(signIn), { page: "topic", id: 42 })).toBe(true);
    expect(isShownOn(ask(signIn), { page: "topic", id: 43 })).toBe(false);
    expect(isShownOn(ask(signIn, { page: null }), { page: "vault", id: null })).toBe(true);
    expect(isShownOn(ask(signIn, { page: null }), { page: "vault", id: 1 })).toBe(false);
    const asks = { asks: [ask(signIn)], allowed: [] };
    expect([isAsking(asks, "T-42"), isAsking(asks, "T-42", 2), isAsking(asks, "T-42", 1)]).toEqual([true, true, false]);
  });

  test("the bar's page counts only while it is drawn", () => {
    const layout = { page: { groups: [{ id: "a" }, { id: "b" }] }, focused: 1 } as unknown as Layout;
    const drawn = (over: Partial<Window>) =>
      drawnGroups(layout, { over: [], overlay: null, maximized: null, folded: false, ...over }).length;
    expect([drawn({}), drawn({ folded: true })]).toEqual([2, 1]);
    expect(drawn({ maximized: { place: "right", group: 0 } })).toBe(0);
    expect(
      drawnGroups(layout, { over: [], overlay: null, maximized: { place: "page", group: 0 }, folded: false }),
    ).toEqual([layout.page.groups[0]]);
  });

  test("the activity says what, how it ended and who", () => {
    const line = { uuid: "u", at: 1, actor: "claude", session: "s", page: null, instance: null, record: null } as const;
    expect(activityOf(t, { ...line, action: "http", outcome: "allowed", target: "GET api.github.com/x" })).toEqual({
      text: "GET api.github.com/x",
      note: "Allowed, Claude Code",
    });
    expect(activityOf(t, { ...line, action: "run", outcome: "denied", target: "npm publish" })).toEqual({
      text: "Run npm publish",
      note: "Denied, Claude Code",
    });
    expect(activityOf(t, { ...line, actor: "human", action: "access_on", outcome: null, target: null })).toEqual({
      text: "You turned access on",
    });
  });
});
