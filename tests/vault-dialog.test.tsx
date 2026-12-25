// @vitest-environment jsdom
/** The vault locks under a step of its dialog. */
import { expect, test } from "vitest";
import type { VaultEntry } from "../src/core/vault/model.ts";
import type { Step } from "../src/renderer/vault/flow.ts";
import { button, click, type, world } from "./page.tsx";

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

test("what was typed for an open vault goes when it locks, but a dialog may start locked", async () => {
  const { closed, toasts, setVault } = await dialog({ name: "change" }, { unlocked: false });
  await type(document.querySelector("input[name=current]"), "made-up password");
  await setVault({ unlocked: false });
  expect(closed).toEqual([]);
  await setVault({ unlocked: true });
  expect(closed).toEqual([]);
  await setVault({ unlocked: false });
  expect(closed).toEqual(["closed"]);
  expect(toasts).toEqual(["The vault locked before this was saved. Unlock it and try again."]);
});

test("a secret typed for a new field goes when the vault locks, its name stays", async () => {
  const { draw } = await world();
  const { FieldDialog } = await import("../src/renderer/vault/editors.tsx");
  const props = { entry: { kind: "login", fields: [], props: [], secrets: [] } as unknown as VaultEntry };
  const dialog = (secret: boolean, unlocked: boolean) => (
    <FieldDialog key={`${secret}`} {...{ ...props, secret, unlocked }} onSave={async () => null} onClose={() => {}} />
  );
  const values = () => [...document.querySelectorAll<HTMLInputElement>("input:not([type=checkbox])")];
  for (const secret of [true, false]) {
    const page = await draw(dialog(secret, false));
    await type(values()[0] ?? null, "Token");
    await type(values()[1] ?? null, "made-up");
    await page.render(dialog(secret, true));
    expect(values().map(({ value }) => value)).toEqual(["Token", "made-up"]);
    await page.render(dialog(secret, false));
    expect(values().map(({ value }) => value)).toEqual(["Token", secret ? "" : "made-up"]);
    await page.close();
  }
});
