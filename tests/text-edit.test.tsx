// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppContext } from "../src/renderer/context.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { parsePreferences } from "../src/shared/preferences.ts";

/** Lets the editor load: until then, a plain field stands in. */
const loading = vi.hoisted(() => {
  let done = () => {};
  const until = new Promise<void>((resolve) => {
    done = resolve;
  });
  return { until, done };
});
vi.mock("../src/renderer/editor/editor.tsx", async (original) => {
  await loading.until;
  return original();
});

const calls: { name: string; args: unknown }[] = [];
let answer: (draft: unknown) => void = () => {};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom lays nothing out.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Object.assign(window, {
    acta: {
      onChanged: () => {},
      agents: { onSetups: () => {}, setups: () => Promise.resolve({}) },
      network: { onAnswer: () => {} },
      voice: { onState: () => {}, state: () => Promise.resolve(null) },
      call: (name: string, args: unknown) => {
        calls.push({ name, args });
        if (name !== "drafts.one") return Promise.resolve({ ok: name.startsWith("drafts") ? false : [] });
        return new Promise((resolve) => {
          answer = (ok) => resolve({ ok });
        });
      },
    },
  });
});
afterEach(() => void vi.unstubAllGlobals());

it("what is typed before the draft is read and the editor loaded goes on from the draft, once", async () => {
  // They read `window.acta` as they load.
  const { TextEdit } = await import("../src/renderer/record/text-edit.tsx");
  const { Context } = await import("../src/renderer/context.ts");
  const app = {
    info: { platform: "linux" },
    preferences: parsePreferences({}),
    setPreferences() {},
    t: translator("en"),
    toast() {},
  } as unknown as AppContext;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const never = async () => false;
  await act(async () =>
    root.render(
      <Context value={app}>
        <TextEdit label="State" draftKey="T-1.state" projectId={1} stored="" onSave={never} onClose={() => {}} />
      </Context>,
    ),
  );
  const type = (text: string) => {
    const field = document.activeElement as HTMLTextAreaElement;
    expect(field.tagName).toBe("TEXTAREA");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, field.value + text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  act(() => type(" mor"));
  await act(async () => answer({ text: "Left here", base: "" }));
  // The draft is there, the editor still loads.
  act(() => type("e"));
  loading.done();
  await act(async () => void (await import("../src/renderer/editor/editor.tsx")));
  await vi.waitFor(() => expect(host.querySelector(".cm-content")?.textContent).toBe("Left here more"));
  await vi.waitFor(() => {
    const written = calls.findLast(({ name }) => name === "drafts.set")?.args;
    expect(written).toMatchObject({ key: "T-1.state", base: "" });
    expect((written as { value: string }).value).toBe("Left here more");
  });
  await act(async () => root.unmount());
});
