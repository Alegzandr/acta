/** The working folders of a page (docs/design/components-folders.md 5). */
import { Download, Ellipsis, GitBranch, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FileState } from "../../core/claude/settings.ts";
import type { FolderDisk } from "../../core/folder-disk.ts";
import { type Folder, folderName, type Owner, ownerId, type VisibleFolder } from "../../core/model.ts";
import { samePlace } from "../../shared/path-text.ts";
import { BASE_FOLDERS } from "../../shared/sessions.ts";
import { useKeyNames } from "../commands/hints.ts";
import { iconOf } from "../commands/icons.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  Button,
  Confirm,
  Dialog,
  DialogForm,
  FieldNote,
  FolderRow,
  IconButton,
  type MenuOpener,
  TextField,
} from "../design/index.ts";
import { usePlaces } from "../places.ts";
import { useLive } from "../repo/live.ts";
import { useShowRepo } from "../repo/state.ts";
import { useRowDragging } from "../row-drag.tsx";
import { useSessions } from "../sessions.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import {
  activate,
  addFolder,
  canPull,
  gitProblem,
  goTo,
  placeInList,
  relocate,
  relocateOthers,
  removeFolder,
  runGit,
  type SameMove,
} from "./actions.ts";
import { folderIcon } from "./icons.ts";
import { type FolderDrop, folderDrop } from "./order.ts";
import { SameMoveNotice } from "./same-move.tsx";
import { FolderSettings, PageCommits } from "./settings.tsx";

const DISK_MS = 10_000;

/** What the disk says, read when shown, after each change and now and then while it is looked at. */
function useDisk(owner: Owner, folders: VisibleFolder[] | undefined) {
  const [disk, setDisk] = useState<ReadonlyMap<number, FolderDisk>>(new Map());
  const { level, id } = owner;
  const read = useCallback(async () => {
    const result = await call("folders.disk", { owner: { level, id } as Owner });
    if ("ok" in result) setDisk(new Map(result.ok.map((one) => [one.id, one])));
  }, [level, id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another list is another reading
  useEffect(() => void read(), [read, folders]);
  useLive(DISK_MS, read);
  return { disk, read };
}

interface Said {
  id: number;
  text: string;
  failed: boolean;
}

interface Asked {
  title: string;
  text: string;
  confirm: string;
  run(): void;
}

/** What to do with the active folder once it is shown, for a command. */
export type FolderStart = "settings" | "pull" | "fetch" | "branch" | "new_branch";

interface Props {
  owner: Owner;
  projectId: number;
  start?: FolderStart;
  onClose(): void;
}

export function FoldersDialog({ owner, projectId, start, onClose }: Props) {
  const app = useApp();
  const { t } = app;
  const places = usePlaces();
  const keyNames = useKeyNames();
  const { data: folders } = useQuery("folders.visible", { owner });
  const { data: modes = {} } = useQuery("commits.modes", { owner });
  const { disk, read } = useDisk(owner, folders);
  const { instances, live } = useSessions();
  const show = useShowRepo();
  const [menu, openMenu] = useMenu();
  const [editing, setEditing] = useState<{ id: number; userName?: string | null; file?: FileState } | null>(null);
  const [naming, setNaming] = useState<number | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [running, setRunning] = useState<number | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [others, setOthers] = useState<SameMove | null>(null);
  const inUse = folders?.find((seen) => seen.active);
  const active = inUse?.folder;
  const list = useRef<HTMLDivElement>(null);
  const ownFolders =
    folders?.filter(({ origin }) => ownerId(origin) === ownerId(owner)).map(({ folder }) => folder) ?? [];
  const drag = useRowDragging<number, FolderDrop>({
    rowAt(target) {
      const id = Number(target.closest(".a-folder-row")?.closest<HTMLElement>("[data-folder]")?.dataset.folder);
      return ownFolders.length > 1 && ownFolders.some((folder) => folder.id === id) ? id : null;
    },
    dropAt(id, { x, y }) {
      const box = list.current?.getBoundingClientRect();
      if (!box || x < box.left || x > box.right) return null;
      const laid = ownFolders.flatMap((folder) => {
        const row = list.current?.querySelector(`[data-folder="${folder.id}"]`)?.getBoundingClientRect();
        return row ? [{ id: folder.id, top: row.top, bottom: row.bottom }] : [];
      });
      return folderDrop(laid, id, y);
    },
    land(id, { index }) {
      const folder = ownFolders.find((one) => one.id === id);
      if (folder) void placeInList(app, folder, index);
    },
    scroller: () => list.current?.closest(".a-dialog-body"),
    label: (id) => folderName(ownFolders.find((one) => one.id === id) ?? { name: "", path: "" }),
  });
  const onDisk = active && disk.get(active.id);
  const started = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when what it needs was read
  useEffect(() => {
    if (!start || !active || !onDisk || started.current) return;
    started.current = true;
    const { git: repo, missing } = onDisk;
    const { branch } = repo ?? {};
    const folder = folderName(active);
    const mine = inUse && ownerId(inUse.origin) === ownerId(owner);
    const refuse = (text: string) => setSaid({ id: active.id, text, failed: true });
    const at = document.querySelector<HTMLElement>(`[data-branch-of="${active.id}"]`);
    if (missing) refuse(t("files.not_found", { folder }));
    else if (!repo && (start !== "settings" || !mine)) refuse(t("commits.not_repo", { folder }));
    else if (start === "settings") void settings(active);
    else if (start === "branch" && at) void branchMenu(at, active, onDisk);
    else if (start === "new_branch") setNaming(active.id);
    else if (!branch) refuse(t("folders.git.err.detached"));
    else if (!canPull(onDisk)) refuse(t("folders.git.err.no_upstream", { branch }));
    else if (start === "pull") pull(active, branch);
    else if (start === "fetch") void git("git.fetch", active, branch);
  }, [active, onDisk]);
  if (!folders) return null;
  const page = ownerId(owner);

  const add = async () => {
    const path = await window.acta.pickFolder();
    // With no folder anywhere, it is the project's: every page then has one.
    if (path) await addFolder(app, projectId, folders.length > 0 ? owner : { level: "project", id: projectId }, path);
  };
  const locate = async (seen: VisibleFolder) => {
    const path = await window.acta.pickFolder();
    if (path) setOthers(await relocate(app, places, seen, path, owner));
  };

  /** Claude Code at work in the folder, or in one that holds it. */
  const busy = (folder: Folder) =>
    instances.some(
      ({ cwd, token }) =>
        cwd !== null &&
        samePlace(cwd, folder.path) &&
        live.some(({ launch, state }) => launch === token && state === "working"),
    );
  const git = async (
    name: Parameters<typeof runGit>[1],
    folder: Folder,
    branch: string,
    track?: boolean,
  ): Promise<boolean> => {
    setRunning(folder.id);
    setSaid(null);
    const done = await runGit(app, name, { folder, branch, ...(track && { track }) });
    setRunning(null);
    const text = "ok" in done ? done.ok : done.error;
    setSaid(text ? { id: folder.id, text, failed: "error" in done } : null);
    void read();
    return "ok" in done;
  };
  /** What changes the files under a session is asked first. */
  const guarded = (folder: Folder, what: "switch" | "pull", branch: string, run: () => void) => {
    if (!busy(folder)) return run();
    setAsked({
      title: t("folders.git.busy.title", { folder: folderName(folder) }),
      text: t(`folders.git.busy.${what}`, { branch }),
      confirm: t(`folders.git.busy.confirm_${what}`),
      run,
    });
  };
  const pull = (folder: Folder, branch: string) =>
    guarded(folder, "pull", branch, () => void git("git.pull", folder, branch));

  const branchMenu = async (at: HTMLElement, folder: Folder, state: FolderDisk) => {
    const found = await call("git.branches", { folder: folder.id });
    if (!("ok" in found)) return app.toast(gitProblem(app, found.error, folder), "error");
    const { current, local, remote } = found.ok;
    const to = (branch: string, track: boolean): MenuAction => ({
      label: branch,
      checked: branch === current,
      ...(track && { keys: t("folders.git.track") }),
      run: () => {
        if (branch !== current) {
          guarded(folder, "switch", branch, () => void git("git.switch", folder, branch, track));
        }
      },
    });
    const { branch, behind = 0 } = state.git ?? {};
    openMenu(at, t("folders.git.branch_tip"), [
      ...(branch && canPull(state)
        ? ([
            {
              label: t("folders.git.pull"),
              ...(behind > 0 && { keys: t("folders.git.behind", { n: behind }) }),
              run: () => pull(folder, branch),
            },
            {
              label: t("folders.git.fetch"),
              icon: iconOf("folder.fetch"),
              run: () => void git("git.fetch", folder, branch),
            },
            "line",
          ] satisfies MenuAction[])
        : []),
      ...local.map((one) => to(one, false)),
      ...(remote.length > 0 ? ["line" as const, ...remote.map((one) => to(one, true))] : []),
      "line",
      { label: t("folders.git.new_branch"), icon: iconOf("folder.branch"), run: () => setNaming(folder.id) },
    ]);
  };

  const settings = async (folder: Folder) => {
    setEditing({ id: folder.id });
    const [name, file] = await Promise.all([
      call("git.userName", { folder: folder.id }),
      call("folders.settingsFile", { folder: folder.id }),
    ]);
    const read = { ...("ok" in name && { userName: name.ok }), ...("ok" in file && { file: file.ok }) };
    setEditing((now) => (now?.id === folder.id ? { ...now, ...read } : now));
  };

  const platform = { win32: "w", darwin: "m" }[app.info.platform as "win32" | "darwin"] ?? "l";
  const rowMenu = (at: Parameters<MenuOpener>[0], seen: VisibleFolder, own: VisibleFolder[]) => {
    const { folder, origin, active } = seen;
    const { id, path } = folder;
    const index = own.indexOf(seen);
    const mine = ownerId(origin) === page;
    const missing = disk.get(id)?.missing ?? false;
    const view = (open: (page: string, folder: number) => void) => () => {
      open(page, id);
      onClose();
    };
    openMenu(at, folderName(folder), [
      {
        label: t("cmd.folder_active"),
        icon: iconOf("folder.switch"),
        disabled: active,
        run: () => void activate(app, projectId, owner, id),
      },
      ...(mine
        ? [{ label: t("folders.settings"), icon: iconOf("folder.settings"), run: () => void settings(folder) }]
        : []),
      "line",
      { label: t("folders.browse_files"), icon: iconOf("go.file"), disabled: missing, run: view(show.files) },
      {
        label: t("folders.show_commits"),
        icon: iconOf("view.toggle.commits"),
        disabled: !disk.get(id)?.git,
        run: view(show.commits),
      },
      {
        label: t(`folders.show.${platform as "w"}`),
        icon: iconOf("folders"),
        disabled: missing,
        run: () => void window.acta.showFile(id, ""),
      },
      {
        label: t("folders.copy_path"),
        icon: iconOf("edit.copy"),
        run: () => {
          void window.acta.copyText(path);
          app.toast(t("common.copied"));
        },
      },
      "line",
      ...(mine
        ? ([
            {
              label: t("folders.move_up"),
              icon: iconOf("record.reorder_up"),
              keys: keyNames("Alt+ArrowUp"),
              disabled: index === 0,
              run: () => void placeInList(app, folder, index - 1),
            },
            {
              label: t("folders.move_down"),
              icon: iconOf("record.reorder_down"),
              keys: keyNames("Alt+ArrowDown"),
              disabled: index === own.length - 1,
              run: () => void placeInList(app, folder, index + 1),
            },
            { label: t("folders.choose_other"), icon: iconOf("folder.set"), run: () => void locate(seen) },
            "line",
            {
              label: t(`folders.remove.${owner.level}`),
              icon: iconOf("tab.close"),
              run: () => removeFolder(app, folder),
            },
          ] satisfies MenuAction[])
        : [
            ...(disk.get(id)?.git
              ? [
                  {
                    label: t("folders.for_page.menu"),
                    icon: iconOf("folder.commit_mode"),
                    run: () => setEditing({ id }),
                  },
                ]
              : []),
            {
              label:
                origin.level === "epic"
                  ? t("folders.edit_in", { name: places.title(origin) })
                  : t("folders.edit_in_project", { name: places.title(origin) }),
              run: () => {
                goTo(app, origin);
                onClose();
              },
            },
          ]),
    ]);
  };

  const levels = [...new Set([page, ...folders.map(({ origin }) => ownerId(origin))])].map((id) => ({
    ...{ id, own: folders.filter(({ origin }) => ownerId(origin) === id) },
    origin: folders.find(({ origin }) => ownerId(origin) === id)?.origin ?? owner,
  }));
  const groupTitle = (origin: Owner) =>
    ownerId(origin) === page
      ? t(`folders.group.${owner.level}`)
      : t(origin.level === "epic" ? "folders.group.from_epic" : "folders.group.from_project", {
          name: places.title(origin),
        });
  const alsoText = ({ also }: FolderDisk) => {
    const [first, second, ...rest] = also;
    if (!first) return null;
    const nameOf = (one: Owner) =>
      t(one.level === "epic" ? "folders.also_name.epic" : "folders.also_name.topic", { name: places.title(one) });
    if (second && rest.length > 0) {
      return t("folders.also_more", { a: nameOf(first), b: nameOf(second), n: rest.length });
    }
    if (second) return t("folders.also_two", { a: nameOf(first), b: nameOf(second) });
    return t(first.level === "epic" ? "folders.also_epic" : "folders.also_topic", { name: places.title(first) });
  };
  const activeName = folders.find(({ active }) => active)?.folder;

  const row = (seen: VisibleFolder, own: VisibleFolder[]) => {
    const { folder, active, origin } = seen;
    const { id } = folder;
    const state = disk.get(id);
    const { git: repo } = state ?? {};
    const mine = ownerId(origin) === page;
    const also = state && alsoText(state);
    const open = editing?.id === id;
    const commits = modes[id] ?? folder.commitMode;
    return (
      <FolderRow
        key={id}
        id={id}
        place={drag.row === id ? "moving" : drag.drop?.beside === id ? drag.drop.side : undefined}
        onMove={
          mine
            ? (by) => {
                const to = own.indexOf(seen) + by;
                if (to >= 0 && to < own.length) void placeInList(app, folder, to);
              }
            : undefined
        }
        icon={folderIcon(folder, state)}
        name={folderName(folder)}
        path={folder.path}
        active={active}
        activeLabel={t(active ? "folders.active" : "cmd.folder_active")}
        missing={state?.missing ?? false}
        onActive={() => {
          if (!active) void activate(app, projectId, owner, id);
        }}
        onMenu={(at) => rowMenu(at, seen, own)}
        state={
          state?.missing
            ? t("folders.not_found")
            : repo && (
                <>
                  <Button
                    variant="ghost"
                    compact
                    icon={GitBranch}
                    data-branch-of={id}
                    disabled={running === id}
                    aria-haspopup="menu"
                    onClick={(e) => void branchMenu(e.currentTarget, folder, state as FolderDisk)}
                  >
                    {repo.branch ?? t("folders.git.detached", { commit: repo.head ?? "" })}
                  </Button>
                  {repo.changed > 0 && <span>{t("folders.git.changed", { n: repo.changed })}</span>}
                  {repo.behind > 0 && <span>{t("folders.git.behind", { n: repo.behind })}</span>}
                  {commits !== "manual" && (
                    <span>{t(commits === "push" ? "folders.git.auto_push" : "folders.git.auto_commit")}</span>
                  )}
                </>
              )
        }
        actions={
          <>
            {state?.missing && (
              <Button compact onClick={() => void locate(seen)}>
                {t("folders.locate")}
              </Button>
            )}
            {repo?.branch && repo.behind > 0 && (
              <Button
                compact
                icon={Download}
                disabled={running === id}
                onClick={() => repo.branch && pull(folder, repo.branch)}
              >
                {t("folders.git.pull")}
              </Button>
            )}
            <IconButton
              icon={Ellipsis}
              compact
              label={t("common.more")}
              aria-haspopup="menu"
              onClick={(e) => rowMenu(e.currentTarget, seen, own)}
            />
          </>
        }
      >
        {(said?.id === id || naming === id || open || also || state?.otherCheckout) && (
          <>
            {said?.id === id && <FieldNote tone={said.failed ? "danger" : undefined}>{said.text}</FieldNote>}
            {naming === id && (
              <NewBranch
                onCreate={async (branch) => {
                  if (await git("git.createBranch", folder, branch)) setNaming(null);
                }}
                onClose={() => setNaming(null)}
              />
            )}
            {open && !mine && repo && (
              <PageCommits projectId={projectId} owner={owner} folder={folder} git={repo} from={groupTitle} />
            )}
            {open && mine && (
              <FolderSettings
                folder={folder}
                git={repo ?? null}
                userName={editing.userName}
                file={editing.file}
                onClose={() => setEditing(null)}
              />
            )}
            {also && <FieldNote>{also}</FieldNote>}
            {state?.otherCheckout && activeName && (
              <FieldNote>{t("folders.other_checkout", { name: folderName(activeName) })}</FieldNote>
            )}
          </>
        )}
      </FolderRow>
    );
  };

  const close = () => {
    // Esc folds what is open in a row before it closes the whole.
    if (naming !== null) setNaming(null);
    else if (editing) setEditing(null);
    else onClose();
  };
  return (
    <Dialog size="wide" label={t("folders.title")} light onClose={close}>
      <DialogForm
        title={t("folders.title")}
        text={folders.length > 0 ? t("folders.hint") : t("folders.none", { folder: BASE_FOLDERS })}
        aside={
          <Button icon={Plus} onClick={() => void add()}>
            {t(folders.length > 0 ? "folders.add" : "folders.set")}
          </Button>
        }
        actions={
          <Button onClick={onClose} data-autofocus>
            {t("common.close")}
          </Button>
        }
      >
        {others && (
          <SameMoveNotice
            move={others}
            onApply={() => {
              relocateOthers(app, others);
              setOthers(null);
            }}
            onDismiss={() => setOthers(null)}
          />
        )}
        {folders.length > 0 && (
          <div className="a-folders" ref={list} onPointerDown={drag.onPointerDown}>
            {levels.map(({ id, own, origin }) => (
              <div key={id}>
                <FieldNote>{groupTitle(origin)}</FieldNote>
                {own.length === 0 && <p className="a-quiet">{t("folders.no_own")}</p>}
                {own.map((seen) => row(seen, own))}
              </div>
            ))}
          </div>
        )}
      </DialogForm>
      {menu}
      {drag.chip}
      {asked && (
        <Confirm
          title={asked.title}
          text={asked.text}
          confirmLabel={asked.confirm}
          cancelLabel={t("common.cancel")}
          onConfirm={() => {
            setAsked(null);
            asked.run();
          }}
          onClose={() => setAsked(null)}
        />
      )}
    </Dialog>
  );
}

function NewBranch({ onCreate, onClose }: { onCreate(name: string): void; onClose(): void }) {
  const { t } = useApp();
  const [name, setName] = useState("");
  return (
    <>
      <TextField
        autoFocus
        aria-label={t("folders.git.new_branch_hint")}
        placeholder={t("folders.git.new_branch_hint")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (name.trim()) onCreate(name.trim());
        }}
      />
      <span>
        <Button compact variant="primary" disabled={!name.trim()} onClick={() => onCreate(name.trim())}>
          {t("folders.git.create")}
        </Button>{" "}
        <Button compact variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
      </span>
    </>
  );
}
