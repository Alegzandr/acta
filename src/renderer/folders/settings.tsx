import { useState } from "react";
import type { FolderGit } from "../../core/folder-disk.ts";
import { COMMIT_MODES, FOLDER_ICONS, type Folder, folderName } from "../../core/model.ts";
import { DETAIL_MAX } from "../../shared/limits.ts";
import { useApp } from "../context.ts";
import { Checkbox, FieldNote, IconButton, Segmented, TextField } from "../design/index.ts";
import { setCommits, setIcon, setName } from "./actions.ts";
import { automaticIcon, ICON_NAMES, ICONS } from "./icons.ts";

interface Props {
  folder: Folder;
  /** Null outside a repository: nothing is committed there. */
  git: FolderGit | null;
  /** The name git commits under there; null when it has none. */
  userName: string | null | undefined;
  onClose(): void;
}

/** A folder's name, icon and commits. Each change is kept at once. */
export function FolderSettings({ folder, git, userName, onClose }: Props) {
  const app = useApp();
  const { t } = app;
  const [name, setTyped] = useState(folder.name);
  const { commitMode, commitAsUser, commitOnDefault } = folder;
  return (
    <>
      <TextField
        aria-label={t("folders.name")}
        placeholder={folderName({ ...folder, name: "" })}
        maxLength={DETAIL_MAX}
        value={name}
        data-autofocus
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => setName(app, folder, name)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          setName(app, folder, name);
          onClose();
        }}
      />
      {/* biome-ignore lint/a11y/useSemanticElements: a line of buttons, not a set of fields */}
      <div className="a-folder-icons" role="group" aria-label={t("folders.icon")}>
        <IconButton
          icon={automaticIcon({ git })}
          compact
          label={`${t("folders.icon.auto")}: ${t("folders.icon.auto_hint")}`}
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
            options={COMMIT_MODES.map((value) => ({ value, label: t(`folders.commit.${value}`) }))}
            onChange={(mode) => setCommits(app, folder, { commitMode: mode })}
          />
          <FieldNote>{t(`folders.commit.${commitMode}_hint`)}</FieldNote>
          {commitMode !== "manual" && (
            <>
              <Checkbox
                checked={commitAsUser ?? false}
                onChange={(on) => setCommits(app, folder, { commitAsUser: on })}
              >
                {t("folders.commit.as_user")}
              </Checkbox>
              {git.defaultBranch && (
                <Checkbox checked={commitOnDefault} onChange={(on) => setCommits(app, folder, { commitOnDefault: on })}>
                  {t("folders.commit.on_default", { branch: git.defaultBranch })}
                </Checkbox>
              )}
              {userName !== undefined && (
                <FieldNote tone={userName ? undefined : "danger"}>
                  {userName ? t("folders.commit.identity", { name: userName }) : t("folders.commit.no_identity")}
                </FieldNote>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
