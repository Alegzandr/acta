/**
 * `next`, made of the parts of `held` that did not change. What is equal keeps
 * its identity, so that an answer read again redraws nothing when it says the
 * same, and only the rows that differ when it does not.
 */
export function share<T>(held: unknown, next: T): T {
  if (Object.is(held, next)) return next;
  if (Array.isArray(held) && Array.isArray(next)) {
    let same = held.length === next.length;
    const parts = next.map((one, i) => {
      const part = share(held[i], one);
      same &&= Object.is(part, held[i]);
      return part;
    });
    return (same ? held : parts) as T;
  }
  if (!isPlain(held) || !isPlain(next)) return next;
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(held).length;
  const parts: Record<string, unknown> = {};
  for (const key of keys) {
    parts[key] = share(held[key], next[key]);
    same &&= Object.hasOwn(held, key) && Object.is(parts[key], held[key]);
  }
  return (same ? held : parts) as T;
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}
