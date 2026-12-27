/**
 * The model a conversation goes on with (ADR 0002, amendment 2026-12-27).
 * Claude Code resumes one on the exact model it was saved on, so a page's
 * conversation would stay on an old version for good. Acta names its family
 * instead, "opus", which Claude Code resolves to the version it would use now.
 * What the user chose on purpose stays.
 */
import fs from "node:fs";
import path from "node:path";
import { projectDirName } from "./launch.ts";
import { isOn, type ReadSettings, readSettings } from "./settings-read.ts";

const FAMILY = /^(?:claude-)?(opus|sonnet|haiku|fable)(-\d[\w.-]*)?(\[1m\])?$/;

export interface Saved {
  /** Of the last answer. */
  model: string | null;
  /** What the user gave this conversation: a version by its name, or a family for it alone. */
  chosen: "version" | "family" | null;
}

/** Null: Claude Code decides, as if Acta were not there. */
export function modelToResume({ model, chosen }: Saved, settings: ReadSettings): string | null {
  const [, family, version] = FAMILY.exec(model ?? "") ?? [];
  if (!family || !version || chosen === "version" || decidesItself(settings.env)) return null;
  // The user's own model is for the others.
  if (chosen === "family") return family;
  const wanted = settings.model;
  // Claude Code follows these two by itself when it resumes.
  if (wanted === "opusplan" && (family === "opus" || family === "sonnet")) return null;
  if (wanted === "haiku" && (family === "haiku" || family === "sonnet")) return null;
  const [, own, held] = FAMILY.exec(wanted ?? "") ?? [];
  if (own !== family) return family;
  // They hold to a version: each conversation keeps its own, or a newer one would go back to it.
  return held ? null : wanted;
}

/** The environment names the models, or a provider whose models have other names. */
const decidesItself = (env: ReadSettings["env"]) =>
  Object.entries(env).some(
    ([name, value]) =>
      /^(?:ANTHROPIC_(?:MODEL|BASE_URL|DEFAULT_(?:\w+_)?MODEL)|CLAUDE_CODE_USE_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_AWS))$/i.test(
        name,
      ) && isOn(value),
  );

const has = (line: Buffer, text: string) => line.includes(text);

/** From a transcript: read to its end in parts, and only the few lines that matter are parsed. */
export async function savedModel(file: string): Promise<Saved> {
  let last: Buffer | null = null;
  let chosen: Saved["chosen"] = null;
  /** The words of a `/model` whose answer has not been read yet. */
  let asked: string | null = null;
  const take = (line: Buffer) => {
    if (has(line, '"isSidechain":true')) return;
    if (has(line, '"type":"assistant"')) {
      if (has(line, '"model":"claude-')) last = line;
    } else if (has(line, "<command-name>/model</command-name>")) {
      asked = /^\s*<command-name>[\s\S]*<command-args>([^<]*)</.exec(textOf(line))?.[1] ?? "";
    } else if (has(line, "<local-command-stdout>")) {
      const said = /^\s*<local-command-stdout>Set model to ([^\n]*)/.exec(textOf(line))?.[1];
      // Refused, or the picker closed as it was: nothing was chosen.
      if (said !== undefined && asked !== null) {
        // `/model opus` follows the versions, `/model claude-opus-5-5` holds to one. The picker has families only.
        chosen = /\d/.test(asked.replace("[1m]", ""))
          ? "version"
          : /\bthis session only\b/.test(said)
            ? "family"
            : null;
      }
      asked = null;
    }
  };
  let rest: Buffer[] = [];
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
    let from = 0;
    for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
      const part = chunk.subarray(from, end);
      take(rest.length > 0 ? Buffer.concat([...rest, part]) : part);
      rest = [];
      from = end + 1;
    }
    if (from < chunk.length) rest.push(chunk.subarray(from));
  }
  if (rest.length > 0) take(Buffer.concat(rest));
  return { model: last && modelOf(last), chosen };
}

function parsed(line: Buffer): { message?: { model?: unknown; content?: unknown }; content?: unknown } {
  try {
    return JSON.parse(line.toString("utf8")) ?? {};
  } catch {
    return {};
  }
}
function modelOf(line: Buffer): string | null {
  const model = parsed(line).message?.model;
  return typeof model === "string" ? model : null;
}
function textOf(line: Buffer): string {
  const { message, content = message?.content } = parsed(line);
  return typeof content === "string" ? content : "";
}

/** What `--model` takes for a conversation that is resumed. A transcript that cannot be read changes nothing. */
export async function resumeModel(
  { configDir, cwd, id }: { configDir: string; cwd: string; id: string },
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const name = projectDirName(cwd);
  if (!name) return null;
  try {
    const [saved, settings] = await Promise.all([
      savedModel(path.join(configDir, "projects", name, `${id}.jsonl`)),
      readSettings(env, { cwd }),
    ]);
    return modelToResume(saved, settings);
  } catch {
    return null;
  }
}
