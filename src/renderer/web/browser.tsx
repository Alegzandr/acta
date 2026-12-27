/** The browser that an agent drives, for the page on screen (ADR 0010). The user can use it at any time. */
import { Globe, Link, Plus, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { allows } from "../../core/browser/policy.ts";
import { MAIN_PROFILE } from "../../shared/browser-setup.ts";
import { named, type Translate } from "../../shared/i18n/index.ts";
import { ABOUT } from "../../shared/providers.ts";
import { afterClosing, type Instance } from "../../shared/sessions.ts";
import { BROWSER_POLICY, typedAddress, WEB_PER_PAGE_MAX, type WebInstance } from "../../shared/web.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, IconButton, Notice, PageState, type TabItem, TabStrip, tip } from "../design/index.ts";
import { BrowserView } from "../design/screens/browser.tsx";
import { useActiveProject } from "../places.ts";
import { useSlow } from "../repo/frame.tsx";
import { useSessions } from "../sessions.ts";
import { ownerLabel, useTitles } from "../titles.ts";
import { focusView } from "../workbench/focus.ts";
import { ViewFrame } from "../workbench/frame.tsx";
import { useInstanceKeys } from "../workbench/instance-keys.ts";
import { ExtensionButtons } from "./extensions.tsx";
import { ClearDialog, ProfileButton } from "./profiles.tsx";
import { setup } from "./setup.ts";
import { WebSlot } from "./slot.tsx";
import { openWeb, select, useOwn, web } from "./store.ts";
import "../terminal/terminal.css";
import { useSessionPage } from "../session-page.ts";

export function AgentBrowserView() {
  const { t } = useApp();
  const page = useSessionPage();
  const { own, shown } = useOwn("browser", page);
  const { unreachable } = web.use();
  const { instances: sessions } = useSessions();
  /** The profile whose data is to go. */
  const [clearing, setClearing] = useState<string | null>(null);
  const { profiles } = setup.use();
  const titles = useTitles();
  /** The number of the terminal session that opened it. */
  const sessionOf = ({ launch }: WebInstance) =>
    launch === null ? undefined : sessions.find(({ token }) => token === launch);

  const choose = (key: string) => {
    if (page) select({ kind: "browser", page }, key);
    focusView("agent_browser");
  };
  /** Closed here, until it is gone. */
  const closing = useRef<string | null>(null);
  const close = (key: string) => {
    const next = afterClosing(
      own.map(({ n }) => n),
      own.find((i) => i.key === key)?.n ?? 0,
    );
    const nextKey = own.find(({ n }) => n === next)?.key;
    if (page && nextKey && shown?.key === key) select({ kind: "browser", page }, nextKey);
    closing.current = key;
    void window.acta.web.close(key);
  };
  // Once it is gone: what had the focus in the last one goes with it.
  useEffect(() => {
    if (!closing.current || own.some(({ key }) => key === closing.current)) return;
    closing.current = null;
    focusView("agent_browser");
  }, [own]);
  const go = async (address: string) => {
    // Before a browser is made for it.
    if (!page || !allows(BROWSER_POLICY, typedAddress(address))) return false;
    const key = shown?.key ?? (await window.acta.web.open("browser", page));
    if (!key || !(await window.acta.web.go(key, address))) return false;
    // Enter in the address goes on in the page.
    setTimeout(() => window.acta.web.focus(key));
    return true;
  };
  const use = async (profile: string) => {
    if (!page) return;
    const key = shown?.key ?? (await openWeb("browser", page));
    if (key) await window.acta.browser.setProfile(key, profile);
  };
  const askClear = () => setClearing(shown?.profile ?? MAIN_PROFILE);
  const devTools = shown?.phase === "open" ? () => window.acta.web.toggleDevTools(shown.key) : undefined;
  useCommands({
    "browser.devtools": devTools && { run: devTools },
    "browser.clear": { run: askClear },
  });
  useInstanceKeys(own, shown, "agent_browser", choose);

  const full = own.length >= WEB_PER_PAGE_MAX;
  const act = (what: "back" | "forward" | "reload") => () => shown && window.acta.web[what](shown.key);
  const title = (browser: WebInstance) => {
    const session = sessionOf(browser);
    return session ? t("tool.browser_for", numbered(session)) : t("tool.browser_n", { n: browser.n });
  };
  // The one that drives it, else the one that opened it.
  const agent = shown && (shown.driver?.agent ?? sessionOf(shown)?.provider);
  const about = agent && named(agent);
  const driver = shown && driverLine(t, shown, sessionOf(shown));
  const owner = page && ownerLabel(t, page, titles(page));
  return (
    <ViewFrame
      view="agent_browser"
      items={() => [
        { label: t("browser.devtools"), disabled: !devTools, run: () => devTools?.() },
        { label: t("browser.clear"), run: askClear },
        ...(shown ? [{ label: t("tab.close"), run: () => close(shown.key) }] : []),
      ]}
      actions={
        page && (
          <IconButton
            icon={Plus}
            compact
            label={full ? t("tool.limit", { n: WEB_PER_PAGE_MAX }) : t("tool.browser_new")}
            aria-disabled={full}
            onClick={() => full || void openWeb("browser", page)}
          />
        )
      }
    >
      {unreachable && (
        <Notice icon={TriangleAlert} tone="warning">
          {t(`browser.pipe.${unreachable}`)}
        </Notice>
      )}
      {own.length > 0 && (
        <TabStrip
          label={t("view.agent_browser")}
          tabs={own.map(
            (i): TabItem => ({
              ...{ id: i.key, title: title(i), icon: Globe },
              unread: i.key !== shown?.key && (i.busy || i.handoff !== null),
            }),
          )}
          active={shown?.key ?? ""}
          onSelect={choose}
          onClose={close}
        />
      )}
      {owner && (
        <div className="t-context">
          <span className="a-truncate" {...tip(owner)}>
            {owner}
          </span>
          {driver && <span className="t-fixed">{driver}</span>}
        </div>
      )}
      {page === null ? (
        <PageState title={t("browser.idle.title")} text={t("browser.no_owner")} />
      ) : (
        <BrowserView
          key={shown?.key ?? page}
          address={shown?.address ?? ""}
          canBack={shown?.canBack ?? false}
          canForward={shown?.canForward ?? false}
          onGo={go}
          onBack={act("back")}
          onForward={act("forward")}
          onReload={act("reload")}
          more={
            <>
              {shown && <ExtensionButtons browser={shown} />}
              {profiles.length > 0 && <ProfileButton current={shown?.profile} onUse={(id) => void use(id)} />}
            </>
          }
          panel={
            shown?.panel
              ? { title: shown.panel.title, onClose: () => void window.acta.browser.closePanel(shown.key) }
              : undefined
          }
          driver={
            shown && (shown.driver || shown.stopped)
              ? {
                  stopped: shown.stopped,
                  agent: about?.agent,
                  onToggle: () => window.acta.web.stop(shown.key, !shown.stopped),
                }
              : undefined
          }
          activity={shown && activityLine(t, shown, about)}
          handoff={
            shown?.handoff
              ? { message: shown.handoff, agent: about?.agent, onDone: () => window.acta.web.done(shown.key) }
              : undefined
          }
        >
          <Page browser={shown} title={shown ? title(shown) : ""} onGo={go} />
        </BrowserView>
      )}
      {clearing && <ClearDialog profile={clearing} onClose={() => setClearing(null)} />}
    </ViewFrame>
  );
}

const numbered = ({ provider, n }: Instance) => ({ agent: ABOUT[provider].short, n });

function driverLine(t: Translate, { driver }: WebInstance, session: Instance | undefined): string | null {
  if (!driver) return null;
  if (session) return t("tool.driven_by", numbered(session));
  return driver.session
    ? t("browser.driver", { session: driver.session })
    : t("browser.driver.unnamed", named(driver.agent));
}

type Named = ReturnType<typeof named>;
function activityLine(t: Translate, { stopped, activity }: WebInstance, about: Named | undefined): string | undefined {
  if (stopped) return t(activity?.kind === "halted" ? "browser.act.halted" : "browser.stopped", about);
  return activity ? t(`browser.act.${activity.kind}`, { ...about, target: activity.target ?? "" }) : undefined;
}

type PageProps = { browser: WebInstance | undefined; title: string; onGo: (address: string) => Promise<boolean> };

function Page({ browser, title, onGo }: PageProps) {
  const { t } = useApp();
  const slow = useSlow(browser?.phase === "starting");
  if (!browser || (browser.phase === "closed" && !browser.address)) {
    return <Idle onGo={onGo} />;
  }
  const again = (
    <Button variant="primary" data-autofocus onClick={() => window.acta.web.reload(browser.key)}>
      {t("common.try_again")}
    </Button>
  );
  if (browser.phase === "refused") {
    return <PageState title={t("browser.refused.title")} text={t("browser.refused.body")} action={again} />;
  }
  if (browser.phase === "failed") return <PageState title={t("browser.failed.title")} action={again} />;
  if (browser.error) {
    const { address, error } = browser;
    return (
      <PageState
        title={t("browser.page_failed.title")}
        text={t("browser.page_failed.body", { address: hostOf(address), error })}
        action={again}
      />
    );
  }
  return (
    <>
      {slow && <p className="x-line">{t("browser.starting")}</p>}
      <WebSlot web={browser} label={title} hidden={t("browser.hidden")} />
    </>
  );
}

/** Before a first address: the links of the project, the same whatever the profile. */
function Idle({ onGo }: Pick<PageProps, "onGo">) {
  const { t, toast } = useApp();
  const project = useActiveProject();
  const links = (useQuery("records.links", null).data ?? []).filter(({ projectId }) => projectId === project);
  const open = async (url: string) => {
    if (!(await onGo(url))) toast(t("browser.address_refused"), "error");
  };
  return (
    <PageState
      title={t("browser.idle.title")}
      text={t("browser.idle.body")}
      action={
        links.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: a group of links is not a fieldset
          <div className="a-browser-links" role="group" aria-label={t("browser.links")}>
            {links.map(({ name, url }) => (
              <Button key={`${name} ${url}`} compact icon={Link} onClick={() => void open(url)}>
                <span className="a-truncate">{name}</span>
              </Button>
            ))}
          </div>
        )
      }
    />
  );
}

const hostOf = (address: string) => (URL.canParse(address) ? new URL(address).host : address);
