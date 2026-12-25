/** Settings: every section on one page, an index at its left (components-app.md 5). */
import { useEffect, useRef, useState } from "react";
import { useApp } from "../context.ts";
import { reload, useQuery } from "../data.ts";
import { LoadError, PageHead, SettingsPage as SettingsScreen } from "../design/index.ts";
import { AppearanceSettings } from "../settings/appearance.tsx";
import { BrowserSettings } from "../settings/browser.tsx";
import { AgentSettings } from "../settings/claude.tsx";
import { AboutSettings, DataSettings } from "../settings/data.tsx";
import { FolderSettings, useLostFolders } from "../settings/folders.tsx";
import { NetworkSettings } from "../settings/network.tsx";
import { ProfileSettings } from "../settings/profile.tsx";
import { SECTIONS, type Section, wanted } from "../settings/state.ts";
import { VaultSettings } from "../vault/settings.tsx";
import { VoiceSettings } from "../voice/settings.tsx";

const elementOf = (section: Section) => document.getElementById(`settings-${section}`);

const HANDS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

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
  const shown = useRef(current);
  shown.current = current;
  const profile = useQuery("people.profile", null);
  const proxy = useQuery("network.proxy", null);
  const stored = useQuery("data.stored", null);
  const asUser = useQuery("commits.asUserDefault", null);
  const vault = useQuery("vault.info", null);
  const lost = useLostFolders();
  const all = [profile, proxy, stored, asUser, vault];
  const ready = lost !== null && all.every(({ data }) => data !== undefined);

  /** The section asked for is the current one until the list is scrolled by hand: the last ones cannot reach its top. */
  const chosen = useRef(false);
  const show = (section: Section) => {
    const element = elementOf(section);
    const list = element?.parentElement;
    if (!element || !list) return;
    element.scrollIntoView({ block: "start" });
    chosen.current = true;
    setCurrent(section);
  };

  // Once everything is drawn: a section that comes later would move the others.
  const asked = wanted.use();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `show` only reads the page
  useEffect(() => {
    if (!ready || !asked) return;
    wanted.set(null);
    show(asked.section);
    if (asked.field) document.getElementById(asked.field)?.focus();
  }, [ready, asked]);

  useEffect(() => {
    const list = ready && elementOf("appearance")?.parentElement;
    if (!list) return;
    const scrolled = () => {
      if (!chosen.current) setCurrent(sectionInView(list));
    };
    list.addEventListener("scroll", scrolled, { passive: true });
    // Rows that come late scroll it too: only these are the reader's.
    const byHand = () => {
      chosen.current = false;
    };
    for (const hand of HANDS) list.addEventListener(hand, byHand, { passive: true });
    // In a low window the page scrolls and not its list, which goes back to its top: the section stays in view.
    const low = () => getComputedStyle(list).overflowY === "visible";
    let was = low();
    const resized = new ResizeObserver(() => {
      if (low() === was) return;
      was = low();
      chosen.current = true;
      elementOf(shown.current)?.scrollIntoView({ block: "start" });
    });
    resized.observe(list);
    return () => {
      list.removeEventListener("scroll", scrolled);
      for (const hand of HANDS) list.removeEventListener(hand, byHand);
      resized.disconnect();
    };
  }, [ready]);

  if (all.some(({ error }) => error)) return <LoadError onRetry={reload} />;
  if (!ready || !profile.data || !proxy.data || !stored.data) return null;
  const sections = SECTIONS.filter((section) => section !== "folders" || lost.length > 0);
  return (
    <SettingsScreen
      head={<PageHead title={t("tree.settings")} />}
      sections={sections.map((id) => ({ id, title: t(`settings.${id}`) }))}
      current={current}
      onSection={(id) => show(id as Section)}
    >
      <AppearanceSettings />
      <ProfileSettings profile={profile.data} />
      <AgentSettings asUser={asUser.data === true} />
      {lost.length > 0 && <FolderSettings lost={lost} />}
      <BrowserSettings />
      <VoiceSettings />
      <VaultSettings info={vault.data ?? null} />
      <NetworkSettings settings={proxy.data} />
      <DataSettings stored={stored.data} />
      <AboutSettings />
    </SettingsScreen>
  );
}
