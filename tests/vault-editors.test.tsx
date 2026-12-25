// @vitest-environment jsdom
/** The fields that edit an entry of the vault in place. */
import { act } from "react";
import { expect, test } from "vitest";
import { button, click, press, type, world } from "./page.tsx";

const field = () => document.querySelector<HTMLInputElement>("input");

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
