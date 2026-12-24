/** The vault of a project, or the whole one: its entries, and the chosen one beside them. */
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { shortId } from "../../core/model.ts";
import { VAULT_KINDS, type VaultEntry, type VaultInfo, type VaultKind } from "../../core/vault/model.ts";
import { useCommands } from "../commands/use-commands.ts";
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
import { useChoice } from "../list-keys.ts";
import { usePane } from "../pane.ts";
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
    <Loaded query={useQuery("vault.entry", { id })} record={{ kind: "vaultEntry", id }}>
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
  const pane = usePane();
  const { unlocked } = useVault();
  const door = useVaultDoor();
  const trees = useQuery("records.trees", null).data ?? [];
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

  const newButton = useRef<HTMLButtonElement>(null);
  const newMenu = () =>
    newButton.current &&
    openMenu(
      newButton.current,
      t("vault.new"),
      VAULT_KINDS.map((kind) => ({
        label: t(KIND_KEYS[kind]),
        icon: KIND_ICONS[kind],
        run: () => void create(kind),
      })),
    );
  useCommands({ "vault.new": info ? { run: newMenu } : undefined });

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
            <Button variant="primary" aria-haspopup="menu" ref={newButton} onClick={newMenu}>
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
