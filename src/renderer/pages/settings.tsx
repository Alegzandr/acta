/** Settings: every section on one page, an index at its left (components-app.md 5). */
import { useEffect, useRef, useState } from "react";
import { useApp } from "../context.ts";
import { reload, useQuery } from "../data.ts";
import { LoadError, PageHead, SettingsPage as SettingsScreen } from "../design/index.ts";
import { AppearanceSettings } from "../settings/appearance.tsx";
import { ClaudeSettings } from "../settings/claude.tsx";
import { AboutSettings, DataSettings } from "../settings/data.tsx";
import { FolderSettings, useLostFolders } from "../settings/folders.tsx";
import { NetworkSettings } from "../settings/network.tsx";
import { ProfileSettings } from "../settings/profile.tsx";
import { SECTIONS, type Section, wanted } from "../settings/state.ts";
import { VaultSettings } from "../vault/settings.tsx";

const elementOf = (section: Section) => document.getElementById(`settings-${section}`);

/** The last one that starts in the first quarter of the list or above; the very last at the end of it. */
function sectionInView(list: HTMLElement): Section {
  const top = list.getBoundingClientRect().top + list.clientHeight / 4;
  if (list.scrollTop > 0 && list.scrollTop + list.clientHeight >= list.scrollHeight - 1) return "about";
  const reached = SECTIONS.filter((section) => (elementOf(section)?.getBoundingClientRect().top ?? top + 1) <= top);
  return reached.at(-1) ?? "appearance";
}

export function SettingsPage() {
  const { t } = useApp();
  const [current, setCurrent] = useState<Section>("appearance");
  const profile = useQuery("people.profile", null);
  const proxy = useQuery("network.proxy", null);
  const stored = useQuery("data.stored", null);
  const asUser = useQuery("commits.asUserDefault", null);
  const vault = useQuery("vault.info", null);
  const lost = useLostFolders();
  const all = [profile, proxy, stored, asUser, vault];
  const ready = lost !== null && all.every(({ data }) => data !== undefined);

  // Once everything is drawn: a section that comes later would move the others.
  const asked = wanted.use();
  useEffect(() => {
    if (!ready || !asked) return;
    wanted.set(null);
    elementOf(asked.section)?.scrollIntoView({ block: "start" });
    setCurrent(asked.section);
    if (asked.field) document.getElementById(asked.field)?.focus();
  }, [ready, asked]);

  /** After a click on the index, what was clicked, until the list is scrolled by hand. */
  const chosen = useRef(false);
  useEffect(() => {
    const list = ready && elementOf("appearance")?.parentElement;
    if (!list) return;
    const scrolled = () => {
      if (!chosen.current) setCurrent(sectionInView(list));
      chosen.current = false;
    };
    list.addEventListener("scroll", scrolled, { passive: true });
    return () => list.removeEventListener("scroll", scrolled);
  }, [ready]);

  if (all.some(({ error }) => error)) return <LoadError onRetry={reload} />;
  if (!ready || !profile.data || !proxy.data || !stored.data) return null;
  const sections = SECTIONS.filter((section) => section !== "folders" || lost.length > 0);
  return (
    <SettingsScreen
      head={<PageHead title={t("tree.settings")} />}
      sections={sections.map((id) => ({ id, title: t(`settings.${id}`) }))}
      current={current}
      onSection={(id) => {
        const section = elementOf(id as Section);
        const list = section?.parentElement;
        if (!section || !list) return;
        const before = list.scrollTop;
        section.scrollIntoView({ block: "start" });
        chosen.current = list.scrollTop !== before;
        setCurrent(id as Section);
      }}
    >
      <AppearanceSettings />
      <ProfileSettings profile={profile.data} />
      <ClaudeSettings asUser={asUser.data === true} />
      {lost.length > 0 && <FolderSettings lost={lost} />}
      <VaultSettings />
      <NetworkSettings settings={proxy.data} />
      <DataSettings stored={stored.data} />
      <AboutSettings />
    </SettingsScreen>
  );
}
