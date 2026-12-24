/** Paths compared as text, for the page: the disk is the core's business (core/folder-path.ts). */
const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean);

/** Whether one folder is the other, or holds it. A drive letter's path ignores case. */
export function samePlace(a: string, b: string): boolean {
  const windows = /^[a-z]:|^\\\\/i.test(a);
  const [x, y] = [a, b].map((path) => parts(windows ? path.toLowerCase() : path)) as [string[], string[]];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((part, i) => part === long[i]);
}
