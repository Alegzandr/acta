// @vitest-environment jsdom
import { act } from "react";
import { expect, test } from "vitest";
import * as messages from "../src/core/store/messages.ts";
import * as people from "../src/core/store/people.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { levels } from "./helpers.ts";
import { click, press, type, world } from "./page.tsx";

async function opened(patch = {}) {
  const page = await world();
  const { store } = page;
  const { project, topic } = levels(store);
  const marie = people.createContact(store, { name: "Marie", level: { projectId: project, epicId: null } }, "human");
  const owner = { level: "topic" as const, id: topic };
  const { MessagesLayer } = await import("../src/renderer/messages/layer.tsx");
  const { MessagesSection } = await import("../src/renderer/messages/section.tsx");
  await page.draw(
    <>
      <MessagesSection owner={owner} />
      <MessagesLayer />
    </>,
  );
  const words = { channel: "mail" as const, to: [marie], subject: "Signature", text: "Who signs?", ...patch };
  let id = 0;
  await page.agent(() => {
    id = messages.addMessage(store, { owner, ...words }, "claude");
  });
  const button = (text: string) => [...document.querySelectorAll("dialog button")].find((b) => b.textContent === text);
  const field = (label: string) => document.querySelector(`dialog [aria-label="${label}"]`);
  await click(document.querySelector(".a-item"));
  // Loaded when first shown.
  for (let i = 0; i < 100 && !document.querySelector("dialog"); i++) await page.settle();
  return { ...page, marie, id, button, field, now: () => messages.message(store, id) };
}

test("said when it comes, corrected, given an address, opened, then deleted and back", async () => {
  const { toasts, id, marie, store, button, field, now, settle, ...page } = await opened();
  expect(toasts).toEqual(["Claude Code wrote a message to Marie."]);
  await type(field("E-mail address of Marie"), "marie");
  await press(field("E-mail address of Marie"), "Enter");
  expect(document.querySelector("dialog [role=alert]")).not.toBeNull();
  await type(field("E-mail address of Marie"), "marie@example.com");
  await press(field("E-mail address of Marie"), "Enter");
  await settle();
  expect(people.contact(store, marie).email).toBe("marie@example.com");
  expect(field("E-mail address of Marie")).toBeNull();

  await type(field("Text"), "Who signs, and when?");
  await click(button("Open in Outlook"));
  await settle();
  expect(page.opened).toEqual(["mailto:marie@example.com?subject=Signature&body=Who%20signs%2C%20and%20when%3F"]);
  expect(page.copied).toEqual([]);
  expect(now()).toMatchObject({ text: "Who signs, and when?", opened: "mail", by: "claude" });
  expect(document.querySelector("dialog")?.textContent).toContain("Opened in Outlook, not sent");

  await click(button("Delete"));
  await settle();
  expect(document.querySelector("dialog")).toBeNull();
  expect(messages.messageHeads(store)).toEqual([]);
  expect(toasts.at(-1)).toBe("Message deleted.");
  expect(id).toBe(1);
});

test("Teams needs an address and always gets a copy; a long text is copied and said", async () => {
  const { marie, store, button, agent, settle, ...page } = await opened({ channel: "teams", text: "é".repeat(500) });
  const open = () => button("Open in Teams") as HTMLButtonElement;
  expect(open().disabled).toBe(true);
  await agent(() => people.updateContact(store, marie, { email: "marie@example.com" }, "human"));
  expect(open().disabled).toBe(false);
  expect(document.querySelector("dialog")?.textContent).toContain("Too long");
  await click(open());
  await settle();
  expect(page.opened).toEqual(["https://teams.microsoft.com/l/chat/0/0?users=marie@example.com"]);
  expect(page.copied).toEqual(["é".repeat(500)]);
  expect(document.querySelector("dialog")?.textContent).toContain("paste it in Teams");
});

test("an agent's new version comes in, but not over what is being typed", async () => {
  const { id, store, button, field, now, agent, settle, toasts } = await opened();
  await type(field("Subject"), "Signature of the contract");
  await agent(() => messages.rewriteMessage(store, { id, text: "By the agent", subject: "Other" }, "claude"));
  expect((field("Text") as HTMLTextAreaElement).value).toBe("By the agent");
  expect((field("Subject") as HTMLInputElement).value).toBe("Signature of the contract");
  expect(document.querySelector("dialog")?.textContent).toContain("Claude Code has just rewritten this message");
  expect(toasts).toHaveLength(1);
  await click(button("Close"));
  await settle();
  expect(now()).toMatchObject({ subject: "Signature of the contract", text: "By the agent" });
  expect(document.querySelector("dialog")).toBeNull();
});

test("an address counts as soon as it is typed, and a wrong one opens nothing", async () => {
  const { button, field, ...page } = await opened();
  const address = field("E-mail address of Marie");
  await type(address, "marie");
  expect((button("Open in Outlook") as HTMLButtonElement).disabled).toBe(true);
  await type(address, "marie@example.com");
  await click(button("Open in Outlook"));
  await page.settle();
  expect(page.opened[0]).toMatch(/^mailto:marie@example.com\?/);
});

test("people taken off one after the other stay off, and an undone deletion is no news", async () => {
  const { id, store, now, agent, settle, toasts, button } = await opened();
  await agent(() =>
    messages.rewriteMessage(store, { id, to: ["a@example.com", "b@example.com", "c@example.com"] }, "claude"),
  );
  const off = (name: string) => document.querySelector<HTMLElement>(`dialog [aria-label="Remove: ${name}"]`);
  await act(async () => {
    off("a@example.com")?.click();
    off("b@example.com")?.click();
  });
  await settle();
  expect(now().to.map(({ to }) => to)).toEqual(["c@example.com"]);
  const before = now();
  await click(button("Delete"));
  await settle();
  const said = toasts.length;
  await agent(() => messages.putMessageBack(store, before));
  expect(toasts).toHaveLength(said);
});

test("someone refused or deleted does not hold back what is typed", async () => {
  const { id, store, marie, now, agent, settle, field, toasts, button } = await opened();
  const many = Array.from({ length: 19 }, (_, i) => `a${i}@example.com`);
  await agent(() => messages.rewriteMessage(store, { id, to: [marie, ...many] }, "claude"));
  await click(button("Add a recipient"));
  await type(document.querySelector("dialog [role=combobox]"), "late@example.com");
  await press(document.querySelector("dialog [role=combobox]"), "Enter");
  await settle();
  expect(toasts.at(-1)).toMatch(/Could not/);
  expect(now().to).toHaveLength(20);
  await agent(() => moveToTrash(store, { kind: "contact", id: marie }, "human"));
  await type(field("Text"), "Kept");
  await click(button("Close"));
  if (document.querySelector("dialog")) await click(button("Close"));
  await settle();
  expect(now()).toMatchObject({ text: "Kept" });
  expect(now().to).toHaveLength(19);
  expect(document.querySelector("dialog")).toBeNull();
});
