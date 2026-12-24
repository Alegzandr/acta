import type { ReactNode } from "react";
import { useApp } from "../context.ts";
import type { Query } from "../data.ts";
import { reload } from "../data.ts";
import { LoadError, Page, PageState } from "../design/index.ts";

/** The record was deleted, or the undo of its creation took it away. */
function PageGone() {
  const { t } = useApp();
  return (
    <Page head={null}>
      <PageState title={t("page.gone")} />
    </Page>
  );
}

/** Nothing while the first answer is on its way (a few ms), the page, or its load error. */
export function Loaded<T>({ query, children }: { query: Query<T>; children: (data: T) => ReactNode }) {
  if (query.error?.code === "not_found") return <PageGone />;
  if (query.error) return <LoadError onRetry={reload} />;
  return query.data === undefined ? null : children(query.data);
}
