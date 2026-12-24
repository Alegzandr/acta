/** The folders that hold the sign-ins of the chat and of the agent browser. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { ProfileFolder } from "../../src/main/web/profiles.ts";
import { tempDir } from "../helpers.ts";

const write = (file: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "Alexandre");
};

test("what was cleared goes at the next start, what was signed in since stays", () => {
  const data = tempDir();
  const web = path.join(data, "webview");
  write(path.join(web, "EBWebView", "Cookies"));
  const folder = new ProfileFolder(data, "chat");
  expect(folder.path).toBe(path.join(web, "1"));
  write(path.join(folder.path, "Cookies"));
  // A start without a clear keeps everything, the sign-ins of 0.7 too.
  expect(new ProfileFolder(data, "chat").path).toBe(folder.path);
  expect(fs.readdirSync(web).sort()).toEqual(["1", "EBWebView"]);

  folder.renew();
  expect(folder.path).toBe(path.join(web, "2"));
  // Those of 0.7 at once. Chromium still holds the other one.
  expect(fs.readdirSync(web).sort()).toEqual(["1", "2"]);
  write(path.join(folder.path, "Cookies"));

  const next = new ProfileFolder(data, "chat");
  expect(next.path).toBe(path.join(web, "2"));
  expect(fs.readdirSync(web)).toEqual(["2"]);
  expect(fs.readdirSync(next.path)).toEqual(["Cookies"]);
  expect(new ProfileFolder(data, "browser").path).toBe(path.join(data, "agent-browser", "1"));
});
