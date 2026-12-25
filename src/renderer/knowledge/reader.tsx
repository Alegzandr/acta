/** A document or a memory: read, corrected, and what is known of where it comes from. */

import { Bot, Ellipsis, History, Pencil } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KbAround } from "../../core/kb-around.ts";
import { type KbEntry, shortId } from "../../core/model.ts";
import type { KbReading, KbSourceView } from "../../core/store/kb-page.ts";
import { clockTime, dateText, longTime } from "../../shared/i18n/time.ts";
import type { Route } from "../../shared/route.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import {
  Button,
  Fact,
  FieldRow,
  Fields,
  Icon,
  IconButton,
  Notice,
  type OutlineHeading,
  Reader,
  tip,
} from "../design/index.ts";
import { useLeftDrafts } from "../drafts.ts";
import { authorInline } from "../format.ts";
import { FromImport } from "../imports/from.tsx";
import { Markdown } from "../markdown.tsx";
import { usePane } from "../pane.ts";
import { pick } from "../pick.tsx";
import { ownerRoute, usePlaces } from "../places.ts";
import { useTicks } from "../record/ticks.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { opening, openNext } from "./actions.ts";
import { EntryEditor } from "./editor.tsx";
import { EntryHistory } from "./history.tsx";
import { type EntryCommands, entryMenu, KB_ICONS } from "./menu.ts";
import {
  type EntryNotice,
  kindRefusalText,
  mergeOf,
  middleOut,
  noticeOf,
  otherKind,
  type Provenance,
  provenanceOf,
  type Reason,
  reasonsOf,
  reasonText,
  sessionText,
  sessionTopic,
} from "./model.ts";
import { useOutline } from "./outline.ts";
import "./knowledge.css";

const NOTHING: KbAround = { flags: [], defaults: [], sessions: {}, alsoOpen: null };

/** Asked again each time the entry is read again. What was known stays until then. */
export function useAround(reading: KbReading): KbAround {
  const [around, setAround] = useState(NOTHING);
  const { id } = reading.entry;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new reading asks again
  useEffect(() => {
    let stale = false;
    void call("kb.around", { id }).then((found) => {
      if (!stale && "ok" in found) setAround(found.ok);
    });
    return () => {
      stale = true;
    };
  }, [id, reading]);
  return around;
}

interface Props {
  reading: KbReading;
  commands: EntryCommands;
  /** Beside a list too narrow for it, the entry is opened in its page to be edited. */
  hidden?: () => boolean;
  onDeleted?(): void;
}

type Mode = { kind: "read" | "history" } | { kind: "edit"; quiet: boolean };

/** Mounted once for each entry. */
export function EntryReader({ reading, commands, hidden, onDeleted }: Props) {
  const app = useApp();
  const { t, go, preferences, info } = app;
  const { language } = preferences;
  const { entry, history, kindRefusal } = reading;
  const { id, kind, owner, projectId } = entry;
  const places = usePlaces();
  const ticks = useTicks(projectId);
  const pane = usePane();
  const around = useAround(reading);
  const [mode, setMode] = useState<Mode>({ kind: "read" });
  const [menu, openMenu] = useMenu();
  const body = useRef<HTMLDivElement>(null);
  const live = entry.state === "live";
  const { actions } = commands;

  const enter = useCallback(
    (to: "edit" | "history") => {
      if (hidden?.()) {
        openNext(id, to);
        go({ page: "kb", id });
      } else setMode(to === "edit" ? { kind: "edit", quiet: false } : { kind: "history" });
    },
    [id, hidden, go],
  );
  const asked = opening.use();
  useEffect(() => {
    // In one place, when it is shown in two.
    if (asked?.id !== id || hidden?.() || opening.get() !== asked) return;
    opening.set(null);
    setMode(asked.mode === "edit" ? { kind: "edit", quiet: false } : { kind: "history" });
  }, [asked, id, hidden]);
  useLeftDrafts(shortId("kb", id), projectId, (fields) => {
    if (fields.includes("doc") && !hidden?.())
      setMode((now) => (now.kind === "edit" ? now : { kind: "edit", quiet: true }));
  });

  // Another entry is read from its top, and so is a revision. The text comes back where it was read.
  const readAt = useRef(0);
  const past = mode.kind === "history";
  useLayoutEffect(() => {
    const scroller = pane.find(".a-detail, .a-reader-page");
    if (!scroller) return;
    scroller.scrollTop = past ? 0 : readAt.current;
    return () => {
      readAt.current = past ? readAt.current : scroller.scrollTop;
    };
  }, [past, pane]);
  const outline = useOutline(body, mode.kind === "read");
  const reasons = live ? reasonsOf([...reading.flags, ...around.flags]) : [];
  const notice = noticeOf(entry, history, reasons, reading.above);
  const goHeading = () => {
    if (mode.kind !== "read" || outline.headings.length === 0) return;
    pick({
      label: t("doc.go_heading"),
      rows: outline.headings.map((one: OutlineHeading) => ({
        ...{ id: one.id, icon: KB_ICONS[kind], title: `${"\u2003".repeat(one.depth)}${one.title}` },
      })),
      onPick: outline.onGo,
    });
  };
  const remove = async () => {
    if (await actions.remove(entry)) onDeleted?.();
  };
  /** Not while it is written, where that can be seen. */
  const when = (can: boolean, run: () => void, keyless = false) => ({
    run,
    keyless,
    get disabled() {
      return !can || (mode.kind === "edit" && !hidden?.());
    },
  });
  useCommands(
    {
      "kb.edit": when(live, () => enter("edit")),
      "kb.history": when(true, () => (mode.kind === "history" ? setMode({ kind: "read" }) : enter("history"))),
      "kb.verify": when(live, () => void actions.verify(entry)),
      "kb.retire": when(live, () => void actions.retire(entry)),
      "kb.make_live": { run: () => void actions.makeLive(entry), disabled: live },
      "kb.move": when(live, () => commands.moveTo(entry)),
      ...(kind === "memory" && { "kb.merge": when(live, () => commands.mergeInto(entry)) }),
      ...(live && {
        [`kb.to_${otherKind(kind)}`]: when(kindRefusal === null, () => void actions.setKind(entry, otherKind(kind))),
      }),
      ...((notice?.kind === "conflict" || notice?.kind === "duplicate") && {
        "kb.keep_both": {
          run: () => void actions.keepBoth(entry, notice.id, notice.kind),
          args: { a: shortId("kb", id), b: shortId("kb", notice.id) },
        },
        "kb.replace": {
          run: () => void actions.replace(entry, notice.id),
          args: { id: shortId("kb", notice.id) },
        },
      }),
      "kb.save_file": { run: () => void actions.saveAsFile(id) },
      "kb.go_heading": { run: goHeading, disabled: mode.kind !== "read" || outline.headings.length === 0 },
      // On its own page, with the focus nowhere, the key was not meant for it.
      "kb.delete": when(true, () => void remove(), !hidden),
    },
    pane.scope,
  );
  // Esc leaves the history for the text.
  useEffect(() => {
    if (mode.kind !== "history") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open], .a-menu")) return;
      const from = e.target as Element;
      if (from === document.body ? !pane.isFront() : !pane.find(".a-page, .a-reader-page")?.contains(from)) return;
      e.preventDefault();
      setMode({ kind: "read" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode.kind, pane]);

  if (mode.kind === "edit") {
    return <EntryEditor entry={entry} actions={actions} quiet={mode.quiet} onClose={() => setMode({ kind: "read" })} />;
  }

  const more = (at: HTMLElement) => {
    const all = entryMenu(
      { t, places, commands, refusal: kindRefusal, onEdit: () => enter("edit"), onHistory: () => enter("history") },
      entry,
    );
    openMenu(at, t("common.more"), [
      ...(outline.headings.length > 1 && mode.kind === "read"
        ? [
            {
              label: t("doc.go_heading"),
              icon: iconOf("kb.go_heading"),
              keys: info.platform === "darwin" ? "⇧⌘O" : "Ctrl+Shift+O",
              run: goHeading,
            },
            "line" as const,
          ]
        : []),
      // Its page goes with it.
      ...all.map((one) => (one !== "line" && one.danger ? { ...one, run: () => void remove() } : one)),
    ]);
  };
  const kinds = (at: HTMLElement) =>
    openMenu(
      at,
      t("prop.kind"),
      (["document", "memory"] as const).map((one) => ({
        ...{ label: t(`kind.${one}`), icon: KB_ICONS[one], checked: one === kind },
        ...(one !== kind && kindRefusal && { disabled: true, why: kindRefusalText(t, kindRefusal) }),
        run: () => {
          if (one !== kind) void actions.setKind(entry, one);
        },
      })),
    );
  const updated = t("meta.updated", {
    when: longTime(language, entry.updatedAt),
    author: authorInline(t, entry.updatedBy),
  });
  const provenance = provenanceOf(entry, history, around.defaults);
  const shown = mode.kind === "history" ? null : outline;
  return (
    <>
      <Reader
        title={entry.title}
        summary={entry.summary}
        actions={
          <>
            {live && <IconButton icon={Pencil} label={t("common.edit")} keys="E" onClick={() => enter("edit")} />}
            <IconButton
              icon={History}
              label={t("common.history")}
              keys="H"
              pressed={mode.kind === "history"}
              onClick={() => (mode.kind === "history" ? setMode({ kind: "read" }) : enter("history"))}
            />
            <IconButton icon={Ellipsis} label={t("common.more")} onClick={(e) => more(e.currentTarget)} />
          </>
        }
        facts={
          <>
            <Fact icon={KB_ICONS[kind]} tooltip={t("prop.kind")} {...(live && { onEdit: kinds })}>
              {t(`kind.${kind}`)}
            </Fact>
            <Fact label={t("prop.level")} onEdit={() => go(ownerRoute(owner))}>
              {places.title(owner)}
            </Fact>
            <Fact label={shortId("kb", id)}>{updated}</Fact>
            <FromImport record={{ kind: "kb", id }} fact />
          </>
        }
        notice={
          notice && (
            <EntryNoticeBar
              notice={notice}
              reading={reading}
              commands={commands}
              onShow={(other) => go({ page: "kb", id: other })}
            />
          )
        }
        {...(shown && { outline: { ...shown, current: shown.current ?? "0" } })}
      >
        {mode.kind === "history" ? (
          <EntryHistory
            entry={entry}
            history={history}
            sessions={around.sessions}
            defaults={around.defaults}
            actions={actions}
            onClose={() => setMode({ kind: "read" })}
          />
        ) : (
          <div ref={body}>
            <Markdown
              text={entry.body}
              role="document"
              projectId={projectId}
              onTick={live ? ticks({ kind: "kb", id }) : undefined}
            />
          </div>
        )}
        {mode.kind === "read" && (
          <Origin entry={entry} reading={reading} around={around} reasons={reasons} provenance={provenance} />
        )}
      </Reader>
      {menu}
    </>
  );
}

// ---- the notice ----

interface NoticeProps {
  notice: EntryNotice;
  reading: KbReading;
  commands: EntryCommands;
  onShow(id: number): void;
}

export function EntryNoticeBar({ notice, reading, commands, onShow }: NoticeProps) {
  const { t, preferences } = useApp();
  const places = usePlaces();
  const { entry, others, above } = reading;
  const { actions } = commands;
  const act = (label: string, run: () => void) => (
    <Button variant="ghost" compact onClick={run}>
      {label}
    </Button>
  );
  const date = (at: number) => dateText(preferences.language, new Date(at));
  /** What the sentence names opens it. */
  const linked = (sentence: string, name: string, id: number) => {
    const [before = "", after = ""] = sentence.split("\u0001");
    const other = others[id];
    return (
      <>
        {before}
        {other ? (
          <button
            type="button"
            className="r-link"
            {...tip([other.title, other.summary].join("\n"))}
            onClick={() => onShow(id)}
          >
            {name}
          </button>
        ) : (
          name
        )}
        {after}
      </>
    );
  };
  switch (notice.kind) {
    case "superseded": {
      const { by, at } = notice;
      const sentence = t(`kb.notice.superseded.${entry.kind}`, { title: "\u0001", date: date(at) });
      return (
        <Notice actions={act(t("kb.make_live"), () => void actions.makeLive(entry))}>
          {by === null
            ? sentence.replace("\u0001", t("kb.source.missing"))
            : linked(sentence, others[by]?.title ?? shortId("kb", by), by)}
        </Notice>
      );
    }
    case "retired":
      return (
        <Notice actions={act(t("kb.make_live"), () => void actions.makeLive(entry))}>
          {t(`kb.notice.retired.${entry.kind}`, { author: authorInline(t, notice.by), date: date(notice.at) })}
          {notice.reason && ` ${notice.reason}`}
        </Notice>
      );
    case "conflict":
    case "duplicate": {
      const { kind, id } = notice;
      const merge = mergeOf(t, entry.id, id);
      return (
        <Notice
          tone="warning"
          actions={
            <>
              {kind === "duplicate"
                ? act(merge.label, () => void commands.merge(entry, merge.survivor, merge.other))
                : act(t("kb.this_replaces"), () => void actions.replace(entry, id))}
              {act(t("contact.keep_both"), () => void actions.keepBoth(entry, id, kind))}
            </>
          }
        >
          {linked(t(`kb.notice.${kind}`, { id: "\u0001" }), shortId("kb", id), id)}
        </Notice>
      );
    }
    case "reasons": {
      let action = act(t("kb.verify"), () => void actions.verify(entry));
      if (notice.action === "retire") action = act(t("kb.retire"), () => void actions.retire(entry));
      else if (notice.action === "move_up" && above) {
        const label = t(above.level === "epic" ? "kb.move_epic" : "kb.move_project", { name: places.title(above) });
        action = act(label, () => actions.move(entry, above));
      }
      return (
        <Notice tone="warning" actions={action}>
          {notice.reasons.map((reason) => (
            <div key={reason.kind + ("id" in reason ? reason.id : "")}>{reasonText(t, reason)}</div>
          ))}
        </Notice>
      );
    }
  }
}

// ---- where it comes from ----

interface OriginProps {
  entry: KbEntry;
  reading: KbReading;
  around: KbAround;
  reasons: Reason[];
  provenance: Provenance[];
}

const PATH_MAX = 64;

function Origin({ entry, reading, around, reasons, provenance }: OriginProps) {
  const { t, preferences } = useApp();
  const { language } = preferences;
  const { kind, contextBranch } = entry;
  const { sources, branchFolder } = reading;
  const { alsoOpen } = around;
  const branch = reasons.find((one) => one.kind === "branch_gone" || one.kind === "branch_merged");
  if (!contextBranch && sources.length === 0 && provenance.length === 0 && !alsoOpen) return null;
  /** It read it, or its own revision says that it wrote it. */
  const wrote = reading.history.some(
    ({ session, createdAt }) => session === alsoOpen?.session && createdAt >= (alsoOpen?.at ?? 0) - 600_000,
  );
  return (
    <footer className="r-origin">
      {(contextBranch || sources.length > 0) && (
        <Fields>
          {contextBranch && (
            <FieldRow
              label={t("kb.prop.branch")}
              tooltip={t("kb.branch.tip", { folder: branchFolder ?? "" })}
              actions={
                branch && (
                  <span className="r-aside">
                    {t(branch.kind === "branch_gone" ? "kb.branch.gone" : "kb.branch.merged")}
                  </span>
                )
              }
            >
              <code>{contextBranch}</code>
            </FieldRow>
          )}
          {sources.length > 0 && (
            <FieldRow label={t("kb.prop.sources")} open>
              {sources.map((source, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: they have no other name, and never move
                <Source key={i} source={source} flags={around.flags} />
              ))}
            </FieldRow>
          )}
        </Fields>
      )}
      {provenance.length > 0 && (
        <p className="r-aside r-provenance">
          {provenance.map((one) => (
            <Origins key={one.kind} one={one} entry={entry} language={language} />
          ))}
        </p>
      )}
      {alsoOpen && (
        <p
          className="r-aside r-also"
          {...tip(t(wrote ? "kb.also_open.wrote" : "kb.also_open.read", { when: longTime(language, alsoOpen.at) }))}
        >
          <Icon of={Bot} />
          {alsoOpen.worksOn === null
            ? t(`kb.also_open.${kind}_any`)
            : t(`kb.also_open.${kind}`, { topic: alsoOpen.worksOn })}
        </p>
      )}
    </footer>
  );
}

function Origins({ one, entry, language }: { one: Provenance; entry: KbEntry; language: "en" | "fr" }) {
  const { t, go } = useApp();
  switch (one.kind) {
    case "written": {
      const day = t("time.datetime", { date: dateText(language, new Date(one.at)), time: clockTime(one.at) });
      const session = one.by === "claude" && sessionText(t, sessionTopic(entry.createdSession, entry, {}));
      return (
        <span {...tip(session ? `${session}\n${day}` : day)}>
          {t(`kb.written.${entry.kind}`, { author: authorInline(t, one.by), when: longTime(language, one.at) })}
        </span>
      );
    }
    case "from": {
      const { topicId } = one;
      return (
        <button type="button" className="r-link" onClick={() => go({ page: "topic", id: topicId })}>
          {t("kb.prov.from", { id: shortId("topic", topicId) })}
        </button>
      );
    }
    case "branch":
      return <span>{t("kb.prov.branch", { branch: one.branch })}</span>;
    case "checked":
      return (
        <span>
          {t(`kb.prov.checked.${entry.kind}`, {
            when: longTime(language, one.at),
            author: authorInline(t, one.by),
          })}
        </span>
      );
  }
}

function routeOf(source: Extract<KbSourceView, { kind: "record" }>): Route | null {
  const { record, owner } = source;
  const { kind, id } = record;
  if (kind === "topic" || kind === "kb" || kind === "transcript") return { page: kind, id };
  if (kind === "question" && owner) return { page: "questions", owner };
  return kind === "note" && owner ? { page: "inbox", id: owner.id } : null;
}

function Source({ source, flags }: { source: KbSourceView; flags: KbAround["flags"] }): ReactNode {
  const { t, go, toast, preferences } = useApp();
  const copy = (text: string) => {
    void window.acta.copyText(text);
    toast(t("common.copied"));
  };
  const line = (ref: string, title: string, route: Route | null) => (
    <span className="r-source">
      <code>{ref}</code>
      {route ? (
        <button type="button" className="r-link a-truncate" onClick={() => go(route)}>
          {title}
        </button>
      ) : (
        <span className="a-truncate">{title}</span>
      )}
    </span>
  );
  switch (source.kind) {
    case "record":
      return line(source.ref, source.title, routeOf(source));
    case "entry": {
      const date = dateText(preferences.language, new Date(source.at));
      const title = t("kb.source.entry", { topic: source.topic, date });
      return line(source.ref, title, { page: "topic", id: source.topicId });
    }
    case "commit":
      return (
        <span className="r-source">
          <button
            type="button"
            className="r-link"
            {...tip(t("kb.source.copy_commit"))}
            onClick={() => copy(source.sha)}
          >
            {t("kb.source.commit", { sha: source.sha.slice(0, 7) })}
          </button>
        </span>
      );
    case "file": {
      const { path, folder } = source;
      const flag = flags.find((one) => one.detail === path && one.kind.startsWith("file_"));
      return (
        <span className="r-source">
          <button
            type="button"
            className="r-link"
            {...tip(`${path}\n${t("kb.source.copy_path", { folder })}`)}
            onClick={() => copy(path)}
          >
            <code>{middleOut(path, PATH_MAX)}</code>
          </button>
          {flag && (
            <span className="r-aside">{t(flag.kind === "file_gone" ? "kb.source.gone" : "kb.source.changed")}</span>
          )}
        </span>
      );
    }
    case "missing":
      return <span className="r-aside">{t("kb.source.missing")}</span>;
  }
}
