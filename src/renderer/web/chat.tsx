/** The chat of an agent's provider in a view, for the page on screen (ADR 0009, 0023). Acta never reads what it shows. */
import { ExternalLink, Info, MessageCircle, Plus, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { ABOUT, defaultAgent, type Provider } from "../../shared/providers.ts";
import { afterClosing } from "../../shared/sessions.ts";
import { chatOf, inPanel, WEB_PER_PAGE_MAX, type WebInstance } from "../../shared/web.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Button, Confirm, IconButton, Notice, PageState, type TabItem, TabStrip, tip } from "../design/index.ts";
import { useSlow } from "../repo/frame.tsx";
import { ownerLabel, useTitles } from "../titles.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { focusView } from "../workbench/focus.ts";
import { ViewFrame } from "../workbench/frame.tsx";
import { useInstanceKeys } from "../workbench/instance-keys.ts";
import { WebSlot } from "./slot.tsx";
import { openWeb, select, useOwn } from "./store.ts";
import "../terminal/terminal.css";
import { useSessionPage } from "../session-page.ts";

const OFFLINE = /INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NAME_RESOLUTION|CONNECTION_|TIMED_OUT|UNREACHABLE|PROXY/;

/** Pages whose chat was opened, or closed, since Acta started: it does not open by itself again there. */
const met = new Set<string>();

export function ChatView() {
  const { t, preferences, setPreferences, toast } = useApp();
  const { chatStarted, chatHelpRead, providers } = preferences;
  const panels = providers.filter(inPanel);
  const [first] = panels;
  const [menu, openMenu] = useMenu();
  const page = useSessionPage();
  const { own, shown } = useOwn("chat", page);
  const [asked, setAsked] = useState(false);
  const [help, setHelp] = useState(false);
  const titles = useTitles();
  const outside = (agent?: Provider) => void window.acta.web.outside(shown?.key ?? null, agent);

  // The user agreed to it once: from then on the chat of a page opens with it.
  const opens =
    page !== null && chatStarted && panels.length === 1 && providers.length === 1 && !shown && !met.has(page);
  useEffect(() => {
    if (!page) return;
    if (opens) void window.acta.web.open("chat", page);
    if (shown) met.add(page);
  }, [page, opens, shown]);

  const start = async (agent?: Provider) => {
    if (!page || !(await openWeb("chat", page, agent))) return;
    setPreferences({ chatStarted: true });
  };
  const choose = (key: string) => {
    if (page) select({ kind: "chat", page }, key);
    focusView("chat");
  };
  const close = (key: string) => {
    const next = afterClosing(
      own.map(({ n }) => n),
      own.find((i) => i.key === key)?.n ?? 0,
    );
    const nextKey = own.find(({ n }) => n === next)?.key;
    focusView("chat");
    if (page && nextKey && shown?.key === key) select({ kind: "chat", page }, nextKey);
    void window.acta.web.close(key);
  };
  const signOut = async () => {
    setAsked(false);
    setPreferences({ chatStarted: false });
    if (!(await window.acta.web.clear("chat"))) toast(t("chat.clear_failed"), "error");
  };
  useCommands({ "chat.sign_out": { run: () => setAsked(true) } });
  useInstanceKeys(own, shown, "chat", choose);

  /** Another one beside: of the only agent that can, else of the one chosen. */
  const add = (anchor: HTMLElement) => {
    if (!page) return;
    if (panels.length < 2) return void openWeb("chat", page, first);
    const entries = panels.map((agent) => ({
      ...{ label: ABOUT[agent].who, icon: MessageCircle, run: () => void openWeb("chat", page, agent) },
    }));
    openMenu(anchor, t("tool.chat_new"), entries);
  };
  const about = chatOf(shown?.site ?? defaultAgent(providers));
  const full = own.length >= WEB_PER_PAGE_MAX;
  const isLive = shown?.phase === "open" && !shown.error;
  return (
    <ViewFrame
      view="chat"
      loading={opens || shown?.phase === "starting"}
      items={() => [
        { label: t("chat.help"), disabled: !isLive, run: () => setHelp(true) },
        { label: t("chat.signout"), run: () => setAsked(true) },
        ...(shown ? [{ label: t("tab.close"), run: () => close(shown.key) }] : []),
      ]}
      actions={
        page && (
          <>
            {shown && (
              <IconButton
                icon={Plus}
                compact
                label={full ? t("tool.limit", { n: WEB_PER_PAGE_MAX }) : t("tool.chat_new")}
                aria-disabled={full}
                onClick={(e) => full || add(e.currentTarget)}
                {...(panels.length > 1 && { "aria-haspopup": "menu" })}
              />
            )}
            <IconButton icon={ExternalLink} compact label={t("chat.open_browser")} onClick={() => outside()} />
            {shown && (
              <IconButton
                icon={RotateCw}
                compact
                label={t("chat.reload")}
                onClick={() => window.acta.web.reload(shown.key)}
              />
            )}
          </>
        )
      }
    >
      {menu}
      {own.length > 1 && (
        <TabStrip
          label={t("chat.title")}
          tabs={own.map(
            ({ key, n, site }): TabItem => ({
              id: key,
              title: providers.length > 1 && site ? `${ABOUT[site].who} ${n}` : t("tool.chat_n", { n }),
              icon: MessageCircle,
            }),
          )}
          active={shown?.key ?? ""}
          onSelect={choose}
          onClose={close}
        />
      )}
      {page && (
        <div className="t-context">
          <span className="a-truncate" {...tip(ownerLabel(t, page, titles(page)))}>
            {ownerLabel(t, page, titles(page))}
          </span>
        </div>
      )}
      {isLive && (help || !chatHelpRead) && (
        <Notice
          icon={Info}
          actions={
            <Button
              compact
              onClick={() => {
                setHelp(false);
                setPreferences({ chatHelpRead: true });
              }}
            >
              {t("common.got_it")}
            </Button>
          }
        >
          {t(shown?.site === "codex" ? "chat.signin_codex" : "chat.signin")}
        </Notice>
      )}
      {shown?.leaving && (
        <Notice
          icon={ExternalLink}
          actions={
            <>
              <Button compact onClick={() => window.acta.web.answer(shown.key, shown.leaving ?? "", true)}>
                {t("chat.open_browser")}
              </Button>
              <Button
                compact
                variant="ghost"
                onClick={() => window.acta.web.answer(shown.key, shown.leaving ?? "", false)}
              >
                {t("common.dismiss")}
              </Button>
            </>
          }
        >
          {t("chat.leaving", { site: new URL(shown.leaving).host })}
        </Notice>
      )}
      {page === null ? (
        <PageState title={t("chat.title")} text={t("chat.no_owner")} />
      ) : shown ? (
        <Chat key={shown.key} chat={shown} onOutside={() => outside()} />
      ) : (
        !opens && (
          <PageState
            title={t("chat.start.title", about)}
            text={t(first || providers.length > 1 ? "chat.start.body" : "chat.start.outside", about)}
            action={
              <span className="x-actions">
                {panels.map((agent) => (
                  <Button
                    key={agent}
                    variant={agent === first ? "primary" : "secondary"}
                    data-autofocus={agent === first || undefined}
                    onClick={() => void start(agent)}
                    {...tip(t("chat.start.memory"))}
                  >
                    {t("chat.start.here", chatOf(agent))}
                  </Button>
                ))}
                {providers.length === 1 ? (
                  <Button variant="ghost" onClick={() => outside()}>
                    {t("chat.start.browser")}
                  </Button>
                ) : (
                  providers
                    .filter((agent) => !inPanel(agent))
                    .map((agent) => (
                      <Button key={agent} variant="ghost" onClick={() => outside(agent)}>
                        {t("chat.browser_of", chatOf(agent))}
                      </Button>
                    ))
                )}
              </span>
            }
          />
        )
      )}
      {asked && (
        <Confirm
          title={t("chat.signout.title")}
          text={t("chat.signout.body", about)}
          confirmLabel={t("chat.signout.confirm")}
          cancelLabel={t("common.cancel")}
          danger
          onConfirm={() => void signOut()}
          onClose={() => setAsked(false)}
        />
      )}
    </ViewFrame>
  );
}

function Chat({ chat, onOutside }: { chat: WebInstance; onOutside: () => void }) {
  const { t } = useApp();
  const about = chatOf(chat.site ?? "claude");
  const slow = useSlow(chat.phase === "starting" || chat.phase === "closed");
  if (chat.phase === "failed" || chat.error) {
    return (
      <PageState
        title={t("chat.failed.title", about)}
        text={chat.error && OFFLINE.test(chat.error) ? t("chat.failed.offline") : undefined}
        action={
          <span className="x-actions">
            <Button variant="primary" data-autofocus onClick={() => window.acta.web.reload(chat.key)}>
              {t("common.try_again")}
            </Button>
            <Button variant="ghost" onClick={onOutside}>
              {t("chat.browser_of", about)}
            </Button>
          </span>
        }
      />
    );
  }
  return (
    <div className="x-chat">
      {slow && <p className="x-line">{t("chat.starting", about)}</p>}
      <WebSlot web={chat} label={t("chat.title")} hidden={t("chat.hidden")} />
    </div>
  );
}
