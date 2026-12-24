import type { ReactNode } from "react";
import type { Query } from "../data.ts";
import { reload } from "../data.ts";
import { LoadError } from "../design/index.ts";

/** Nothing while the first answer is on its way (a few ms), the page, or its load error. */
export function Loaded<T>({ query, children }: { query: Query<T>; children: (data: T) => ReactNode }) {
  if (query.error) return <LoadError onRetry={reload} />;
  return query.data === undefined ? null : children(query.data);
}
