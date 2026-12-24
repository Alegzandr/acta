/** Attached files as the page shows them (docs/design/components-attachments.md 5). */
import type { Attachment } from "../../core/model.ts";
import type { Os } from "../../core/paths.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import type { Language } from "../../shared/preferences.ts";
import { isProgramName } from "../../shared/programs.ts";

const CHIP_NAME_MAX = 28;
/** What the viewer shows of a text. */
export const TEXT_VIEW_BYTES = 1024 * 1024;

/** "Quarterly-rev…al.pdf": cut in the middle, so that the extension stays. */
export function middleName(name: string, max = CHIP_NAME_MAX): string {
  const chars = [...name];
  if (chars.length <= max) return name;
  const dot = chars.lastIndexOf(".");
  const extension = dot > 0 && dot < chars.length - 1 && chars.length - dot <= 9 ? chars.slice(dot) : [];
  const stem = chars.slice(0, chars.length - extension.length);
  const keep = Math.max(2, max - extension.length - 1);
  const tail = Math.min(Math.floor(keep / 3), stem.length);
  return [...stem.slice(0, keep - tail), "…", ...stem.slice(stem.length - tail), ...extension].join("");
}

/** "Pasted image 2026-11-21 14.05.png": the name of a file, never localised further. */
export function pastedName(t: Translate, at: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return t("attach.pasted_name", {
    date: `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`,
    time: `${two(at.getHours())}.${two(at.getMinutes())}`,
  });
}

/** Images first, then the others, each in the order they came. */
export const stripOrder = <T extends { kind: Attachment["kind"] | null }>(files: readonly T[]): T[] => [
  ...files.filter(({ kind }) => kind === "image"),
  ...files.filter(({ kind }) => kind !== "image"),
];

export const viewable = ({ kind }: Attachment) => kind === "image" || kind === "text";

/** Acta never opens what would run. The main process looks again before it writes anything. */
export const openable = ({ name }: Attachment, platform: NodeJS.Platform) =>
  !isProgramName(
    name,
    ({ win32: "windows", darwin: "macos" } as Partial<Record<NodeJS.Platform, Os>>)[platform] ?? "linux",
  );

/** "3.4 MB, 3024 x 4032". */
export const fileDetail = (language: Language, { size, pixels }: Attachment) =>
  [sizeText(language, size), pixels && `${pixels.width} x ${pixels.height}`].filter(Boolean).join(", ");

/** The start of a text file, never ending inside a character. */
export function textView(bytes: Uint8Array, size: number): { text: string; cut: boolean } {
  const cut = size > bytes.length;
  return { text: new TextDecoder().decode(bytes, { stream: cut }), cut };
}
