/** Settings, "Browser": its profiles, and the extensions that are the same in all of them (ADR 0026). */
import { Ellipsis } from "lucide-react";
import { useState } from "react";
import {
  type BrowserExtension,
  type BrowserProfile,
  EXTENSIONS_MAX,
  MAIN_PROFILE,
  PROFILES_MAX,
} from "../../shared/browser-setup.ts";
import { useApp } from "../context.ts";
import { Button, Confirm, ExtensionIcon, IconButton, Setting, SettingsSection } from "../design/index.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { ClearDialog, ProfileDialog } from "../web/profiles.tsx";
import { profileName, setup } from "../web/setup.ts";
import { AddExtension } from "./add-extension.tsx";
import { accessText } from "./extension-text.ts";

type Asked =
  | { ask: "new" | "add" }
  | { ask: "rename" | "clear" | "delete"; profile: BrowserProfile }
  | { ask: "remove"; extension: BrowserExtension };

export function BrowserSettings() {
  const { t, toast } = useApp();
  const { profiles, extensions, extensionsWork } = setup.use();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [looking, setLooking] = useState(false);
  const close = () => setAsked(null);
  const inStore = extensions.some(({ source }) => source === "store");
  const update = async () => {
    setLooking(true);
    const answered = await window.acta.browser.update();
    setLooking(false);
    if (answered !== "done") return toast(t(`extension.update.${answered}`), "error");
    const waits = setup.get().extensions.some(({ waiting }) => waiting);
    toast(t(waits ? "extension.update.waiting" : "extension.update.done"));
  };
  return (
    <SettingsSection id="browser" title={t("settings.browser")}>
      <Setting heading label={t("settings.browser.profiles")} hint={t("settings.browser.profiles.hint")}>
        <Button disabled={profiles.length >= PROFILES_MAX} onClick={() => setAsked({ ask: "new" })}>
          {t("browser.profile.new")}
        </Button>
      </Setting>
      {profiles.map((profile) => (
        <Setting
          key={profile.id}
          label={profileName(t, profile)}
          hint={profile.id === MAIN_PROFILE && t("settings.browser.profile_main")}
        >
          <Actions
            name={profileName(t, profile)}
            actions={[
              { label: t("browser.profile.rename"), run: () => setAsked({ ask: "rename", profile }) },
              { label: t("browser.clear"), run: () => setAsked({ ask: "clear", profile }) },
              ...(profile.id === MAIN_PROFILE
                ? []
                : [
                    "line" as const,
                    {
                      label: t("browser.profile.delete"),
                      danger: true,
                      run: () => setAsked({ ask: "delete", profile }),
                    },
                  ]),
            ]}
          />
        </Setting>
      ))}
      <Setting
        heading
        label={t("settings.browser.extensions")}
        hint={t(extensionsWork ? "settings.browser.extensions.hint" : "extension.unavailable")}
      >
        {extensionsWork && (
          <>
            {inStore && (
              <Button variant="ghost" disabled={looking} onClick={() => void update()}>
                {t("extension.update")}
              </Button>
            )}
            <Button disabled={extensions.length >= EXTENSIONS_MAX} onClick={() => setAsked({ ask: "add" })}>
              {t("extension.add")}
            </Button>
          </>
        )}
      </Setting>
      {extensions.map((extension) => (
        <Extension
          key={extension.id}
          extension={extension}
          works={extensionsWork}
          onRemove={() => setAsked({ ask: "remove", extension })}
        />
      ))}
      {asked?.ask === "new" && <ProfileDialog confirm={t("browser.profile.add")} onClose={close} />}
      {asked?.ask === "add" && <AddExtension onClose={close} />}
      {asked?.ask === "rename" && <ProfileDialog profile={asked.profile} confirm={t("tree.rename")} onClose={close} />}
      {asked?.ask === "clear" && <ClearDialog profile={asked.profile.id} onClose={close} />}
      {asked?.ask === "delete" && (
        <Confirm
          danger
          title={t("browser.profile.delete.title", { name: profileName(t, asked.profile) })}
          text={t("browser.profile.delete.body")}
          confirmLabel={t("browser.profile.delete.confirm")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => {
            close();
            void window.acta.browser.removeProfile(asked.profile.id);
          }}
          onClose={close}
        />
      )}
      {asked?.ask === "remove" && (
        <Confirm
          danger
          title={t("extension.remove.title", { name: asked.extension.name })}
          text={t("extension.remove.body")}
          confirmLabel={t("extension.remove.confirm")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => {
            close();
            void window.acta.browser.removeExtension(asked.extension.id);
          }}
          onClose={close}
        />
      )}
    </SettingsSection>
  );
}

function Actions({ name, actions }: { name: string; actions: MenuAction[] }) {
  const { t } = useApp();
  const [menu, openMenu] = useMenu();
  const label = t("extension.actions", { name });
  return (
    <>
      <IconButton
        icon={Ellipsis}
        label={label}
        aria-haspopup="menu"
        onClick={(e) => openMenu(e.currentTarget, label, actions)}
      />
      {menu}
    </>
  );
}

type ExtensionProps = { extension: BrowserExtension; works: boolean; onRemove: () => void };

function Extension({ extension, works, onRemove }: ExtensionProps) {
  const { t, toast, preferences } = useApp();
  const { profiles } = setup.use();
  const { id, name, version, source, missing, off, icon, waiting, ready, failed } = extension;
  const offIn = profiles.filter((one) => off.includes(one.id)).map((one) => profileName(t, one));
  const list = (words: string[]) => new Intl.ListFormat(preferences.language).format(words);
  const allow = async () => {
    if (!(await window.acta.browser.allow(id))) toast(t("extension.allow.failed"), "error");
  };
  const inProfiles = profiles.map((one) => ({
    ...{ label: t("extension.in", { name: profileName(t, one) }), checked: !off.includes(one.id) },
    run: () => void window.acta.browser.switchIn(id, one.id, off.includes(one.id)),
  }));
  const versionText = ready
    ? t("extension.version.ready", { version })
    : t(source === "file" ? "extension.version.file" : "extension.version", { version });
  return (
    <Setting
      label={name}
      lead={<ExtensionIcon icon={icon} />}
      hint={
        <>
          <div>{versionText}</div>
          {failed && <div>{t("extension.failed")}</div>}
          {offIn.length > 0 && <div>{t("extension.off_in", { names: list(offIn) })}</div>}
          {missing.length > 0 && <div>{t("extension.missing", { list: list(missing) })}</div>}
          {waiting && (
            <div>
              {t("extension.waiting", { version: waiting.version, access: accessText(t, waiting.access, list) })}
            </div>
          )}
        </>
      }
    >
      {waiting && works && <Button onClick={() => void allow()}>{t("extension.allow")}</Button>}
      {works && (
        <Actions
          name={name}
          actions={[
            ...(profiles.length > 1 ? [...inProfiles, "line" as const] : []),
            { label: t("extension.remove"), danger: true, run: onRemove },
          ]}
        />
      )}
    </Setting>
  );
}
