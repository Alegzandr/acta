/**
 * Whether a component may draw all it has. Not in its first frame: what a
 * screen can show comes at once, and the rest just after, without holding keys
 * or clicks.
 */
import { startTransition, useEffect, useState } from "react";

export function useWhole(): boolean {
  const [whole, setWhole] = useState(false);
  useEffect(() => startTransition(() => setWhole(true)), []);
  return whole;
}
