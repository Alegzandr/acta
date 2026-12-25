import { ArrowLeft, ChevronDown, ChevronRight } from "lucide-react";
import type { CSSProperties, ReactNode, TextareaHTMLAttributes } from "react";
import { Button, Icon, tip } from "../components/controls";
import { UnreadDot } from "../components/marks";
import { Column, type Crumb, Crumbs, Page } from "../components/page";
import { useStrings } from "../strings";

export type ListPageProps = {
  head: ReactNode;
  /** Search, filters: what stays above the list. */
  tools?: ReactNode;
  /** ListGroup and Item rows, virtualised by the app when there are many. */
  children: ReactNode;
  /**
   * What is chosen, or a PageState. The page hides it when it has no room:
   * opening a row then goes to the record's own page.
   */
  detail: ReactNode;
  /** For what has no page of its own: where there is no room beside the list, the reader takes its place. */
  reading?: { on: boolean; back: string; onBack: () => void };
};

export function ListPage({ head, tools, children, detail, reading }: ListPageProps) {
  return (
    <Page head={head}>
      <div className="a-columns a-list" data-reading={reading?.on || undefined}>
        <Column className="a-list-side">
          {tools && <div className="a-list-tools">{tools}</div>}
          <div className="a-list-scroll" data-scroll="list">
            {children}
          </div>
        </Column>
        <Column className="a-detail">
          {reading && (
            <div className="a-list-back">
              <Button variant="ghost" compact icon={ArrowLeft} onClick={reading.onBack}>
                {reading.back}
              </Button>
            </div>
          )}
          {detail}
        </Column>
      </div>
    </Page>
  );
}

/** One line of a list's tools: filters at the left, a count or an action at the end. */
export function ToolLine({ end, children }: { end?: ReactNode; children?: ReactNode }) {
  return (
    <div className="a-list-line">
      {children}
      {end && <span className="a-region-end">{end}</span>}
    </div>
  );
}

type ListGroupProps = {
  title: string;
  count?: number;
  end?: ReactNode;
  /** Of a group that folds to this header, inside a section with `groupKeys`. */
  fold?: { id: string; open: boolean; onToggle: () => void; unread?: boolean };
};

export function ListGroup({ title, count, end, fold }: ListGroupProps) {
  const t = useStrings();
  const inside = (
    <>
      <span className="a-truncate">{title}</span>
      {count !== undefined && <span className="a-num">{count}</span>}
    </>
  );
  const last = end && <span className="a-list-group-end">{end}</span>;
  if (!fold)
    return (
      <h2 className="a-list-group">
        {inside}
        {last}
      </h2>
    );
  const { id, open, onToggle, unread } = fold;
  return (
    <h2 className="a-list-group">
      <button
        type="button"
        className="a-list-fold"
        data-group-head={id}
        aria-expanded={open}
        onClick={onToggle}
        {...tip(t(open ? "group.fold" : "group.unfold", { name: title }))}
      >
        <span className="a-region-chevron">
          <Icon of={open ? ChevronDown : ChevronRight} />
        </span>
        {inside}
        {!open && unread && <UnreadDot label={t("tree.unread")} />}
      </button>
      {last}
    </h2>
  );
}

export type OutlineHeading = { id: string; title: string; depth: 0 | 1 | 2 };

type ReaderProps = {
  /** Or the field it is typed in. */
  title: ReactNode;
  summary?: string;
  facts?: ReactNode;
  actions?: ReactNode;
  /** Above the body: superseded, to check, may contradict. */
  notice?: ReactNode;
  outline?: { headings: OutlineHeading[]; current?: string; onGo: (id: string) => void };
  children: ReactNode;
};

/** An entry read in place. Inside ReaderPage it is a page of its own. */
export function Reader({ title, summary, facts, actions, notice, outline, children }: ReaderProps) {
  const t = useStrings();
  return (
    <article className="a-reader">
      <header className="a-reader-head">
        <h2 className="a-title">{title}</h2>
        {actions && <div className="a-head-actions">{actions}</div>}
        {summary && <p className="a-reader-summary">{summary}</p>}
        {facts && <div className="a-facts">{facts}</div>}
      </header>
      {notice}
      <div className="a-reader-body">
        <div>{children}</div>
        {outline && outline.headings.length > 1 && (
          <nav className="a-outline" aria-label={t("doc.contents")}>
            <div className="a-outline-title">{t("doc.contents")}</div>
            {outline.headings.map((heading) => (
              <button
                key={heading.id}
                type="button"
                aria-current={heading.id === outline.current || undefined}
                style={{ "--depth": heading.depth } as CSSProperties}
                onClick={() => outline.onGo(heading.id)}
              >
                {heading.title}
              </button>
            ))}
          </nav>
        )}
      </div>
    </article>
  );
}

export function ReaderPage({ crumbs, children }: { crumbs?: Crumb[]; children: ReactNode }) {
  return (
    <main className="a-reader-page">
      {crumbs && <Crumbs crumbs={crumbs} />}
      {children}
    </main>
  );
}

type ComposerProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "children"> & {
  /** The app's Markdown editor, in place of the field. */
  editor?: ReactNode;
  /** Attach, dictate, Report to. */
  tools?: ReactNode;
  submit: ReactNode;
  onSubmit?: () => void;
};

/** Where a note is written, and where a text is corrected. */
export function Composer({ editor, tools, submit, onSubmit, ...field }: ComposerProps) {
  return (
    <div className="a-composer">
      {editor ?? (
        <textarea
          {...field}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) onSubmit?.();
          }}
        />
      )}
      <div className="a-composer-foot">
        {tools}
        <span>{submit}</span>
      </div>
    </div>
  );
}

type FieldRowProps = {
  label: string;
  /** The label's own tooltip. */
  tooltip?: string;
  mono?: boolean;
  /** What is typed in place of the value, or a value of several lines: it takes the whole width. */
  open?: boolean;
  actions?: ReactNode;
  children: ReactNode;
};

export function Fields({ children }: { children: ReactNode }) {
  return <div className="a-fields">{children}</div>;
}

export function FieldRow({ label, tooltip, mono, open, actions, children }: FieldRowProps) {
  return (
    <div className="a-field-row">
      <span className="a-truncate" {...(tooltip ? tip(tooltip) : {})}>
        {label}
      </span>
      <div className="a-field-value" data-mono={mono || undefined} data-open={open || undefined}>
        {open ? <div className="a-field-open">{children}</div> : <span className="a-truncate">{children}</span>}
        {actions}
      </div>
    </div>
  );
}
