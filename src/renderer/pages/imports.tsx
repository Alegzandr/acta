/** The imports by Claude Code, newest first: what each one wrote, and its undo. The human's only. */
import { Import, Undo2 } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useState } from "react";
import { type Import as Batch, importCounts, importId, importSources, refId } from "../../core/model.ts";
import type { ImportedRecord, ListedImport } from "../../core/store/imports-page.ts";
import { compactTime, dateTime, longTime } from "../../shared/i18n/time.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, usePaged, useQuery } from "../data.ts";
import {
  Badge,
  Button,
  Fact,
  FieldRow,
  Fields,
  Item,
  ListPage,
  Notice,
  Page,
  PageHead,
  PageState,
  Reader,
  Region,
  Segmented,
  ToolLine,
  tip,
  UnreadDot,
} from "../design/index.ts";
import { authorInline } from "../format.ts";
import { routeOf } from "../imports/actions.ts";
import { countsText, stateText, total } from "../imports/model.ts";
import { IMPORTS_VIEW, type ImportsView, showInTrash, undoDialog } from "../imports/state.ts";
import { useChoice } from "../list-keys.ts";
import { usePane } from "../pane.ts";
import { useActiveProject } from "../places.ts";
import { RECORD_ICONS } from "../record/icons.ts";
import { useView } from "../record/views.ts";
import { Loaded } from "./loaded.tsx";

/** Records listed before "Show all". */
const PAGE = 200;

export function ImportsPage() {
  return <Loaded query={useQuery("imports.list", null)}>{(all) => <Imports all={all} />}</Loaded>;
}

const written = (one: Batch) => total(importCounts(one, "created")) + total(importCounts(one, "updated"));
/** A later part brings the dot back. */
const isUnseen = ({ seenAt, writtenAt, undoneAt }: Batch) =>
  undoneAt === null && (seenAt === null || seenAt < writtenAt);

function Imports({ all }: { all: ListedImport[] }) {
  const app = useApp();
  const { t, preferences } = app;
  const { language } = preferences;
  const pane = usePane();
  const project = useActiveProject();
  const [view, setView] = useView<ImportsView>(IMPORTS_VIEW, { scope: "auto", chosen: null });
  const [reading, setReading] = useState(false);
  const own = all.filter(({ projectId }) => projectId === project);
  const choosable = own.length > 0 && own.length < all.length;
  const scope = choosable && view.scope !== "all" ? "project" : "all";
  const shown = scope === "all" ? all : own;
  // Those not shown before this page was opened, while it stays: the dots say which are new.
  const [unseen, setUnseen] = useState<readonly number[]>([]);
  const fresh = shown.filter(isUnseen).map(({ id }) => id);
  const key = fresh.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `fresh`, new at each render
  useEffect(() => {
    if (fresh.length === 0) return;
    setUnseen((known) => [...new Set([...known, ...fresh])]);
    const mark = () => {
      if (document.hasFocus()) for (const id of fresh) void call("imports.seen", { id });
    };
    mark();
    window.addEventListener("focus", mark);
    return () => window.removeEventListener("focus", mark);
  }, [key]);

  const at = useChoice({
    ids: shown.map(({ id }) => id),
    chosenId: view.chosen,
    onChoose: (chosen) => setView({ chosen }),
    onOpen: () => {
      if (!pane.hasReader()) setReading(true);
    },
  });
  const chosen = shown.find(({ id }) => id === at);
  const choose = (id: number) => {
    setView({ chosen: id });
    if (!pane.hasReader()) setReading(true);
  };
  useCommands({
    "imports.undo": {
      run: () => chosen && undoDialog.set(chosen.id),
      disabled: !chosen || chosen.blocked !== null,
    },
  });

  const head = (
    <PageHead
      title={t("imports.title")}
      meta={all.length > 0 && `${t("imports.count", { n: shown.length })}. ${t("imports.hint")}`}
    />
  );
  if (all.length === 0) {
    return (
      <Page head={head}>
        <PageState title={t("imports.empty.title")} text={t("imports.empty.body")} />
      </Page>
    );
  }
  return (
    <ListPage
      head={head}
      reading={{ on: reading && chosen !== undefined, back: t("imports.title"), onBack: () => setReading(false) }}
      tools={
        choosable && (
          <ToolLine>
            <Segmented
              label={t("imports.title")}
              value={scope}
              onChange={(next) => {
                setView({ scope: next });
                setReading(false);
              }}
              options={[
                { value: "project", label: t("contacts.filter.project") },
                { value: "all", label: t("contacts.filter.all") },
              ]}
            />
          </ToolLine>
        )
      }
      detail={chosen && <ImportReader key={chosen.id} one={chosen} onShow={(id) => setView({ chosen: id })} />}
    >
      <div className="a-items r-rows" data-many={shown.length > PAGE || undefined}>
        {shown.map((one) => (
          <Item
            key={one.id}
            icon={Import}
            focusKey={`import:${one.id}`}
            text={importSources(one).join(", ")}
            detail={[
              importId(one.id),
              scope === "all" && one.projectTitle,
              t("count.records", { n: written(one) }),
              one.undoneAt !== null && t("imports.state.undone"),
            ]
              .filter(Boolean)
              .join(", ")}
            end={
              <>
                {unseen.includes(one.id) && <UnreadDot label={t("tree.import_unread")} />}
                <span {...tip(dateTime(language, one.writtenAt))}>{compactTime(language, one.writtenAt)}</span>
              </>
            }
            selected={one.id === at}
            onOpen={() => choose(one.id)}
          />
        ))}
      </div>
    </ListPage>
  );
}

function ImportReader({ one, onShow }: { one: ListedImport; onShow(id: number): void }) {
  const app = useApp();
  const { t, preferences, go } = app;
  const { language } = preferences;
  const { id, projectId, projectTitle, author, createdAt, writtenAt, parts, blocked, undoneAt, undoneBy, trash } = one;
  const updated = importCounts(one, "updated");
  const kept = parts.reduce((sum, part) => sum + part.kept, 0);
  const state = stateText(t, one, {
    when: undoneAt === null ? "" : longTime(language, undoneAt),
    author: authorInline(t, undoneBy ?? "human"),
  });
  const line = (label: string, value: ReactNode) => (
    <FieldRow label={label} open>
      <span className="a-field-text">{value}</span>
    </FieldRow>
  );
  let way: ReactNode;
  if (blocked?.why === "newer") {
    way = (
      <Button variant="ghost" compact onClick={() => onShow(blocked.importId)}>
        {t("imports.show")}
      </Button>
    );
  } else if (undoneAt !== null ? trash === "waiting" : blocked?.why === "projectInTrash") {
    way = (
      <Button
        variant="ghost"
        compact
        onClick={() =>
          showInTrash(
            app,
            blocked?.why === "projectInTrash" ? { kind: "project", id: projectId } : { kind: "import", id },
          )
        }
      >
        {t("imports.show_trash")}
      </Button>
    );
  }
  return (
    <Reader
      title={importSources(one).join(", ")}
      facts={
        <>
          <Fact icon={Import}>{importId(id)}</Fact>
          {blocked?.why === "projectInTrash" ? (
            <Fact>{projectTitle}</Fact>
          ) : (
            <Fact onEdit={() => go({ page: "project", id: projectId })}>{projectTitle}</Fact>
          )}
          <Fact tooltip={dateTime(language, createdAt)}>
            {t("imports.by", { when: longTime(language, createdAt), author: authorInline(t, author) })}
          </Fact>
          {parts.length > 1 && (
            <Fact tooltip={dateTime(language, writtenAt)}>
              {t("imports.parts", { n: parts.length, when: longTime(language, writtenAt) })}
            </Fact>
          )}
        </>
      }
      actions={
        undoneAt === null && (
          <Button icon={Undo2} disabled={blocked !== null} onClick={() => undoDialog.set(id)}>
            {t("imports.undo")}
          </Button>
        )
      }
      notice={
        state && (
          <Notice icon={undoneAt === null ? undefined : Undo2} actions={way}>
            {state}
          </Notice>
        )
      }
    >
      <Fields>
        {line(t("imports.created"), countsText(t, importCounts(one, "created")) || t("common.none"))}
        {total(updated) > 0 && line(t("imports.updated"), countsText(t, updated))}
        {kept > 0 && line(t("imports.kept_label"), t("imports.kept", { n: kept }))}
        {one.folderPath && line(t("imports.linked"), <span className="a-path">{one.folderPath}</span>)}
        {parts.length > 1 &&
          parts.map((part) => (
            <FieldRow key={part.part} label={t("imports.part", { n: part.part })}>
              {`${part.source}, ${t("count.records", { n: total(part.created) + total(part.updated) })}`}
            </FieldRow>
          ))}
      </Fields>
      <Records id={id} />
    </Reader>
  );
}

/** What it created, then what it changed: how an import is read, since its records carry no dot. */
function Records({ id }: { id: number }) {
  const { t, go } = useApp();
  const [pages, setPages] = useState(1);
  const { data } = usePaged("imports.records", { id, limit: PAGE }, pages);
  if (!data) return null;
  if (data.total === 0) return null;
  const open = async ({ record }: ImportedRecord, newTab: boolean) => {
    const route = await routeOf(record);
    if (route) go(route, { newTab });
  };
  return (
    <Region title={t("imports.records")} count={data.total}>
      <div className="a-items r-rows" data-many={data.items.length > PAGE || undefined}>
        {data.items.map((one) => {
          const key = refId(one.record);
          return (
            // Only reads the Ctrl of a press on the row in it.
            <div
              key={key}
              onClickCapture={(e: MouseEvent) => {
                if (!(e.ctrlKey || e.metaKey) || one.isTrashed) return;
                e.stopPropagation();
                void open(one, true);
              }}
            >
              <Item
                icon={RECORD_ICONS[one.record.kind]}
                focusKey={`record:${key}`}
                text={one.label}
                end={
                  <>
                    {one.isTrashed ? (
                      <Badge>{t("contact.in_trash")}</Badge>
                    ) : (
                      !one.isNew && <Badge>{t("imports.record_updated")}</Badge>
                    )}
                    <span className="a-num">{key}</span>
                  </>
                }
                onOpen={() => {
                  if (!one.isTrashed) void open(one, false);
                }}
              />
            </div>
          );
        })}
      </div>
      {data.total > data.items.length && (
        <Button variant="ghost" onClick={() => setPages(Math.ceil(data.total / PAGE))}>
          {t("common.show_all_n", { n: data.total })}
        </Button>
      )}
    </Region>
  );
}
