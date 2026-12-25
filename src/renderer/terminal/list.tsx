import { SquareTerminal, X } from "lucide-react";
import type { KeyboardEvent } from "react";
import { ABOUT, onlyAgent } from "../../shared/providers.ts";
import type { Route } from "../../shared/route.ts";
import { numberAmong, type PageId, parsePage, placeOf } from "../../shared/sessions.ts";
import { useApp } from "../context.ts";
import { IconButton, Item, PageState } from "../design/index.ts";
import { SessionGlyph } from "../session-glyph.tsx";
import { select, useSessions, viewOfPage } from "../sessions.ts";
import { useTitles } from "../titles.ts";
import { isAsking, vaultAsks } from "../vault/requests.ts";
import { focusView } from "../workbench/focus.ts";
import { ViewFrame } from "../workbench/frame.tsx";
import { detail } from "./detail.ts";

const routeOf = (page: PageId): Route | null => {
  const owner = parsePage(page);
  return owner && { page: owner.level, id: owner.id };
};

export const SessionsView = () => (
  <ViewFrame view="sessions">
    <SessionList />
  </ViewFrame>
);

/** Every session on this computer, Acta's and those of other terminals, the last active first. */
function SessionList() {
  const { t, preferences, go } = useApp();
  const { live, instances } = useSessions();
  const title = useTitles();
  const requests = vaultAsks.use();
  const several = onlyAgent(preferences.providers) === null;
  if (live.length === 0) return <PageState title={t("sessions.empty")} />;

  const open = (page: PageId) => {
    const route = routeOf(page);
    if (route) go(route);
  };
  const move = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=button].a-item")];
    rows[rows.findIndex((row) => row.contains(document.activeElement)) + step]?.focus();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows move between its rows, which are buttons
    <div className="t-list" onKeyDown={move}>
      {live.map((session) => {
        const page = placeOf(session);
        const n = numberAmong(session, live);
        const instance = instances.find(({ token }) => token !== null && token === session.launch);
        const state = isAsking(requests, page, session.instance) ? "waiting" : session.state;
        const name = `${page} ${title(page)}`.trim();
        return (
          <Item
            key={session.id}
            lead={<SessionGlyph state={state} agent={session.provider} />}
            text={n === null ? name : `${name}, ${t("tool.claude_n", { agent: ABOUT[session.provider].short, n })}`}
            detail={[several && n === null && ABOUT[session.provider].name, detail(t, preferences.language, session)]
              .filter(Boolean)
              .join(", ")}
            end={t(`sessions.state.${state}`)}
            onOpen={() => open(page)}
            actions={
              instance && (
                <>
                  <IconButton
                    icon={SquareTerminal}
                    compact
                    label={t("sessions.show_terminal")}
                    onClick={() => {
                      open(page);
                      select(page, instance.key);
                      focusView(viewOfPage(page));
                    }}
                  />
                  <IconButton
                    icon={X}
                    compact
                    label={t("sessions.end")}
                    onClick={() => void window.acta.sessions.end(instance.key)}
                  />
                </>
              )
            }
          />
        );
      })}
    </div>
  );
}
