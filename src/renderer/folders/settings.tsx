import { useRef, useState } from "react";
import type { PageRules } from "../../core/claude/commit-rules.ts";
import type { FileState } from "../../core/claude/settings.ts";
import type { FolderGit } from "../../core/folder-disk.ts";
import { COMMIT_MODES, type CommitMode, FOLDER_ICONS, type Folder, folderName, type Owner } from "../../core/model.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { DETAIL_MAX } from "../../shared/limits.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Checkbox, FieldNote, IconButton, Segmented, TextField } from "../design/index.ts";
import { setCommits, setIcon, setName, setPageCommits } from "./actions.ts";
import { automaticIcon, ICON_NAMES, ICONS } from "./icons.ts";

interface Props {
  folder: Folder;
  /** Null outside a repository: nothing is committed there. */
  git: FolderGit | null;
  /** The name git commits under there; null when it has none. */
  userName: string | null | undefined;
  /** What Claude Code's settings file there says, once read. */
  file: FileState | undefined;
  onClose(): void;
}

/** A folder's name, icon and commits. Each change is kept at once. */
export function FolderSettings({ folder, git, userName, file, onClose }: Props) {
  const app = useApp();
  const { t } = app;
  const [name, setTyped] = useState(folder.name);
  // What it opened on, then what was kept: not touched, it does not undo a name given elsewhere.
  const last = useRef(folder.name);
  const keep = () => {
    if (name.trim() === last.current) return;
    last.current = name.trim();
    setName(app, folder, name);
  };
  const { commitMode, commitAsUser, commitOnDefault } = folder;
  const { data: byDefault = false } = useQuery("commits.asUserDefault", null);
  const asUser = commitAsUser ?? byDefault;
  return (
    <>
      <TextField
        aria-label={t("folders.name")}
        placeholder={folderName({ ...folder, name: "" })}
        maxLength={DETAIL_MAX}
        value={name}
        data-autofocus
        onChange={(e) => setTyped(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          keep();
          onClose();
        }}
      />
      {/* biome-ignore lint/a11y/useSemanticElements: a line of buttons, not a set of fields */}
      <div className="a-folder-icons" role="group" aria-label={t("folders.icon")}>
        <IconButton
          icon={automaticIcon({ git })}
          compact
          label={t("common.pair", { label: t("folders.icon.auto"), value: t("folders.icon.auto_hint") })}
          pressed={folder.icon === ""}
          onClick={() => setIcon(app, folder, "")}
        />
        {FOLDER_ICONS.map((icon) => (
          <IconButton
            key={icon}
            icon={ICONS[icon]}
            compact
            label={t(ICON_NAMES[icon])}
            pressed={folder.icon === icon}
            onClick={() => setIcon(app, folder, icon)}
          />
        ))}
      </div>
      {git && (
        <>
          <FieldNote>{t("folders.commits")}</FieldNote>
          <Segmented
            label={t("folders.commits")}
            value={commitMode}
            options={modeOptions(t)}
            onChange={(mode) => setCommits(app, folder, { commitMode: mode })}
          />
          <FieldNote>{t(`folders.commit.${commitMode}_hint`)}</FieldNote>
          <CommitChoices
            mode={commitMode}
            asUser={asUser}
            onDefault={commitOnDefault}
            git={git}
            onAsUser={(on) => setCommits(app, folder, { commitAsUser: on })}
            onOnDefault={(on) => setCommits(app, folder, { commitOnDefault: on })}
          />
          {commitMode !== "manual" && (
            <>
              {userName !== undefined && (
                <FieldNote tone={userName ? undefined : "danger"}>
                  {userName ? t("folders.commit.identity", { name: userName }) : t("folders.commit.no_identity")}
                </FieldNote>
              )}
              {file && app.preferences.providers.includes("claude") && (
                <FieldNote>{fileLine(t, file, commitMode, asUser)}</FieldNote>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

const modeOptions = (t: Translate) => COMMIT_MODES.map((value) => ({ value, label: t(`folders.commit.${value}`) }));

/** Where the choice is written, or what there keeps it from applying. */
function fileLine(t: Translate, file: FileState, mode: CommitMode, asUser: boolean): string {
  if (file.tracked) return t("folders.commit.tracked");
  if (asUser && file.rootAttribution) return t("folders.commit.root_wins");
  if (asUser && file.userAttribution) return t("folders.commit.user_key", { key: "attribution" });
  if (mode === "push" && file.userEnv) return t("folders.commit.user_key", { key: "env" });
  return t("folders.commit.file");
}

interface Choices {
  mode: CommitMode;
  asUser: boolean;
  onDefault: boolean;
  git: FolderGit;
  onAsUser(on: boolean): void;
  onOnDefault(on: boolean): void;
}

/** What goes with automatic commits. */
function CommitChoices({ mode, asUser, onDefault, git, onAsUser, onOnDefault }: Choices) {
  const { t } = useApp();
  if (mode === "manual") return null;
  return (
    <>
      <Checkbox checked={asUser} onChange={onAsUser}>
        {t("folders.commit.as_user")}
      </Checkbox>
      {git.defaultBranch && (
        <Checkbox checked={onDefault} onChange={onOnDefault}>
          {t("folders.commit.on_default", { branch: git.defaultBranch })}
        </Checkbox>
      )}
    </>
  );
}

interface PageProps {
  projectId: number;
  /** The page, which inherits the folder. */
  owner: Owner;
  folder: Folder;
  git: FolderGit;
  /** "From epic Terminal". */
  from(owner: Owner): string;
}

/** How Claude Code commits in an inherited folder from this page, and from those under it. */
export function PageCommits({ projectId, owner, folder, git, from }: PageProps) {
  const app = useApp();
  const { t } = app;
  const at = { owner, folderId: folder.id };
  const { data } = useQuery("commits.ofPage", at);
  const { data: byDefault = false } = useQuery("commits.asUserDefault", null);
  if (!data) return null;
  const { own, inherited } = data;
  const set = (to: PageRules | null) => setPageCommits(app, projectId, at, own, to);
  const mode = t(`folders.commit.${inherited.rules.mode}`);
  return (
    <>
      <FieldNote>{t("folders.for_page")}</FieldNote>
      <Segmented
        label={t("folders.for_page")}
        value={own?.mode ?? "inherit"}
        options={[{ value: "inherit" as const, label: t("folders.for_page.inherit") }, ...modeOptions(t)]}
        onChange={(next) =>
          set(
            next === "inherit"
              ? null
              : { as_user: own?.as_user ?? null, on_default: own?.on_default ?? false, mode: next },
          )
        }
      />
      <FieldNote>
        {own
          ? t(`folders.commit.${own.mode}_hint`)
          : inherited.from
            ? t("folders.for_page.from", { from: from(inherited.from), mode })
            : t("folders.for_page.folder", { mode })}
      </FieldNote>
      {own && (
        <CommitChoices
          mode={own.mode}
          asUser={own.as_user ?? byDefault}
          onDefault={own.on_default}
          git={git}
          onAsUser={(on) => set({ ...own, as_user: on })}
          onOnDefault={(on) => set({ ...own, on_default: on })}
        />
      )}
    </>
  );
}
