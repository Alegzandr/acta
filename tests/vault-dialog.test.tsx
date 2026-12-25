// @vitest-environment jsdom
/** The vault locks under a step of its dialog. */
import { expect, test } from "vitest";
import type { Step } from "../src/renderer/vault/flow.ts";
import { button, click, world } from "./page.tsx";

async function dialog(start: Step, { unlocked = true } = {}) {
  const page = await world();
  const { vaultAnswers, setVault, draw } = page;
  vaultAnswers.showRecovery = () => ({ ok: Array.from({ length: 24 }, (_, i) => `word${i}`) });
  const { default: VaultDialog } = await import("../src/renderer/vault/dialog.tsx");
  await setVault({ unlocked });
  const closed: string[] = [];
  await draw(<VaultDialog start={start} onClose={() => closed.push("closed")} />);
  return { ...page, closed };
}
const refused = { error: { code: "vault_locked", message: "", data: {} } };
const NOT_KEPT = "The vault locked before this recovery key was kept, so it opens nothing. Throw away any copy of it.";

test.each(["make", "replace"] as const)("the words of a key to %s go once they open nothing", async (why) => {
  const { closed, toasts, setVault } = await dialog({ name: "words", why });
  expect(document.body.textContent).toContain("word23");
  await setVault({ locksAt: 1 });
  expect(closed).toEqual([]);
  await setVault({ unlocked: false });
  expect([closed, toasts]).toEqual([["closed"], [NOT_KEPT]]);
});

test("the words of a vault not made yet stay", async () => {
  const { closed, toasts, setVault } = await dialog({ name: "words", why: "create" }, { unlocked: false });
  await setVault({ unlocked: false });
  expect([closed, toasts]).toEqual([[], []]);
});

test("a key being kept as the vault locks is told by its answer", async () => {
  const { closed, toasts, setVault, vaultAnswers, settle } = await dialog({ name: "words", why: "make" });
  let answer = (_: unknown) => {};
  vaultAnswers.keepRecovery = () => new Promise((done) => (answer = done));
  await click(button("I have kept it"));
  await setVault({ unlocked: false });
  expect([closed, toasts]).toEqual([[], []]);
  answer(refused);
  await settle();
  expect([closed, toasts]).toEqual([["closed"], [NOT_KEPT]]);
});

test("no write that the lock refused closes without a word", async () => {
  const { closed, toasts, vaultAnswers } = await dialog({ name: "hello_setup", fresh: false });
  vaultAnswers.setUpHello = () => refused;
  await click(button("Set up Windows Hello"));
  expect(closed).toEqual(["closed"]);
  expect(toasts).toEqual(["The vault locked before this was saved. Unlock it and try again."]);
});
