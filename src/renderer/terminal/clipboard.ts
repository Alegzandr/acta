/** A program may fill the clipboard only just after a key pressed in its terminal, and not with a flood. */
const COPY_WINDOW_MS = 5_000;
const COPY_MAX = 64 * 1024;

/** The text an OSC 52 sequence may copy, or null. Reading the clipboard is never answered. */
export function copiedText(data: string, focused: boolean, sinceKeyMs: number): string | null {
  const encoded = data.slice(data.indexOf(";") + 1);
  if (encoded === "?" || !focused || sinceKeyMs > COPY_WINDOW_MS || encoded.length > (COPY_MAX * 4) / 3 + 4)
    return null;
  try {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    return bytes.length > COPY_MAX ? null : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Not base64, or not text.
    return null;
  }
}
