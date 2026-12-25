/** The browser that an agent drives, for the page on screen (ADR 0010). The user can use it at any time. */
import { Globe, Plus, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { allows } from "../../core/browser/policy.ts";
import { named, type Translate } from "../../shared/i18n/index.ts";
import { ABOUT } from "../../shared/providers.ts";
import { afterClosing, type Instance } from "../../shared/sessions.ts";
import { BROWSER_POLICY, typedAddress, WEB_PER_PAGE_MAX, type WebInstance } from "../../shared/web.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Button, Confirm, IconButton, Notice, PageState, type TabItem, TabStrip, tip } from "../design/index.ts";
import { BrowserView } from "../design/screens/browser.tsx";
import { useSlow } from "../repo/frame.tsx";
import { useSessions } from "../sessions.ts";
import { ownerLabel, useTitles } from "../titles.ts";
import { focusView } from "../workbench/focus.ts";
import { ViewFrame } from "../workbench/frame.tsx";
import { useInstanceKeys } from "../workbench/instance-keys.ts";
import { WebSlot } from "./slot.tsx";
import { openWeb, select, useOwn, web } from "./store.ts";
import "../terminal/terminal.css";
import { useSessionPage } from "../session-page.ts";

export function AgentBrowserView() {
  const { t, toast } = useApp();
  const page = useSessionPage();
  const { own, shown } = useOwn("browser", page);
  const { unreachable } = web.use();
  const { instances: sessions } = useSessions();
  const [asked, setAsked] = useState(false);
  const titles = useTitles();
  /** The number of the terminal session that opened it. */
  const sessionOf = ({ launch }: WebInstance) =>
    launch === null ? undefined : sessions.find(({ token }) => token === launch);

  const choose = (key: string) => {
    if (page) select({ kind: "browser", page }, key);
    focusView("agent_browser");
  };
  const close = (key: string) => {
    const next = afterClosing(
      own.map(({ n }) => n),
      own.find((i) => i.key === key)?.n ?? 0,
    );
    const nextKey = own.find(({ n }) => n === next)?.key;
    focusView("agent_browser");
    if (page && nextKey && shown?.key === key) select({ kind: "browser", page }, nextKey);
    void window.acta.web.close(key);
  };
  const go = async (address: string) => {
    // Before a browser is made for it.
    if (!page || !allows(BROWSER_POLICY, typedAddress(address))) return false;
    const key = shown?.key ?? (await window.acta.web.open("browser", page));
    if (!key || !(await window.acta.web.go(key, address))) return false;
    // Enter in the address goes on in the page.
    setTimeout(() => window.acta.web.focus(key));
    return true;
  };
  const clear = async () => {
    setAsked(false);
    if (!(await window.acta.web.clear("browser"))) toast(t("browser.clear_failed"), "error");
  };
  const devTools = shown?.phase === "open" ? () => window.acta.web.toggleDevTools(shown.key) : undefined;
  useCommands({
    "browser.devtools": devTools && { run: devTools },
    "browser.clear": { run: () => setAsked(true) },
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
        { label: t("browser.clear"), run: () => setAsked(true) },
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
      {own.length > 1 && (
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
          <Page browser={shown} title={shown ? title(shown) : ""} />
        </BrowserView>
      )}
      {asked && (
        <Confirm
          title={t("browser.clear.title")}
          text={t("browser.clear.body")}
          confirmLabel={t("browser.clear.confirm")}
          cancelLabel={t("common.cancel")}
          danger
          onConfirm={() => void clear()}
          onClose={() => setAsked(false)}
        />
      )}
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

function Page({ browser, title }: { browser: WebInstance | undefined; title: string }) {
  const { t } = useApp();
  const slow = useSlow(browser?.phase === "starting");
  if (!browser || (browser.phase === "closed" && !browser.address)) {
    return <PageState title={t("browser.idle.title")} text={t("browser.idle.body")} />;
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

const hostOf = (address: string) => (URL.canParse(address) ? new URL(address).host : address);
