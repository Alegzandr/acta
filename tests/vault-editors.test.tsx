// @vitest-environment jsdom
/** The fields that edit an entry of the vault in place. */
import { act } from "react";
import { expect, test } from "vitest";
import { button, click, press, type, world } from "./page.tsx";

const field = () => document.querySelector<HTMLInputElement>("input");
const area = () => document.querySelector<HTMLTextAreaElement>("textarea");

async function drawn() {
  const page = await world();
  const saved: string[] = [];
  const closed: string[] = [];
  const answers: ((wrong: string | null) => void)[] = [];
  const onSave = (value: string) => {
    saved.push(value);
    return new Promise<string | null>((answer) => answers.push(answer));
  };
  const answer = (wrong: string | null = null) =>
    act(async () => {
      for (const one of answers.splice(0)) one(wrong);
    });
  return { ...page, saved, closed, onSave, answer, ...(await import("../src/renderer/vault/editors.tsx")) };
}

test("a value is saved once when its field is left while Enter still saves it", async () => {
  const { draw, saved, closed, onSave, answer, ValueEditor } = await drawn();
  await draw(<ValueEditor label="Host" value="" max={99} onSave={onSave} onClose={(by) => closed.push(by)} />);
  await type(field(), "a.test");
  await press(field(), "Enter");
  await press(field(), "Enter");
  await act(async () => field()?.blur());
  expect(saved).toEqual(["a.test"]);
  await answer();
  // Left since: the keyboard is elsewhere.
  expect(closed).toEqual(["leaving"]);
});

test("a value given up while it is saved closes once, and one refused can be saved again", async () => {
  const { draw, saved, closed, onSave, answer, ValueEditor } = await drawn();
  await draw(<ValueEditor label="Host" value="" max={99} onSave={onSave} onClose={(by) => closed.push(by)} />);
  await type(field(), "a b");
  await press(field(), "Enter");
  await answer("Not a host");
  expect(closed).toEqual([]);
  await press(field(), "Enter");
  expect(saved).toEqual(["a b", "a b"]);
  await press(field(), "Escape");
  await answer();
  expect(closed).toEqual(["escape"]);
});

test("a value typed is saved when its page goes without a blur, once, and not after Esc", async () => {
  const { draw, saved, closed, onSave, answer, ValueEditor } = await drawn();
  const editor = (key: string) => (
    <ValueEditor key={key} label="Host" value="old" max={99} onSave={onSave} onClose={(by) => closed.push(by)} />
  );
  const { render } = await draw(editor("typed"));
  await type(field(), "a.test");
  await render(editor("not typed"));
  expect(saved).toEqual(["a.test"]);
  await answer();
  expect(closed).toEqual(["leaving"]);
  await render(editor("given up"));
  await type(field(), "b.test");
  await press(field(), "Escape");
  await render(editor("saved by Enter"));
  await type(field(), "c.test");
  await press(field(), "Enter");
  await render(<p />);
  await answer();
  expect(saved).toEqual(["a.test", "c.test"]);
});

const secret = (onSave: (value: string) => Promise<string | null>, onClose: () => void) => ({
  ...{ label: "Password", made: "", kept: "", long: false, readable: false, onSave, onClose },
});

test("a sealed value is saved once", async () => {
  const { draw, saved, closed, onSave, answer, SecretEditor } = await drawn();
  await draw(<SecretEditor {...secret(onSave, () => closed.push("closed"))} />);
  await type(field(), "made-up");
  await press(field(), "Enter");
  await press(field(), "Enter");
  await click(button("Save"));
  expect(saved).toEqual(["made-up"]);
  await answer();
  expect(closed).toEqual(["closed"]);
});

test("several lines pasted take the place of what is selected, with the caret after them", async () => {
  const { draw, onSave, SecretEditor } = await drawn();
  await draw(<SecretEditor {...secret(onSave, () => {})} />);
  await type(field(), "start old end");
  field()?.setSelectionRange(6, 9);
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(paste, { clipboardData: { getData: () => "one\r\ntwo" } });
  await act(async () => void field()?.dispatchEvent(paste));
  expect(area()?.value).toBe("start one\ntwo end");
  expect(document.activeElement).toBe(area());
  const after = "start one\ntwo".length;
  expect([area()?.selectionStart, area()?.selectionEnd]).toEqual([after, after]);
});

test("a change is sent in the same breath as the question of what was there, as Acta may be closing", async () => {
  await world();
  const sent: string[] = [];
  const call = (name: string) => {
    sent.push(name);
    return new Promise(() => {});
  };
  const { acta } = window;
  Object.assign(window, {
    acta: new Proxy(acta, { get: (of, name) => (name === "call" ? call : Reflect.get(of, name)) }),
  });
  const { edit } = await import("../src/renderer/vault/changes.ts");
  const data = await import("../src/renderer/data.ts");
  const entry = { id: 1, level: { projectId: 1 } } as Parameters<typeof edit>[0];
  void edit(entry, () => data.call("vault.update", { id: 1, patch: { username: "Alexandre" } }));
  expect(sent).toEqual(["vault.stateOf", "vault.update"]);
});
