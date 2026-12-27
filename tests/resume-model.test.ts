import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { projectDirName } from "../src/core/claude/launch.ts";
import { modelToResume, resumeModel, type Saved, savedModel } from "../src/core/claude/resume-model.ts";
import { tempDir } from "./helpers.ts";

const none = { model: null, env: {} };
const saved = (model: string | null, chosen: Saved["chosen"] = null) => ({ model, chosen });

test("a conversation goes on with the version its family has now", () => {
  expect(modelToResume(saved("claude-opus-5-5"), none)).toBe("opus");
  expect(modelToResume(saved("claude-sonnet-5-20250929"), none)).toBe("sonnet");
  // Chosen for that conversation, though the user's own is another: the family stays.
  expect(modelToResume(saved("claude-sonnet-5-5"), { ...none, model: "opus" })).toBe("sonnet");
  expect(modelToResume(saved("claude-opus-4-6"), { ...none, model: "opus[1m]" })).toBe("opus[1m]");
});

test("what the user chose on purpose stays", () => {
  expect(modelToResume(saved("claude-opus-5-5", "version"), none)).toBeNull();
  // A family for this conversation alone: their own model is for the others.
  expect(modelToResume(saved("claude-opus-5-5", "family"), { ...none, model: "opusplan" })).toBe("opus");
  // Their settings hold to a version: each conversation keeps its own.
  expect(modelToResume(saved("claude-opus-5-5"), { ...none, model: "claude-opus-5-5" })).toBeNull();
  expect(modelToResume(saved("claude-opus-5"), { ...none, model: "claude-opus-5-5" })).toBeNull();
  expect(modelToResume(saved("claude-opus-5-6"), { ...none, model: "claude-opus-5-5" })).toBeNull();
});

test("Claude Code decides where it does so by itself, or where models have other names", () => {
  const opus = saved("claude-opus-5-5");
  expect(modelToResume(opus, { ...none, model: "opusplan" })).toBeNull();
  expect(modelToResume(saved("claude-haiku-4-5"), { ...none, model: "haiku" })).toBeNull();
  for (const name of ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_MODEL"]) {
    expect(modelToResume(opus, { ...none, env: { [name]: "claude-opus-5-5" } }), name).toBeNull();
  }
  expect(modelToResume(opus, { ...none, env: { CLAUDE_CODE_USE_BEDROCK: "1" } })).toBeNull();
  expect(modelToResume(opus, { ...none, env: { CLAUDE_CODE_USE_BEDROCK: "0" } })).toBe("opus");
  for (const other of [null, "<synthetic>", "us.anthropic.claude-opus-5-5-v1:0", "my-model"]) {
    expect(modelToResume(saved(other), none)).toBeNull();
  }
});

const answer = (model: string, more = {}) => ({
  ...{ type: "assistant", isSidechain: false, ...more },
  message: { role: "assistant", model, content: [{ type: "text", text: "é".repeat(1000) }] },
});
const said = (content: string) => ({ type: "user", isSidechain: false, message: { role: "user", content } });
const command = (args: string) =>
  said(
    `<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>${args}</command-args>`,
  );
const output = (text: string) => said(`<local-command-stdout>${text}</local-command-stdout>`);
function transcript(...lines: object[]): string {
  const file = path.join(tempDir(), "one.jsonl");
  fs.writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  return file;
}

test("the last answer of the conversation says its model", async () => {
  const many = Array.from({ length: 1500 }, () => answer("claude-opus-5"));
  const file = transcript(
    ...many,
    answer("claude-opus-5-5"),
    answer("claude-haiku-4-5", { isSidechain: true }),
    answer("<synthetic>"),
    said('quoted: {"type":"assistant","message":{"model":"claude-sonnet-5"}} <command-name>/model</command-name>'),
  );
  // Read in several parts.
  expect(fs.statSync(file).size).toBeGreaterThan(2 << 20);
  expect(await savedModel(file)).toEqual(saved("claude-opus-5-5"));
  expect(await savedModel(transcript())).toEqual(saved(null));
});

test("what the user gave the conversation holds until another choice", async () => {
  // As Claude Code 2.1.358 writes them.
  const opus = answer("claude-opus-5-5");
  const set = (args: string, name = "Opus 5.5") => [
    command(args),
    output(`Set model to \`${name}\` and saved as your default for new sessions`),
  ];
  const chosen = async (...lines: object[]) => (await savedModel(transcript(...lines))).chosen;
  expect(await chosen(...set("claude-opus-5-5"), opus)).toBe("version");
  expect(await chosen(...set("opus"), opus)).toBeNull();
  expect(await chosen(...set("opus[1m]"), opus)).toBeNull();
  expect(await chosen(...set("claude-opus-5-5"), opus, ...set("opus"), opus)).toBeNull();
  const session = output("Set model to `Opus 5.5` for this session only");
  expect(await chosen(command(""), session, opus)).toBe("family");
  // The picker closed as it was, and a name that is refused, choose nothing.
  expect(await chosen(...set("claude-opus-5-5"), command(""), output("Kept model as `Opus 5.5`"), opus)).toBe(
    "version",
  );
  expect(await chosen(command("claude-opus-9"), output("Unable to validate model: claude-opus-9"), opus)).toBeNull();
  // The other form of these lines.
  const system = (content: string) => ({ type: "system", subtype: "local_command", isSidechain: false, content });
  const asked = system("<command-name>/model</command-name>\n<command-args>claude-opus-5-5</command-args>");
  const told = system("<local-command-stdout>Set model to `Opus 5.5`</local-command-stdout>");
  expect(await chosen(asked, told, opus)).toBe("version");
});

test("the folder's settings count, and a transcript that is gone changes nothing", async () => {
  const [configDir, cwd] = [tempDir(), tempDir()];
  const dir = path.join(configDir, "projects", projectDirName(cwd) as string);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(transcript(answer("claude-opus-5-5")), path.join(dir, "a.jsonl"));
  const env = { CLAUDE_CONFIG_DIR: configDir };
  const at = { configDir, cwd, id: "a" };
  expect(await resumeModel(at, env)).toBe("opus");
  expect(await resumeModel({ ...at, id: "b" }, env)).toBeNull();
  fs.mkdirSync(path.join(cwd, ".claude"));
  fs.writeFileSync(path.join(cwd, ".claude", "settings.local.json"), '{"model":"claude-opus-5-5"}');
  expect(await resumeModel(at, env)).toBeNull();
});
