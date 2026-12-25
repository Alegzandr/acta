import type { ReactNode } from "react";
import type { RecordRef } from "../../core/model.ts";
import { useApp } from "../context.ts";
import type { Query } from "../data.ts";
import { reload } from "../data.ts";
import { LoadError, Page, PageSkeleton, PageState } from "../design/index.ts";
import { Restore } from "../record/page-parts.tsx";

/** The record was deleted, or the undo of its creation took it away. */
function PageGone({ record }: { record?: RecordRef | undefined }) {
  const { t } = useApp();
  return (
    <Page head={null}>
      <PageState title={t("page.gone")} action={record && <Restore record={record} />} />
    </Page>
  );
}

interface LoadedProps<T> {
  query: Query<T>;
  /** What the page is of, to bring back when it is gone. */
  record?: RecordRef;
  children: (data: T) => ReactNode;
}

/** The shape of a page while the first answer is on its way (a few ms), the page, or its load error. */
export function Loaded<T>({ query, record, children }: LoadedProps<T>) {
  if (query.error?.code === "not_found") return <PageGone record={record} />;
  if (query.error) return <LoadError onRetry={reload} />;
  return query.data === undefined ? <PageSkeleton /> : children(query.data);
}
