import type { LucideIcon } from "lucide-react";
import { Bot, Plus, SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";
import { Fragment } from "react";
import { useStrings } from "../strings";
import { Button, Icon, tip } from "./controls";

/** Fills a sheet and measures itself; everything under it can ask its size. */
export function Page({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <main className="a-page">
      <div className="a-page-frame">
        {head}
        {children}
      </div>
    </main>
  );
}

export type Crumb = { label: string; onOpen: () => void };

type PageHeadProps = {
  crumbs?: Crumb[];
  /** At the right of the breadcrumb: a count, an update time. */
  meta?: ReactNode;
  /** The record's short id. */
  id?: string;
  title: ReactNode;
  actions?: ReactNode;
  facts?: ReactNode;
};

export function PageHead({ crumbs, meta, id, title, actions, facts }: PageHeadProps) {
  return (
    <header className="a-head">
      {(crumbs || meta || id) && (
        <div className="a-crumbs">
          {crumbs?.map((crumb, i) => (
            <Fragment key={crumb.label}>
              {i > 0 && <span aria-hidden>/</span>}
              <button type="button" className="a-truncate" onClick={crumb.onOpen}>
                {crumb.label}
              </button>
            </Fragment>
          ))}
          <span className="a-crumbs-end">
            {meta}
            {id && <span className="a-crumbs-id">{id}</span>}
          </span>
        </div>
      )}
      <h1 className="a-title a-truncate">{title}</h1>
      {actions && <div className="a-head-actions">{actions}</div>}
      {facts && <div className="a-facts">{facts}</div>}
    </header>
  );
}

type FactProps = {
  icon?: LucideIcon;
  /** Shown before a value that does not name itself ("Report to"). */
  label?: string;
  tooltip?: string;
  keys?: string;
  onEdit?: () => void;
  children: ReactNode;
};

export function Fact({ icon, label, tooltip, keys, onEdit, children }: FactProps) {
  const inside = (
    <>
      {icon && <Icon of={icon} size={14} />}
      {label && <span className="a-fact-label">{label}</span>}
      <span className="a-truncate">{children}</span>
    </>
  );
  const hint = tooltip ? tip(tooltip, keys) : {};
  if (!onEdit) {
    return (
      <span className="a-fact" {...hint}>
        {inside}
      </span>
    );
  }
  return (
    <button type="button" className="a-fact" onClick={onEdit} {...hint}>
      {inside}
    </button>
  );
}

/** A fact with no value yet: shown while the pointer or the focus is on the line. */
export function AddFact({ label, keys, onAdd }: { label: string; keys?: string; onAdd: () => void }) {
  return (
    <button type="button" className="a-fact" data-add onClick={onAdd} {...(keys ? tip(label, keys) : {})}>
      <Icon of={Plus} size={14} />
      {label}
    </button>
  );
}

/** One column of a page. `scroll` when it moves as one, header by header. */
export function Column({ className, scroll, children }: { className?: string; scroll?: boolean; children: ReactNode }) {
  return (
    <div className={className ? `a-column ${className}` : "a-column"} data-scroll={scroll || undefined}>
      {children}
    </div>
  );
}

type RegionProps = { title: string; count?: number | string; end?: ReactNode; className?: string; children: ReactNode };

export function Region({ title, count, end, className, children }: RegionProps) {
  return (
    <section className={className ? `a-region ${className}` : "a-region"} aria-label={title}>
      <div className="a-region-header">
        <h2 className="a-region-title">{title}</h2>
        {count !== undefined && <span className="a-region-count a-num">{count}</span>}
        {end && <div className="a-region-end">{end}</div>}
      </div>
      {children}
    </section>
  );
}

type ItemProps = {
  icon?: LucideIcon;
  lead?: ReactNode;
  tone?: "warning";
  text: string;
  /** Up to three lines instead of one. */
  wrap?: boolean;
  detail?: ReactNode;
  end?: ReactNode;
  actions?: ReactNode;
  selected?: boolean;
  onOpen: () => void;
};

/** A row that opens something, with a line of detail and hover actions. */
export function Item({ icon, lead, tone, text, wrap, detail, end, actions, selected, onOpen }: ItemProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: the row holds its own action buttons, which a button cannot
    <div
      className="a-item"
      data-plain={!(lead || icon) || undefined}
      role="button"
      tabIndex={0}
      aria-current={selected || undefined}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === "Enter") onOpen();
      }}
    >
      {(lead || icon) && (
        <span className="a-item-lead" data-tone={tone}>
          {lead ?? (icon && <Icon of={icon} />)}
        </span>
      )}
      <div className="a-item-body">
        <div className={wrap ? "a-item-text" : "a-item-text a-truncate"} data-clamp={wrap || undefined}>
          {text}
        </div>
        {detail && <div className="a-item-detail a-truncate">{detail}</div>}
      </div>
      {actions && (
        // biome-ignore lint/a11y/noStaticElementInteractions: only keeps a click on an action from opening the row
        // biome-ignore lint/a11y/useKeyWithClickEvents: as above
        <span className="a-item-actions" onClick={(e) => e.stopPropagation()}>
          {actions}
        </span>
      )}
      {end && <span className="a-item-end a-num">{end}</span>}
    </div>
  );
}

type PageStateProps = { title: string; text?: string; action?: ReactNode };

/** A whole page or column that is empty, or could not be read. */
export function PageState({ title, text, action }: PageStateProps) {
  return (
    <div className="a-state">
      <h2 className="a-state-title">{title}</h2>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

/** The load-error form of PageState. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  const t = useStrings();
  return (
    <PageState
      title={t("page.load_failed")}
      text={t("page.load_failed_body")}
      action={<Button onClick={onRetry}>{t("common.try_again")}</Button>}
    />
  );
}

type SessionButtonProps = {
  /** The state of the page's own Claude Code session, absent when it has none. */
  state?: "working" | "waiting" | "idle";
  keys?: string;
  onClick: () => void;
};

/**
 * What a record page is for: putting Claude Code to work on it. The page's one
 * primary button starts a session here; once there is one, it says what the
 * session is doing and brings its terminal back.
 */
export function SessionButton({ state, keys, onClick }: SessionButtonProps) {
  const t = useStrings();
  if (!state) {
    return (
      <Button variant="primary" icon={SquareTerminal} onClick={onClick} {...tip(t("tool.claude_start"), keys)}>
        {t("page.start_claude")}
      </Button>
    );
  }
  return (
    <button type="button" className="a-button a-session" data-variant="secondary" data-state={state} onClick={onClick}>
      <Icon of={Bot} />
      {t(`sessions.here.${state}`)}
    </button>
  );
}
