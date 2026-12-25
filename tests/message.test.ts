/** Messages for Outlook and Teams (ADR 0025): how they leave, and how they wait on a page. */
import { describe, expect, it, test } from "vitest";
import { exportFile } from "../src/core/exchange/export.ts";
import * as messages from "../src/core/store/messages.ts";
import * as people from "../src/core/store/people.ts";
import { purge } from "../src/core/store/purge.ts";
import * as records from "../src/core/store/records.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { classifyLink } from "../src/shared/links.ts";
import { cleanSubject, cleanText, isEmail, LINK_MAX, messageLink } from "../src/shared/message.ts";
import { levels, openStore, refusal } from "./helpers.ts";

const said = { to: ["marie@example.com", "a+b@example.com"], subject: "Accès & clés?", text: "Bonjour,\nça va ?" };

describe("an address that opens a message", () => {
  it("keeps every character, a space never as a plus", () => {
    const words = "subject=Acc%C3%A8s%20%26%20cl%C3%A9s%3F&body=Bonjour%2C%0D%0A%C3%A7a%20va%20%3F";
    const to = "marie@example.com,a%2Bb@example.com";
    expect(messageLink("mail", said)).toEqual({ url: `mailto:${to}?${words}`, whole: true });
    expect(messageLink("outlook_web", said).url).toBe(
      `https://outlook.office.com/mail/deeplink/compose?to=${to}&${words}`,
    );
    const { url } = messageLink("teams", said);
    expect(url).toBe(`https://teams.microsoft.com/l/chat/0/0?users=${to}&message=Bonjour%2C%0D%0A%C3%A7a%20va%20%3F`);
    // What the app's process hands to the system is the same.
    for (const through of ["mail", "outlook_web", "teams"] as const) {
      const link = messageLink(through, said).url;
      expect(classifyLink(link ?? "")).toMatchObject({ url: link });
    }
  });

  it("cannot be given another field by its words", () => {
    const { url } = messageLink("mail", { ...said, subject: "a&bcc=x@example.com", to: ["a?cc=b@example.com"] });
    expect([...new URL(url ?? "").searchParams.keys()]).toEqual(["subject", "body"]);
  });

  it("leaves a text that is too long out, whole", () => {
    const fits = (n: number) => messageLink("teams", { ...said, text: "é".repeat(n) });
    expect(fits(300).whole).toBe(true);
    const long = fits(400);
    expect(long.whole).toBe(false);
    expect(long.url).toBe("https://teams.microsoft.com/l/chat/0/0?users=marie@example.com,a%2Bb@example.com");
    const people = Array.from({ length: 20 }, (_, i) => `${"x".repeat(60)}${i}@example.com`);
    expect(messageLink("mail", { ...said, to: people }).url?.length).toBeLessThan(LINK_MAX);
    expect(messageLink("mail", { ...said, to: people, subject: "é".repeat(150) }).url).toBeNull();
    expect(messageLink("mail", { ...said, text: "a\u202eb" }).url).toMatch(/body=ab$/);
  });
});

test("what is not seen is taken out", () => {
  expect(cleanText("  a\r\nb\u200b\u202ec\u0007\td \n")).toBe("a\nbc\td");
  expect(cleanSubject("a\n b")).toBe("a b");
  expect(["marie@example.com", "a+b@x"].every(isEmail)).toBe(true);
  expect(["marie", "a@b@c", "a b@c", "a@b,c@d", "a@b\n", "<a@b>", `${"a".repeat(250)}@b.fr`].some(isEmail)).toBe(false);
});

function setup() {
  const store = openStore();
  const at = levels(store);
  const level = { projectId: at.project, epicId: null };
  const contact = (name: string) => people.createContact(store, { name, level }, "human");
  const owner = { level: "topic" as const, id: at.topic };
  const marie = contact("Marie");
  const words = { channel: "mail" as const, to: [marie], subject: "Signature", text: "Who signs?" };
  const add = (patch = {}) => messages.addMessage(store, { owner, ...words, ...patch }, "claude");
  return { store, ...at, owner, contact, marie, words, add };
}

describe("a message", () => {
  it("waits on its page, is corrected, opened, deleted and put back", () => {
    const { store, owner, marie, words, add } = setup();
    const id = add();
    expect(add()).toBe(id + 1);
    people.updateContact(store, marie, { email: "marie@example.com" }, "human");
    const read = () => messages.message(store, id);
    expect(read()).toMatchObject({ owner, by: "claude", opened: null });
    expect(read().to).toEqual([{ to: marie, name: "Marie", email: "marie@example.com" }]);
    expect(messages.messagesOf(store, owner).map((one) => one.id)).toEqual([id + 1, id]);
    expect(messages.messageHeads(store)[1]).toMatchObject({ id, names: ["Marie"] });

    const { at } = read();
    expect(messages.editMessage(store, { ...words, id, at, text: "Who signs, and when?" })).toBe(false);
    messages.markOpened(store, { id, through: "mail" });
    expect(read()).toMatchObject({ text: "Who signs, and when?", by: "claude", at, opened: "mail" });
    // Typed over a version that an agent has replaced.
    expect(messages.editMessage(store, { ...words, id, at: at - 1, text: "old" })).toBe(true);
    expect(read().text).toBe("Who signs, and when?");
    // An agent reads what the person changed before it writes over it.
    const again = () => messages.rewriteMessage(store, { id, text: "Again" }, "claude");
    expect(refusal(again)).toMatch(/the user changed M-1: read it/);
    messages.markRead(store, id);
    messages.rewriteMessage(store, { id, text: "Again" }, "claude");
    expect(read()).toMatchObject({ text: "Again", subject: "Signature", opened: null });

    const before = read();
    messages.deleteMessage(store, { id });
    expect(refusal(read)).toMatch(/^not_found/);
    messages.putMessageBack(store, before);
    expect(read()).toEqual({ ...before, edited: true });
    messages.deleteMessage(store, { id: id + 1 });
    // Never the number of one that is gone.
    expect(add()).toBe(id + 2);
  });

  it("follows its people: merged, or gone", () => {
    const { store, contact, marie, add } = setup();
    const other = contact("Marie Dubois");
    const gone = contact("Paul");
    const id = add({ to: [marie, other, gone, "x@example.com"] });
    people.mergeContacts(store, { from: marie, into: other }, "human");
    moveToTrash(store, { kind: "contact", id: gone }, "human");
    expect(messages.message(store, id).to.map(({ to }) => to)).toEqual([other, "x@example.com"]);
  });

  it("has limits, and people its page sees", () => {
    const { store, add } = setup();
    const elsewhere = records.createProject(store, { title: "Other" }, "human");
    const level = { projectId: elsewhere, epicId: null };
    const stranger = people.createContact(store, { name: "Léa", level }, "human");
    expect(refusal(() => add({ to: [stranger] }))).toMatch(/^out_of_scope/);
    expect(refusal(() => add({ to: ["nobody"] }))).toMatch(/^invalid: an e-mail address/);
    expect(refusal(() => add({ text: "a".repeat(8_001) }))).toMatch(/the text is 8001 chars/);
    expect(refusal(() => add({ to: Array.from({ length: 21 }, (_, i) => `a${i}@example.com`) }))).toMatch(/21 rec/);
    for (let i = 0; i < messages.MESSAGES_MAX; i++) add();
    expect(refusal(() => add())).toMatch(/already has 20 messages/);
  });

  it("on a page in the trash is still corrected, deleted and put back", () => {
    const { store, topic, words, add } = setup();
    const id = add();
    moveToTrash(store, { kind: "topic", id: topic }, "human");
    const { at } = messages.message(store, id);
    messages.editMessage(store, { ...words, id, at, text: "Later" });
    const before = messages.message(store, id);
    messages.deleteMessage(store, { id });
    messages.putMessageBack(store, before);
    expect(messages.message(store, id).text).toBe("Later");
    expect(refusal(() => add())).toMatch(/^not_found/);
    purge(store, [{ kind: "topic", id: topic }]);
    expect(refusal(() => messages.putMessageBack(store, before))).toMatch(/^not_found/);
  });

  it("is in no backup, and goes with its page", () => {
    const { store, topic, add } = setup();
    add({ text: "Only here" });
    expect(JSON.stringify(exportFile(store, null))).not.toContain("Only here");
    moveToTrash(store, { kind: "topic", id: topic }, "human");
    purge(store, [{ kind: "topic", id: topic }]);
    expect(messages.messageHeads(store)).toEqual([]);
    expect(store.value("SELECT count(*) FROM meta WHERE value LIKE '%Only here%'")).toBe(0);
  });
});
