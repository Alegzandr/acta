import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { api } from "../src/core/api.ts";
import { addFolder } from "../src/core/store/folders.ts";
import { createProject, createTopic } from "../src/core/store/records.ts";
import { failureText, routeText } from "../src/renderer/settings/network-text.ts";
import { translator } from "../src/shared/i18n/index.ts";
import type { NetworkRoute, ProxySettings } from "../src/shared/network.ts";
import { parsePreferences } from "../src/shared/preferences.ts";
import { openStore, tempDir } from "./helpers.ts";

const t = translator("en");

test("the page says where requests go, and why", () => {
  const settings: ProxySettings = { mode: "system", address: null, bypass: [], username: null, entry: null };
  const route = (proxy: string | null, source: NetworkRoute["source"]): NetworkRoute => ({
    proxy,
    source,
    outside: [],
  });
  expect(routeText(t, settings, route(null, { from: "system" }))).toBe("Acta connects directly.");
  expect(routeText(t, settings, route("a:1", { from: "system" }))).toBe(
    "Acta goes through a:1, from this computer’s settings.",
  );
  expect(routeText(t, settings, route("a:1", { from: "env", variable: "HTTPS_PROXY" }))).toBe(
    "Acta goes through a:1, from HTTPS_PROXY.",
  );
  const manual: ProxySettings = { ...settings, mode: "manual" };
  expect(routeText(t, manual, route(null, { from: "here" }))).toBe("No address yet: Acta connects directly.");
  expect(routeText(t, { ...manual, address: "a:1" }, route("a:1", { from: "here" }))).toBe(
    "Acta goes through a:1, set here.",
  );
});

test("a failed connection is said in words, with its details", () => {
  expect(failureText(t, { why: "cert", issuer: "Example CA" }, true)).toBe(
    "The certificate is not trusted (issued by Example CA).",
  );
  expect(failureText(t, { why: "timeout", s: 15 }, true)).toBe("No answer after 15 s.");
  expect(failureText(t, { why: "ntlm" }, true)).toContain("set one above");
  expect(failureText(t, { why: "ntlm" }, false)).toContain("Settings › Network");
});

test("each field of the profile is saved by itself", () => {
  const store = openStore();
  api["people.updateProfile"](store, { name: "Alexandre" });
  api["people.updateProfile"](store, { jobTitle: "Designer" });
  expect(api["people.profile"](store, null)).toEqual({ name: "Alexandre", jobTitle: "Designer" });
  api["people.updateProfile"](store, { name: null });
  expect(api["people.profile"](store, null)).toEqual({ name: null, jobTitle: "Designer" });
  store.close();
});

test("folders not found are listed with the page they are attached to", async () => {
  const store = openStore();
  const dir = tempDir();
  const [here, gone] = ["here", "gone"].map((name) => path.join(dir, name)) as [string, string];
  for (const folder of [here, gone]) fs.mkdirSync(folder);
  const projectId = createProject(store, { title: "Atelier" }, "human");
  const topicId = createTopic(store, { projectId, title: "Naming" }, "human");
  addFolder(store, { owner: { level: "project", id: projectId }, path: here }, "human");
  addFolder(store, { owner: { level: "topic", id: topicId }, path: gone }, "human");
  expect(await api["folders.lost"](store, null)).toEqual([]);
  fs.rmdirSync(gone);
  const lost = await api["folders.lost"](store, null);
  expect(lost.map(({ folder, title }) => [path.basename(folder.path), title])).toEqual([["gone", "Naming"]]);
  store.close();
});

test("text size and plan usage are kept, and a wrong value takes the default", () => {
  expect(parsePreferences({ textSize: "large", hideUsage: true })).toMatchObject({
    textSize: "large",
    hideUsage: true,
  });
  expect(parsePreferences({ textSize: "huge", hideUsage: "yes", keepClaudeVersion: "yes" })).toMatchObject({
    ...{ textSize: "default", hideUsage: false, keepClaudeVersion: false },
  });
});
