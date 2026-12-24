/** From what a drawn text shows back to its source. */

/** How much of `source` it takes to show `shown`: signs between are skipped. */
export function align(shown: string, source: string): number {
  let at = 0;
  for (const c of shown) {
    if (/\s/.test(c)) {
      if (/\s/.test(source[at] ?? "")) at += 1;
      continue;
    }
    const found = source.indexOf(c, at);
    if (found < 0 || found - at >= 64) continue;
    // `&` may be written `&amp;`.
    at =
      found +
      (c === "&" ? (/^&(?:amp|#0*38|#x0*26);/i.exec(source.slice(found, found + 12))?.[0].length ?? 1) : c.length);
  }
  return at;
}
