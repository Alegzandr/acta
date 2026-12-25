import type { LucideIcon } from "lucide-react";
import { Bot, ChevronDown, ChevronRight, ExternalLink, Plus, SquareTerminal, TriangleAlert } from "lucide-react";
import type { KeyboardEvent, MouseEvent, ReactNode, Ref } from "react";
import { createContext, Fragment, use } from "react";
import { useStrings } from "../strings";
import { Button, Icon, IconButton, tip } from "./controls";
import { Badge, type Tone } from "./marks";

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
  /** Under the title, at the end of the facts: a count, an update time. */
  meta?: ReactNode;
  /** The record's short id. */
  id?: string;
  title: ReactNode;
  actions?: ReactNode;
  facts?: ReactNode;
  /** Under the facts: where the project also lives, outside the app. */
  links?: ReactNode;
  /** The record is in the trash: it is read, and nothing of the head can be used. */
  still?: boolean;
};

/** The way up from a page, each part a link. */
export function Crumbs({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav className="a-crumbs">
      {crumbs.map((crumb, i) => (
        <Fragment key={crumb.label}>
          {i > 0 && <span aria-hidden>/</span>}
          <button type="button" className="a-truncate" onClick={crumb.onOpen}>
            {crumb.label}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

export function PageHead({ crumbs, meta, id, title, actions, facts, links, still }: PageHeadProps) {
  return (
    <header className="a-head">
      {crumbs && crumbs.length > 0 && <Crumbs crumbs={crumbs} />}
      <h1 className="a-title a-truncate">{title}</h1>
      {actions && !still && <div className="a-head-actions">{actions}</div>}
      {(facts || meta || id) && (
        <div className="a-facts" inert={still}>
          {facts}
          {(meta || id) && (
            <span className="a-head-meta">
              {meta}
              {id && <span className="a-crumbs-id">{id}</span>}
            </span>
          )}
        </div>
      )}
      {links && !still && links}
    </header>
  );
}

type LinkRowProps = {
  label: string;
  links: { name: string; tooltip: string }[];
  onOpen: (at: number) => void;
  onMenu: (at: number, place: HTMLElement | { x: number; y: number }) => void;
  add?: { label: string; onAdd: () => void };
  ref?: Ref<HTMLDivElement>;
};

/** Addresses outside the app, one click away, under the facts. */
export function LinkRow({ label, links, onOpen, onMenu, add, ref }: LinkRowProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of links is not a fieldset
    <div ref={ref} className="a-links" role="group" aria-label={label}>
      {links.map(({ name, tooltip }, i) => (
        <button
          // biome-ignore lint/suspicious/noArrayIndexKey: two links may be the same, and nothing is kept in one
          key={i}
          type="button"
          className="a-fact"
          data-link={i}
          onClick={() => onOpen(i)}
          onContextMenu={(e) => openMenuAt(e, (place) => onMenu(i, place))}
          {...tip(tooltip)}
        >
          <Icon of={ExternalLink} />
          <span className="a-truncate">{name}</span>
        </button>
      ))}
      {add && <IconButton compact icon={Plus} label={add.label} onClick={add.onAdd} />}
    </div>
  );
}

export type MenuOpener = (at: HTMLElement | { x: number; y: number }) => void;

/** At the pointer, or under the row when the menu key asked. */
export function openMenuAt(e: MouseEvent<HTMLElement>, open: MenuOpener) {
  e.preventDefault();
  open(e.button === 2 ? { x: e.clientX, y: e.clientY } : e.currentTarget);
}

type FactProps = {
  icon?: LucideIcon;
  /** Shown before a value that does not name itself ("Report to"). */
  label?: string;
  tooltip?: string;
  keys?: string;
  /** With the fact itself, for a menu to hang from. */
  onEdit?: (at: HTMLElement) => void;
  children: ReactNode;
};

export function Fact({ icon, label, tooltip, keys, onEdit, children }: FactProps) {
  const inside = (
    <>
      {icon && <Icon of={icon} />}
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
    <button type="button" className="a-fact" onClick={(e) => onEdit(e.currentTarget)} {...hint}>
      {inside}
    </button>
  );
}

/** A fact with no value yet: shown while the pointer or the focus is on the line. */
export function AddFact({ label, keys, onAdd }: { label: string; keys?: string; onAdd: () => void }) {
  return (
    <button type="button" className="a-fact" data-add onClick={onAdd} {...(keys ? tip(label, keys) : {})}>
      <Icon of={Plus} />
      {label}
    </button>
  );
}

/**
 * One column of a page. `scroll` when it moves as one, header by header: a
 * name keeps where it was for when the page comes back.
 */
type ColumnProps = {
  className?: string;
  scroll?: boolean | string;
  /** The arrows go from the rows of a section to those of the next. */
  oneList?: boolean;
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
};

export function Column({ className, scroll, oneList, ref, children }: ColumnProps) {
  return (
    <div
      ref={ref}
      className={className ? `a-column ${className}` : "a-column"}
      data-scroll={scroll || undefined}
      data-one-list={oneList || undefined}
    >
      {children}
    </div>
  );
}

type Folds = { folded: ReadonlySet<string>; onToggle: (fold: string) => void };

const FoldsContext = createContext<Folds | null>(null);

/**
 * Which sections of the page are folded to their header, by the keys of
 * layout.md 4.7 without the page's name ("timeline"). Without a provider,
 * nothing folds.
 */
export const FoldsProvider = FoldsContext.Provider;

type RegionProps = {
  title: string;
  count?: number | string;
  end?: ReactNode;
  /** The key of a section that can fold. */
  fold?: string;
  className?: string;
  children: ReactNode;
};

export function Region({ title, count, end, fold, className, children }: RegionProps) {
  const t = useStrings();
  const folds = use(FoldsContext);
  const folded = fold !== undefined && (folds?.folded.has(fold) ?? false);
  return (
    <section className={className ? `a-region ${className}` : "a-region"} aria-label={title}>
      <div className="a-region-header">
        <h2 className="a-region-title">
          {fold !== undefined && folds ? (
            <button
              type="button"
              className="a-region-fold"
              aria-expanded={!folded}
              onClick={() => folds.onToggle(fold)}
              {...tip(t(folded ? "section.unfold" : "section.fold", { section: title }))}
            >
              <span className="a-region-chevron">
                <Icon of={folded ? ChevronRight : ChevronDown} />
              </span>
              {title}
            </button>
          ) : (
            title
          )}
        </h2>
        {count !== undefined && <Badge>{count}</Badge>}
        {end && !folded && <div className="a-region-end">{end}</div>}
      </div>
      {!folded && children}
    </section>
  );
}

/**
 * On the box of a group that folds, whose header has `data-group-head`: Left
 * folds it and Right unfolds it from there, and Left on a row goes to it.
 */
export function groupKeys(e: KeyboardEvent<HTMLElement>): void {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const head = e.currentTarget.querySelector<HTMLElement>("[data-group-head]");
  if (!head || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
  const target = e.target as Element;
  const open = head.getAttribute("aria-expanded") === "true";
  if (target === head) {
    if (open === (e.key === "ArrowLeft")) head.click();
  } else if (e.key === "ArrowLeft" && target.matches(".a-item, .a-table-row")) head.focus();
  else return;
  e.preventDefault();
}

type ItemProps = {
  icon?: LucideIcon;
  lead?: ReactNode;
  text: ReactNode;
  /** Being renamed: the field, in place of the text and of what the row does. */
  naming?: ReactNode;
  /** Up to three lines instead of one. */
  wrap?: boolean;
  detail?: ReactNode;
  detailWraps?: boolean;
  end?: ReactNode;
  actions?: ReactNode;
  selected?: boolean;
  /** Of a row that opens under itself. */
  expanded?: boolean;
  /** What the row stands for ("question:12"): the arrows go from one to the next. */
  focusKey?: string;
  onOpen: () => void;
  /** Its menu, from a right click or the menu key. */
  onMenu?: MenuOpener;
};

/** A row that opens something, with a line of detail and hover actions. */
export function Item(props: ItemProps) {
  const { icon, lead, text, wrap, detail, detailWraps, end, actions, selected, expanded, focusKey, onOpen, onMenu } =
    props;
  const glyph = (lead || icon) && <span className="a-item-lead">{lead ?? (icon && <Icon of={icon} />)}</span>;
  if (props.naming) {
    return (
      <div className="a-item" data-plain={!glyph || undefined}>
        {glyph}
        <div className="a-item-body">
          {props.naming}
          {detail && <div className="a-item-detail a-truncate">{detail}</div>}
        </div>
      </div>
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: the row holds its own action buttons, which a button cannot
    <div
      className="a-item"
      data-plain={!(lead || icon) || undefined}
      role="button"
      tabIndex={0}
      aria-current={selected || undefined}
      aria-expanded={expanded}
      data-focus={focusKey}
      onClick={(e) => {
        // A link of the row goes where it says.
        if (!(e.target as Element).closest("a, button")) onOpen();
      }}
      onContextMenu={onMenu && ((e) => openMenuAt(e, onMenu))}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === "Enter") onOpen();
      }}
    >
      {glyph}
      <div className="a-item-body">
        <div className={wrap ? "a-item-text" : "a-item-text a-truncate"} data-clamp={wrap || undefined}>
          {text}
        </div>
        {detail && <div className={detailWraps ? "a-item-detail" : "a-item-detail a-truncate"}>{detail}</div>}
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

type NoticeProps = { icon?: LucideIcon; tone?: "warning" | "danger"; actions?: ReactNode; children: ReactNode };

/** One line that changes how the view under it is read, with what to do about it. */
export function Notice({ icon = TriangleAlert, tone, actions, children }: NoticeProps) {
  return (
    <div className="a-notice" role="status" data-tone={tone}>
      <Icon of={icon} />
      <div className="a-notice-text">{children}</div>
      {actions && <div className="a-notice-actions">{actions}</div>}
    </div>
  );
}

export type Figure = {
  id: string;
  label: string;
  value: string | number;
  /** "of 13". */
  of?: string;
  /** What the figure asks for: "2 days late". */
  badge?: { tone: Tone; text: string };
  /** The figure is the filter now applied under it. */
  pressed?: boolean;
  onOpen?: () => void;
};

/** At most four, between the head of a page and its cards. */
export function Figures({ items }: { items: Figure[] }) {
  return (
    <div className="a-figures">
      {items.map(({ id, label, value, of, badge, pressed, onOpen }) => {
        const inside = (
          <>
            {label}
            <span className="a-figure-value a-num" data-none={value === 0 || undefined}>
              {value}
              {of && <span className="a-figure-of">{of}</span>}
              {badge && <Badge tone={badge.tone}>{badge.text}</Badge>}
            </span>
          </>
        );
        return onOpen ? (
          <button key={id} type="button" className="a-figure" aria-pressed={pressed} onClick={onOpen}>
            {inside}
          </button>
        ) : (
          <div key={id} className="a-figure">
            {inside}
          </div>
        );
      })}
    </div>
  );
}

/** The shape of a page while its first answer is on the way. It shows late: most answers come before it. */
export function PageSkeleton() {
  return (
    <main className="a-page" aria-busy>
      <div className="a-page-frame a-skeleton">
        <div className="a-head">
          <span className="a-bone" data-line="title" />
        </div>
        <div className="a-columns">
          <span className="a-bone" data-card="small" />
          <span className="a-bone" data-card />
        </div>
      </div>
    </main>
  );
}

type PageStateProps = { title: string; text?: string; action?: ReactNode };

/** The first sentence is the title, without its full stop. The others go under it. */
export function headline(sentences: string): [title: string, rest: string] {
  const [, title = sentences, rest = ""] = /^(.*?[^.\s])\.(?:\s+(.*))?$/s.exec(sentences) ?? [];
  return [title, rest];
}

/** A whole page or column that is empty, or could not be read. */
export function PageState({ title, text, action }: PageStateProps) {
  const [first, rest] = headline(title);
  return (
    <div className="a-state">
      <h2 className="a-state-title">{first}</h2>
      {rest && <p>{rest}</p>}
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

/** In the place of the rows a search or a filter left out, with the way back to them. */
type NoMatchProps = {
  children: ReactNode;
  onClear?: () => void;
  /** What the button says, when it is not a search that it clears. */
  clear?: string | undefined;
};

export function NoMatch({ children, onClear, clear }: NoMatchProps) {
  const t = useStrings();
  return (
    <div className="a-no-match">
      <p>{children}</p>
      {onClear && (
        <Button compact onClick={onClear}>
          {clear ?? t("search.clear")}
        </Button>
      )}
    </div>
  );
}

/** In place of a page whose data could not be read. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  const t = useStrings();
  return (
    <Page head={null}>
      <PageState
        title={t("page.load_failed")}
        text={t("page.load_failed_body")}
        action={<Button onClick={onRetry}>{t("common.try_again")}</Button>}
      />
    </Page>
  );
}

type SessionButtonProps = {
  /** The state of the page's own session, absent when it has none. */
  state?: "working" | "waiting" | "idle";
  /** The one it starts, or the one there. Absent when several are. */
  agent?: string;
  keys?: string;
  onClick: () => void;
};

/**
 * What a record page is for: putting an agent to work on it. The page's one
 * primary button starts a session here; once there is one, it says what the
 * session is doing and brings its terminal back.
 */
export function SessionButton({ state, agent, keys, onClick }: SessionButtonProps) {
  const t = useStrings();
  const args = agent ? { agent, Agent: agent } : undefined;
  if (!state) {
    return (
      <Button variant="primary" icon={SquareTerminal} onClick={onClick} {...tip(t("tool.claude_start", args), keys)}>
        {t("page.start_claude", args)}
      </Button>
    );
  }
  return (
    <Button icon={Bot} onClick={onClick}>
      {t(`sessions.here.${state}`, args)}
    </Button>
  );
}
