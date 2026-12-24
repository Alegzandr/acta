/** The vault of a project, or the whole one: its entries, and the chosen one beside them. */
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { shortId } from "../../core/model.ts";
import { VAULT_KINDS, type VaultEntry, type VaultInfo, type VaultKind } from "../../core/vault/model.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  Button,
  Item,
  ListGroup,
  ListPage,
  Page,
  PageHead,
  PageState,
  ReaderPage,
  TextField,
} from "../design/index.ts";
import { EntryReader, openWithTitle } from "../vault/entry.tsx";
import { KIND_ICONS } from "../vault/kind-icons.ts";
import { useVaultDoor } from "../vault/provider.tsx";
import { problem } from "../vault/results.ts";
import { groupsOf, hostsOf, KIND_KEYS, levelName, matches } from "../vault/rows.ts";
import { useVault, vaultCall } from "../vault/state.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { Loaded } from "./loaded.tsx";

/** An entry is in use while it is read: the vault does not lock under it. */
const touch = () => void vaultCall("touch", null);

export function VaultEntryPage({ id }: { id: number }) {
  const { go } = useApp();
  useEffect(touch, []);
  return (
    <Loaded query={useQuery("vault.entry", { id })}>
      {(entry) => (
        <ReaderPage>
          <EntryReader entry={entry} onDeleted={() => go({ page: "vault", id: entry.level.projectId })} />
        </ReaderPage>
      )}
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
  const { t, go, toast } = useApp();
  const { unlocked } = useVault();
  const door = useVaultDoor();
  const trees = useQuery("records.trees", null).data ?? [];
  const [menu, openMenu] = useMenu();
  const [query, setQuery] = useState("");
  const [chosenId, setChosenId] = useState<number | null>(null);

  const groups = groupsOf(query.trim() ? all.filter((entry) => matches(entry, query)) : all, projectId, trees);
  const shown = groups.flatMap(({ entries }) => entries);
  // When the chosen entry goes, the one that takes its place is chosen.
  const place = useRef(0);
  const found = shown.findIndex(({ id }) => id === chosenId);
  const at = found >= 0 ? found : Math.max(0, Math.min(place.current, shown.length - 1));
  useEffect(() => {
    place.current = at;
  }, [at]);
  const chosen = shown[at];

  const openPage = (id: number) => go({ page: "vaultEntry", id });
  const choose = (id: number) => {
    touch();
    setChosenId(id);
    if (!readerShown()) openPage(id);
  };
  const create = async (kind: VaultKind) => {
    const result = await call("vault.create", {
      ...{ title: t(KIND_KEYS[kind]), kind },
      level: { projectId, epicId: null },
    });
    if (!("ok" in result)) return toast(problem(t, result) ?? "", "error");
    openWithTitle(result.ok);
    setQuery("");
    choose(result.ok);
  };

  // Each render's keys see that render's list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const move = keyMove(e);
      if (move === null || !chosen) return;
      e.preventDefault();
      if (move === "open") return openPage(chosen.id);
      const next = shown[at + move];
      if (!next) return;
      touch();
      setChosenId(next.id);
      const typing = e.target instanceof HTMLInputElement;
      requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(".a-list-scroll [aria-current]");
        row?.scrollIntoView({ block: "nearest" });
        if (!typing) row?.focus({ preventScroll: true });
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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
            <Button
              variant="primary"
              aria-haspopup="menu"
              onClick={(e) =>
                openMenu(
                  e.currentTarget,
                  t("vault.new"),
                  VAULT_KINDS.map((kind) => ({
                    label: t(KIND_KEYS[kind]),
                    icon: KIND_ICONS[kind],
                    run: () => void create(kind),
                  })),
                )
              }
            >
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
        detail={chosen && <EntryReader key={chosen.id} entry={chosen} />}
      >
        {shown.length === 0 && <p className="a-quiet">{t("vault.no_match", { query: query.trim() })}</p>}
        {groups.map(({ level, entries }) => (
          <section key={`${level.projectId} ${level.epicId}`}>
            <ListGroup title={levelName(level, trees) ?? t("contact.level.all")} count={entries.length} />
            <div className="a-items">
              {entries.map((entry) => (
                <Item
                  key={shortId("vaultEntry", entry.id)}
                  icon={KIND_ICONS[entry.kind]}
                  text={entry.title}
                  detail={[entry.username, ...hostsOf(entry)].filter(Boolean).join(", ")}
                  end={t(KIND_KEYS[entry.kind])}
                  selected={entry.id === chosen?.id}
                  onOpen={() => choose(entry.id)}
                />
              ))}
            </div>
          </section>
        ))}
      </ListPage>
      {menu}
    </>
  );
}

/** Whether the page has room for its reader, as list.css decides it. An empty list has no reader to measure. */
function readerShown(): boolean {
  const page = document.querySelector(".a-page");
  return page !== null && page.clientWidth >= 960 && page.clientHeight >= 560;
}

/** J, K and the arrows move the choice and Enter opens it, from the list, its search or nowhere in particular. */
function keyMove(e: KeyboardEvent): 1 | -1 | "open" | null {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return null;
  const from = e.target instanceof Element ? e.target : null;
  const searching = from?.closest(".a-list-tools") != null;
  if (from !== document.body && !searching && !from?.closest(".a-item, .a-list-scroll")) return null;
  if (document.querySelector("dialog[open], .a-menu")) return null;
  if (e.key === "ArrowDown" || (e.key === "j" && !searching)) return 1;
  if (e.key === "ArrowUp" || (e.key === "k" && !searching)) return -1;
  return e.key === "Enter" ? "open" : null;
}
