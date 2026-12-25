/** The profile of a browser beside its address, and the dialogs about one. */
import { UserRound } from "lucide-react";
import { useState } from "react";
import { type BrowserProfile, PROFILE_NAME_MAX, PROFILES_MAX } from "../../shared/browser-setup.ts";
import { useApp } from "../context.ts";
import { Button, Confirm, Dialog, DialogForm, FieldNote, Labelled, TextField, ToolChoice } from "../design/index.ts";
import { openSettings } from "../settings/state.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { isTaken, profileName, setup } from "./setup.ts";

/** `current`: absent before there is a browser. `onUse` gives it another one. */
export function ProfileButton({ current, onUse }: { current: string | undefined; onUse: (id: string) => void }) {
  const app = useApp();
  const { t } = app;
  const { profiles } = setup.use();
  const [menu, openMenu] = useMenu();
  const [naming, setNaming] = useState(false);
  const shown = profiles.find(({ id }) => id === current);
  const several = profiles.length > 1;
  const label = t("browser.profile");
  return (
    <>
      <ToolChoice
        icon={UserRound}
        text={several && shown ? profileName(t, shown) : undefined}
        label={shown ? t("browser.profile.now", { name: profileName(t, shown) }) : label}
        onOpen={(at) =>
          openMenu(at, label, [
            ...profiles.map((one) => ({
              ...{ label: profileName(t, one), checked: one.id === current },
              run: () => onUse(one.id),
            })),
            "line",
            {
              label: t("browser.profile.new"),
              disabled: profiles.length >= PROFILES_MAX,
              run: () => setNaming(true),
            },
            { label: t("browser.profile.manage"), run: () => openSettings(app, "browser") },
          ])
        }
      />
      {menu}
      {naming && (
        <ProfileDialog confirm={t("browser.profile.create")} onMade={onUse} onClose={() => setNaming(false)} />
      )}
    </>
  );
}

type ProfileDialogProps = {
  /** Absent for a new one. */
  profile?: BrowserProfile;
  confirm: string;
  onMade?: (id: string) => void;
  onClose: () => void;
};

export function ProfileDialog({ profile, confirm, onMade, onClose }: ProfileDialogProps) {
  const { t } = useApp();
  const { profiles } = setup.use();
  const [name, setName] = useState(profile ? profileName(t, profile) : "");
  const [refused, setRefused] = useState(false);
  const title = t(profile ? "browser.profile.rename.title" : "browser.profile.new.title");
  const save = async () => {
    if (!name.trim()) return;
    if (isTaken(t, profiles, name, profile?.id)) return setRefused(true);
    const { addProfile, renameProfile } = window.acta.browser;
    const made = profile ? (await renameProfile(profile.id, name)) && profile.id : await addProfile(name);
    if (!made) return setRefused(true);
    onClose();
    onMade?.(made);
  };
  return (
    <Dialog label={title} onClose={onClose}>
      <DialogForm
        title={title}
        text={profile ? undefined : t("browser.profile.hint")}
        onSubmit={() => void save()}
        actions={
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" variant="primary" disabled={!name.trim()}>
              {confirm}
            </Button>
          </>
        }
      >
        <Labelled label={t("browser.profile.name")}>
          <TextField
            data-autofocus
            aria-label={t("browser.profile.name")}
            placeholder={t("browser.profile.name.placeholder")}
            maxLength={PROFILE_NAME_MAX}
            invalid={refused}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setRefused(false);
            }}
          />
          {refused && <FieldNote>{t("browser.profile.taken")}</FieldNote>}
        </Labelled>
      </DialogForm>
    </Dialog>
  );
}

/** Signs out of the sites of one profile. */
export function ClearDialog({ profile, onClose }: { profile: string; onClose: () => void }) {
  const { t, toast } = useApp();
  const { profiles } = setup.use();
  const named = profiles.length > 1 && profiles.find(({ id }) => id === profile);
  const clear = async () => {
    onClose();
    if (!(await window.acta.web.clear("browser", profile))) toast(t("browser.clear_failed"), "error");
  };
  return (
    <Confirm
      title={t("browser.clear.title")}
      text={named ? t("browser.clear.body.named", { name: profileName(t, named) }) : t("browser.clear.body")}
      confirmLabel={t("browser.clear.confirm")}
      cancelLabel={t("common.cancel")}
      danger
      onConfirm={() => void clear()}
      onClose={onClose}
    />
  );
}
