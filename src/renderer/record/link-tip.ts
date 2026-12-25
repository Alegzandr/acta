import { middleTruncate } from "../markdown/policy.ts";

const TIP_MAX = 120;

/** The address said under the pointer. Its host is never cut: the name of a link says what one wants, not where it goes. */
export function addressTip(url: string): string {
  const { origin } = new URL(url);
  return origin + middleTruncate(url.slice(origin.length), Math.max(24, TIP_MAX - origin.length));
}
