/** What the pages of a topic, an epic and a project share. */
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type { Owner, RecordRef } from "../../core/model.ts";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { call, type Query, reload } from "../data.ts";
import { Button, LoadError, Notice, Page, PageState } from "../design/index.ts";
import { useMark } from "../marks.ts";

/** Puts a record back from the page that still shows it. */
export function Restore({ record }: { record: RecordRef }) {
  const app = useApp();
  const restore = () => void act(app, "trash.restore", record);
  return (
    <Button compact onClick={restore}>
      {app.t("common.restore")}
    </Button>
  );
}

interface RecordPageProps<T> {
  owner: Owner;
  query: Query<T>;
  /** `notice`: the record went to the trash while it was on screen, and is still read there. */
  children(record: T, notice: ReactNode): ReactNode;
}

/** A record's page, which stays readable when the record is deleted under the reader. */
export function RecordPage<T>({ owner, query, children }: RecordPageProps<T>) {
  const { t } = useApp();
  const last = useRef<T>(undefined);
  if (query.data !== undefined) last.current = query.data;
  useMark("page", last.current !== undefined);
  const gone = query.error?.code === "not_found";
  const title = t(`deleted.notice.${owner.level}`);
  if (query.error && !gone) return <LoadError onRetry={reload} />;
  if (last.current !== undefined) {
    return children(
      last.current,
      gone && <Notice actions={<Restore record={{ kind: owner.level, id: owner.id }} />}>{title}</Notice>,
    );
  }
  if (!gone) return null;
  return (
    <Page head={null}>
      <PageState title={title} action={<Restore record={{ kind: owner.level, id: owner.id }} />} />
    </Page>
  );
}

/**
 * Marks a record read while its page is in front of someone. Returns when it
 * was last read before that: what Claude Code wrote after is new.
 */
export function useSeen(
  { kind, id }: RecordRef,
  updatedAt: number,
  /** Read once this is on screen: a narrow list hides its reader. */
  box?: RefObject<HTMLElement | null>,
): number | null {
  const [before, setBefore] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    let gone = false;
    void call("seen.at", { kind, id }).then((result) => {
      if (!gone) setBefore("ok" in result ? result.ok : null);
    });
    return () => {
      gone = true;
    };
  }, [kind, id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each change of the record is one more thing read
  useEffect(() => {
    if (before === undefined) return;
    const mark = () => {
      if (document.hasFocus()) void call("seen.mark", { kind, id });
    };
    const shown = new IntersectionObserver(([entry]) => entry?.isIntersecting && mark());
    if (box?.current) shown.observe(box.current);
    else mark();
    const onFocus = () => {
      if (!box?.current || box.current.getClientRects().length > 0) mark();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      shown.disconnect();
      window.removeEventListener("focus", onFocus);
    };
  }, [before, kind, id, updatedAt]);
  return before ?? null;
}

/** The items a page was left with a draft of, by id. */
export function leftOpen(fields: string[], kind: "entry" | "question" | "note"): number[] {
  // One is open: a question is corrected, or once answered its answer.
  const starts = kind === "question" ? ["question_", "answer_"] : [`${kind}_`];
  return starts.flatMap((start) =>
    fields.filter((field) => field.startsWith(start)).map((field) => Number(field.slice(start.length))),
  );
}
