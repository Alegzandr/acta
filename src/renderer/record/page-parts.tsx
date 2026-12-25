/** What the pages of a topic, an epic and a project share. */
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import type { WireError } from "../../core/error.ts";
import { importId, type Owner, type RecordRef, refId } from "../../core/model.ts";
import { act } from "../act.ts";
import { type AppContext, useApp } from "../context.ts";
import { call, type Query, reload, useQuery } from "../data.ts";
import { Button, LoadError, Notice, Page, PageState } from "../design/index.ts";
import { saveError } from "../disk-reason.ts";
import { useMark } from "../marks.ts";

/** What to restore before it: the project or the epic it was deleted with, by its name. */
async function parentFirst(t: AppContext["t"], { kind, id }: WireError["data"]): Promise<string> {
  if (kind === "import") return t("trash.import_first", { id: importId(Number(id)) });
  const parent = refId({ kind, id } as RecordRef);
  const all = await call("trash.list", { limit: PARENTS });
  const row = "ok" in all ? all.ok.items.find(({ record }) => refId(record) === parent) : undefined;
  return t("trash.parent_first", { what: `${parent} ${row?.label ?? ""}`.trimEnd() });
}
/** Those deleted last; one further down is named by its id. */
const PARENTS = 200;

/** Puts a record back from the page that still shows it. Nothing once it was deleted permanently. */
export function Restore({ record }: { record: RecordRef }) {
  const app = useApp();
  const inTrash = useQuery("trash.has", record).data;
  if (!inTrash) return null;
  const restore = () =>
    void act(app, "trash.restore", record, {
      failed: (error) => {
        if (error.code !== "parent_deleted") return saveError(app.t, error);
        void parentFirst(app.t, error.data).then((text) => app.toast(text, "error"));
        return null;
      },
    });
  return (
    <Button compact onClick={restore}>
      {app.t("common.restore")}
    </Button>
  );
}

/** What a page of a record that is not there says instead. */
export function GoneState({ owner: { level, id } }: { owner: Owner }) {
  const { t } = useApp();
  const record = { kind: level, id };
  const inTrash = useQuery("trash.has", record).data;
  if (inTrash === undefined) return null;
  return (
    <PageState
      title={t(inTrash ? `deleted.notice.${level}` : "page.deleted")}
      action={inTrash && <Restore record={record} />}
    />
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
  if (query.error && !gone) return <LoadError onRetry={reload} />;
  if (last.current !== undefined) {
    return children(
      last.current,
      gone && (
        <Notice actions={<Restore record={{ kind: owner.level, id: owner.id }} />}>
          {t(`deleted.notice.${owner.level}`)}
        </Notice>
      ),
    );
  }
  if (!gone) return null;
  return (
    <Page head={null}>
      <GoneState owner={owner} />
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
