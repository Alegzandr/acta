/** The vault of a project, or the whole one: its entries, and the chosen one beside them. */
import { Plus, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type ContactLevel, shortId } from "../../core/model.ts";
import { VAULT_KINDS, type VaultEntry, type VaultInfo, type VaultKind } from "../../core/vault/model.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  Badge,
  Button,
  IconButton,
  Item,
  ListGroup,
  ListPage,
  NoMatch,
  Page,
  PageHead,
  PageState,
  ReaderPage,
  TextField,
} from "../design/index.ts";
import { useChoice } from "../list-keys.ts";
import { usePane } from "../pane.ts";
import { useProjectWorkedOn } from "../places.ts";
import { ask, useChosen } from "../vault/asks.ts";
import { EntryReader } from "../vault/entry.tsx";
import { useEntryActions } from "../vault/entry-actions.ts";
import { KIND_ICONS } from "../vault/kind-icons.ts";
import { useVaultDoor } from "../vault/provider.tsx";
import { problem } from "../vault/results.ts";
import { entryExpiry, groupsOf, hostsOf, KIND_KEYS, levelName, matches } from "../vault/rows.ts";
import { useVault, vaultCall } from "../vault/state.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { Loaded } from "./loaded.tsx";

/** An entry is in use while it is read: the vault does not lock under it. */
const touch = () => void vaultCall("touch", null);

export function VaultEntryPage({ id }: { id: number }) {
  const { t, go } = useApp();
  useEffect(touch, []);
  return (
    <Loaded query={useQuery("vault.entry", { id })} record={{ kind: "vaultEntry", id }}>
      {(entry) => {
        const leave = () => go({ page: "vault", id: entry.level.projectId });
        return (
          <ReaderPage crumbs={[{ label: t("vault.title"), onOpen: leave }]}>
            <EntryReader entry={entry} onDeleted={leave} onDiscarded={leave} />
          </ReaderPage>
        );
      }}
    </Loaded>
  );
}

export function VaultPage({ projectId }: { projectId: number | null }) {
  const entries = useQuery("vault.entries", { projectId });
  return (
    <Loaded query={useQuery("vault.info", null)}>
      {(info) => <Loaded query={entries}>{(all) => <Vault projectId={projectId} info={info} all={all} />}</Loaded>}
    </Loaded>
  );
}

interface VaultProps {
  projectId: number | null;
  info: VaultInfo | null;
  all: VaultEntry[];
}

function Vault({ projectId, info, all }: VaultProps) {
  const { t, go, toast, preferences } = useApp();
  const pane = usePane();
  const { unlocked } = useVault();
  const door = useVaultDoor();
  const trees = useQuery("records.trees", null).data ?? [];
  const active = useProjectWorkedOn();
  const [menu, openMenu] = useMenu();
  const [query, setQuery] = useState("");
  const [chosenId, setChosenId] = useState<number | null>(null);

  const groups = groupsOf(query.trim() ? all.filter((entry) => matches(entry, query)) : all, projectId, trees);
  const shown = groups.flatMap(({ entries }) => entries);
  const openPage = (id: number) => go({ page: "vaultEntry", id });
  const choose = (id: number) => {
    touch();
    setChosenId(id);
    if (!pane.hasReader()) openPage(id);
  };
  /** Chosen before the entry that was just made. */
  const before = useRef<number | null>(null);
  const create = async (kind: VaultKind, level: ContactLevel) => {
    const result = await call("vault.create", {
      ...{ title: t(KIND_KEYS[kind]), kind },
      level,
    });
    if (!("ok" in result)) return toast(problem(t, result) ?? "", "error");
    before.current = chosenId;
    ask(result.ok, "new");
    setQuery("");
    choose(result.ok);
  };

  const at = useChoice({
    ids: shown.map(({ id }) => id),
    chosenId,
    onChoose: (id) => {
      touch();
      setChosenId(id);
    },
    onOpen: openPage,
  });
  const chosen = shown.find(({ id }) => id === at);

  useChosen(
    shown.map(({ id }) => id),
    (id) => {
      setChosenId(id);
      setTimeout(() => pane.find(".a-list-scroll [aria-current]")?.scrollIntoView({ block: "center" }));
    },
  );

  const actionsFor = useEntryActions({
    ask(entry, what) {
      ask(entry.id, what);
      choose(entry.id);
    },
  });
  const actions = chosen && actionsFor(chosen);
  useCommands(actions?.commands ?? {});
  const copyMain = useRef(actions?.copyMain);
  copyMain.current = actions?.copyMain;
  useEffect(() => {
    // The key is the system's: with a row focused and no text selected, there is nothing else to copy.
    const onCopy = () => {
      const row = document.activeElement?.closest(".a-item[aria-current]");
      if (!row || !pane.find(".a-list-scroll")?.contains(row) || !document.getSelection()?.isCollapsed) return;
      copyMain.current?.();
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [pane]);

  const newButton = useRef<HTMLButtonElement>(null);
  /** From the page of every vault, in the project worked on: a secret goes no further than it must. */
  const here: ContactLevel = { projectId: projectId ?? active, epicId: null };
  const newMenu = (at: HTMLElement | null = newButton.current, level = here) =>
    at &&
    openMenu(
      at,
      t("vault.new"),
      VAULT_KINDS.map((kind) => ({
        label: t(KIND_KEYS[kind]),
        icon: KIND_ICONS[kind],
        run: () => void create(kind, level),
      })),
    );
  useCommands({ "vault.new": info ? { run: () => newMenu() } : undefined });

  const project = trees.find((tree) => tree.project.id === projectId)?.project;
  const head = (
    <PageHead
      crumbs={project && [{ label: project.title, onOpen: () => go({ page: "project", id: project.id }) }]}
      meta={info && all.length > 0 && t("vault.count", { n: all.length })}
      title={t("vault.title")}
      actions={
        info && (
          <>
            {unlocked ? (
              <Button variant="ghost" onClick={() => void vaultCall("lock", null)}>
                {t("vault.lock")}
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => door.unlock()}>
                {t("vault.unlock_ellipsis")}
              </Button>
            )}
            <Button variant="primary" aria-haspopup="menu" ref={newButton} onClick={() => newMenu()}>
              {t("vault.new")}
            </Button>
          </>
        )
      }
    />
  );

  if (!info || all.length === 0) {
    return (
      <Page head={head}>
        {info ? (
          <PageState
            title={t("vault.empty.title")}
            text={t(projectId === null ? "vault.empty.body" : "vault.empty.body_project")}
          />
        ) : (
          <PageState
            title={t("vault.none.title")}
            text={t("vault.none.body_stage1")}
            action={
              <Button variant="primary" onClick={() => door.ask("create")}>
                {t("vault.create_ellipsis")}
              </Button>
            }
          />
        )}
        {menu}
      </Page>
    );
  }
  return (
    <>
      <ListPage
        head={head}
        tools={
          <TextField
            icon={Search}
            aria-label={t("vault.search")}
            placeholder={t("vault.search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
          />
        }
        detail={
          chosen && (
            <EntryReader
              key={chosen.id}
              beside
              entry={chosen}
              onDiscarded={() => {
                setChosenId(before.current);
                newButton.current?.focus();
              }}
            />
          )
        }
      >
        {shown.length === 0 && (
          <NoMatch onClear={() => setQuery("")}>{t("vault.no_match", { query: query.trim() })}</NoMatch>
        )}
        {groups.map(({ level, entries }) => (
          <section key={`${level.projectId} ${level.epicId}`}>
            <ListGroup
              title={levelName(level, trees) ?? t("contact.level.all")}
              count={entries.length}
              end={
                <IconButton
                  icon={Plus}
                  compact
                  label={t("vault.new_here")}
                  aria-haspopup="menu"
                  onClick={(e) => newMenu(e.currentTarget, level)}
                />
              }
            />
            <div className="a-items">
              {entries.map((entry) => {
                const ends = entryExpiry(t, preferences.language, entry);
                return (
                  <Item
                    key={shortId("vaultEntry", entry.id)}
                    icon={KIND_ICONS[entry.kind]}
                    text={entry.title}
                    detail={[entry.username, ...hostsOf(entry)].filter(Boolean).join(", ")}
                    end={
                      <>
                        {ends && <Badge tone={ends.tone}>{ends.short}</Badge>}
                        {t(KIND_KEYS[entry.kind])}
                      </>
                    }
                    selected={entry.id === chosen?.id}
                    onOpen={() => choose(entry.id)}
                    onMenu={(anchor) => openMenu(anchor, entry.title, actionsFor(entry).menu)}
                  />
                );
              })}
            </div>
          </section>
        ))}
      </ListPage>
      {menu}
    </>
  );
}
