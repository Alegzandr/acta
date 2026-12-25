/**
 * Whether an agent sits idle at its prompt, so a command can be typed for
 * the user. A wrong "idle" would type into a session at work, or answer a
 * question; a wrong "busy" only costs a new session. So anything unusual is
 * busy, a numbered list in a reply included.
 */
export const QUIET_MS = 1_500;

const BUSY = /esc to (interrupt|cancel)|do you want|would you like|do you trust/i;
/** Without the box around it. */
const inside = (line: string) => line.replace(/^[\s\u2500-\u257f|]+|[\s\u2500-\u257f|]+$/g, "");
/** `>` of Claude Code and Gemini, `›` of Codex. */
const CHOICE = /^[>❯›\s]*\d+\. /;
const PROMPT = /^[>❯›]/;
/** Claude Code's hint in an empty box, when it is not dimmed: only whole. */
const HINT = /^Try ".+"$/;

/** `plain` is the same screen without its dimmed and inverse cells: the hint, and the cursor Claude Code draws. */
export function agentIdle(screen: string[], plain: string[], quietMs: number): boolean {
  if (quietMs < QUIET_MS || BUSY.test(screen.join("\n"))) return false;
  if (screen.some((line) => CHOICE.test(inside(line)))) return false;
  const prompt = plain.map(inside).findLast((line) => PROMPT.test(line));
  if (prompt === undefined) return false;
  const typed = prompt.slice(1).trim();
  return typed === "" || HINT.test(typed);
}
