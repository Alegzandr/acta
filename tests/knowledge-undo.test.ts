import { beforeEach, expect, test, vi } from "vitest";
import { api } from "../src/core/api.ts";
import { toWire } from "../src/core/error.ts";
import type { Owner } from "../src/core/model.ts";
import { entry, update } from "../src/core/store/kb.ts";
import type { Store } from "../src/core/store/store.ts";
import type { AppContext } from "../src/renderer/context.ts";
import { KbActions } from "../src/renderer/knowledge/actions.ts";
import { Places } from "../src/renderer/places.ts";
import { redo, undo, undoFrom } from "../src/renderer/undo.ts";
import { levels, openStore } from "./helpers.ts";

let store: Store;
let asked: Promise<unknown>[] = [];
vi.mock("../src/renderer/data.ts", () => ({
  reload: () => {},
  call: (name: keyof typeof api, args: never) => {
    const answer = (async () => {
      try {
        return { ok: await (api[name] as (store: Store, args: never) => unknown)(store, args) };
      } catch (error) {
        return { error: toWire(error) };
      }
    })();
    asked.push(answer);
    return answer;
  },
}));

const said: string[] = [];
const app = { t: (key: string) => key, toast: (text: string) => void said.push(text) } as unknown as AppContext;
let actions: KbActions;
let owner: Owner;
let id: number;
const settled = async () => {
  for (let i = 0; i < 3; i++) {
    await Promise.all(asked);
    await new Promise((done) => setTimeout(done));
  }
};
const step = async (way: () => unknown) => {
  way();
  await settled();
};
const create = (title: string) =>
  api["kb.create"](store, { owner, kind: "memory", title, summary: "Use COMSPEC", body: title });
const now = (of = id) => entry(store, of);
const claude = (body: string) => update(store, id, { edit: { type: "body", text: body } }, "claude");

beforeEach(() => {
  store = openStore();
  asked = [];
  said.length = 0;
  owner = { level: "project", id: levels(store).project };
  undoFrom(app, owner.id);
  actions = new KbActions(app, new Places(api["records.trees"](store, null)));
  id = create("Shell");
});

test("a mark is done again on the text it was made on, never on a newer one", async () => {
  claude("Written by Claude.");
  await actions.verify(now());
  expect(now().verifiedBy).toBe("human");
  await step(undo);
  expect(now().verifiedBy).toBe("claude");
  await step(redo);
  await step(undo);
  expect(now().verifiedBy).toBe("claude");
  claude("Not true.");
  await step(redo);
  expect(now().verifiedBy).toBe("claude");
  expect(said).toContain("redo.changed");
});

test("a change of kind is taken back and done again, unless the entry can no longer take it", async () => {
  await actions.setKind(now(), "document");
  expect(now().kind).toBe("document");
  await step(undo);
  expect(now().kind).toBe("memory");
  await step(redo);
  claude("x".repeat(801));
  await step(undo);
  expect(now().kind).toBe("document");
  expect(said).toContain("undo.changed");
});

test("an entry is not retired again once Claude Code wrote it anew", async () => {
  await actions.retire(now());
  await step(undo);
  await step(redo);
  expect(now().state).toBe("retired");
  await step(undo);
  claude("True again.");
  await step(redo);
  expect(now().state).toBe("live");
});

test("a merge and a replacement are taken back and done again, as long as both are as they were", async () => {
  const other = create("Detecting the shell");
  await actions.replace(now(), other);
  await step(undo);
  expect(now(other).state).toBe("live");
  await step(redo);
  expect(now(other).supersededBy).toBe(id);
  await step(undo);
  await actions.merge(now(other), id, other);
  await step(undo);
  expect([now().body, now(other).state]).toEqual(["Shell", "live"]);
  await step(redo);
  expect(now().body).toBe("Shell\n\nDetecting the shell");
  await step(undo);
  claude("Mine.");
  await step(redo);
  expect([now().body, now(other).state]).toEqual(["Mine.", "live"]);
});
