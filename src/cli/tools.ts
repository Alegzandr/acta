/** The tools of `acta mcp`. Compact by design: every character here is read by a model (ADR 0005). */
import type { Store } from "../core/store/store.ts";

export interface Tool {
  name: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean };
  run(store: Store, args: Record<string, unknown>): string | Promise<string>;
}

export const TOOLS: readonly Tool[] = [];
