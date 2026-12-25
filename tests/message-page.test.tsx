// @vitest-environment jsdom
import { act } from "react";
import { expect, test } from "vitest";
import * as messages from "../src/core/store/messages.ts";
import * as people from "../src/core/store/people.ts";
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
  await page.settle();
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

test("what is typed is kept on closing, and an agent's new version takes its place", async () => {
  const { id, store, button, field, now, agent, toasts } = await opened();
  await agent(() => messages.rewriteMessage(store, { id, text: "By the agent" }, "claude"));
  expect((field("Text") as HTMLTextAreaElement).value).toBe("By the agent");
  expect(toasts).toHaveLength(1);
  await type(field("Subject"), "Signature of the contract");
  await act(async () => void (button("Close") as HTMLElement).click());
  await new Promise((done) => setTimeout(done, 30));
  expect(now()).toMatchObject({ subject: "Signature of the contract", text: "By the agent" });
  expect(document.querySelector("dialog")).toBeNull();
});
