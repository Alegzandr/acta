/** From what a drawn text shows back to its source. */

const REFERENCE = /&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,31});/gi;
const COMMON: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** Whether `reference`, such as `&copy;`, may show as `c`. No name stands for a letter or a digit of ASCII. */
function shows(reference: string, c: string): boolean {
  const name = reference.slice(1, -1);
  if (/^#x/i.test(name)) return Number.parseInt(name.slice(2), 16) === c.codePointAt(0);
  if (name.startsWith("#")) return Number(name.slice(1)) === c.codePointAt(0);
  // `&LT;` is `&lt;`, but `&Lt;` is another sign.
  const common = COMMON[name === name.toUpperCase() ? name.toLowerCase() : name];
  return common === undefined ? !/[\da-z]/i.test(c) : common === c;
}

/** How much of `source` it takes to show `shown`: signs between are skipped. */
export function align(shown: string, source: string): number {
  const references = [...source.matchAll(REFERENCE)];
  let next = 0;
  let at = 0;
  let done = 0;
  for (const c of shown) {
    const rest = done;
    done += c.length;
    while ((references[next]?.index ?? at) < at) next += 1;
    const [reference = ""] = references[next] ?? [];
    const from = references[next]?.index ?? -1;
    const space = /\s/.test(c);
    const found = space ? (/\s/.test(source[at] ?? "") ? at : -1) : source.indexOf(c, at);
    const isNear = from >= 0 && from - at < 64 && (found < 0 || from <= found);
    if (isNear && shows(reference, c) && (!space || /^[*_~`]*$/.test(source.slice(at, from)))) {
      const end = from + reference.length;
      // In code it shows as typed; `&amp;amp;` shows as `&amp;`.
      const isTyped = shown.startsWith(reference, rest) && !source.startsWith(reference.slice(1), end);
      at = isTyped ? from + 1 : end;
    } else if (found >= 0 && found - at < 64) at = found + (space ? 1 : c.length);
  }
  return at;
}
