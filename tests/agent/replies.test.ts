/**
 * What Claude Code reads, word for word: `replies/*.txt` hold the calls and
 * their replies. The texts are tuned, and these were compared with those of the
 * Rust app: a difference is a decision, taken by `npx vitest run tests/agent/replies.test.ts -u`.
 *
 * `>>> tool {args}` calls a tool, `$$$ command <<< "input"` runs one of `acta`,
 * `!!! commit|write|branch|remove` changes the repository. `{x*9}` is nine x.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { Desk, quietDesk } from "./desk.ts";

quietDesk();

const REPLIES = path.join(import.meta.dirname, "replies");
const FILES: Record<string, string> = {
  "m.md": "# Memory file\n\nSome text here.\n",
  "meet.vtt": `WEBVTT\n\n${Array.from({ length: 400 }, (_, i) => {
    const at = `00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;
    return `${at}.000 --> ${at}.900\n<v ${i % 2 ? "Marie" : "Alexandre"}>Sentence number ${i} about the terminal.\n\n`;
  }).join("")}`,
};

const unpacked = (text: string) =>
  text.replace(/\{([^{}*]+)\*(\d+)\}/g, (_, part: string, n) => part.repeat(Number(n)));

function change(desk: Desk, line: string): void {
  const [action, name = "", text = ""] = line.split(" ");
  if (action === "commit") desk.repo.commit(name, `${text}\n`, text);
  else if (action === "write") desk.repo.write(name, `${text}\n`);
  else if (action === "remove") fs.rmSync(path.join(desk.repo.dir, name));
  else desk.repo.git("checkout", "-q", "-b", name);
}

test.each(fs.readdirSync(REPLIES))("%s", async (name) => {
  const file = path.join(REPLIES, name);
  const desk = new Desk();
  const files = path.join(desk.repo.tmp, "files");
  fs.mkdirSync(files);
  for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(files, name), text);
  // As JSON reads it, on Windows too.
  const placed = (text: string) =>
    unpacked(text)
      .replaceAll("FILES", files.replaceAll("\\", "/"))
      .replaceAll("REPO", desk.repo.dir.replaceAll("\\", "/"));
  const session = desk.session();
  const said: string[] = [];
  const reply = (text: string) => said.push(desk.steady(text).replaceAll(files.replaceAll("\\", "/"), "FILES"));
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const [, mark, rest = ""] = /^(>>>|\$\$\$|!!!) (.*)$/.exec(line) ?? [];
    if (!mark) continue;
    said.push(line);
    if (mark === "!!!") change(desk, rest);
    else if (mark === ">>>") {
      const [, tool = "", args = "{}"] = /^(\w+) ?(.*)$/.exec(rest) ?? [];
      reply(await session.call(tool, JSON.parse(placed(args || "{}"))));
    } else {
      const [command = "", input = '""'] = placed(rest).split(" <<< ");
      const words = command.split(" ");
      const env = words.filter((word) => /^[A-Z_]+=/.test(word)).map((word) => word.split("=") as [string, string]);
      const argv = words.slice(env.length);
      reply(await desk.run(argv, { input: JSON.parse(input), env: Object.fromEntries(env) }));
    }
  }
  await expect(`${said.join("\n")}\n`).toMatchFileSnapshot(file);
});
