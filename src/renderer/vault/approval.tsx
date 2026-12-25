/** What an agent asks of the vault, under the page it works on (ADR 0018, 5). It never takes the focus by itself. */
import { type RefObject, useEffect, useRef, useState } from "react";
import type { Route } from "../../shared/route.ts";
import type { VaultAsk } from "../../shared/vault.ts";
import { type CommandHandlers, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { ApprovalBar } from "../design/index.ts";
import { store } from "../store.ts";
import { useTitles } from "../titles.ts";
import { useVaultDoor } from "./provider.tsx";
import { answerAsk, askText, dismissAsk, isShownOn, pageOfAsk, vaultAsks, whoAsks } from "./requests.ts";
import { useSeconds } from "./results.ts";
import { useVault } from "./state.ts";

/** The request whose bar "Show vault request" was asked to reach, once it is drawn. */
const wanted = store<number | null>(null);

/** The oldest that waits on this page, else the one that nobody answered. */
export function PageRequest({ route }: { route: Route | null }) {
  const { asks } = vaultAsks.use();
  const here = asks.filter((ask) => isShownOn(ask, route));
  const waiting = here.filter(({ late }) => !late);
  const [ask = here[0]] = waiting;
  return ask ? <Request ask={ask} more={Math.max(0, waiting.length - 1)} /> : null;
}

function Request({ ask, more }: { ask: VaultAsk; more: number }) {
  const { t } = useApp();
  const door = useVaultDoor();
  const { unlocked } = useVault();
  const titleOf = useTitles();
  const box = useRef<HTMLDivElement>(null);
  useWanted(ask.id, box);
  const { id, late, forSession } = ask;
  const [read, setRead] = useState<number | null>(null);
  const canAllow = unlocked && !late && read === id;
  const allow = () => answerAsk(id, "allow");
  const allowSession = () => answerAsk(id, "allow_session");
  const deny = () => answerAsk(id, "deny");
  // The one in sight, before the oldest of them all.
  const answers: CommandHandlers = late ? {} : { "vault.request_deny": { run: deny } };
  if (canAllow) answers["vault.request_allow"] = { run: allow };
  if (canAllow && forSession) answers["vault.request_allow_session"] = { run: allowSession };
  useCommands(answers);
  const left = useSeconds(ask.until);
  return (
    <div className="w-request" ref={box}>
      <ApprovalBar
        request={{
          ...askText(t, ask, whoAsks(t, ask, titleOf)),
          ...{ id: String(id), state: late ? "late" : unlocked ? "waiting" : "locked", more },
          left: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`,
        }}
        onAllow={allow}
        onRead={() => setRead(id)}
        onAllowSession={forSession ? allowSession : undefined}
        onDeny={deny}
        onUnlock={() => door.unlock()}
        onDismiss={() => dismissAsk(id)}
      />
    </div>
  );
}

function useWanted(id: number, box: RefObject<HTMLElement | null>): void {
  const asked = wanted.use();
  useEffect(() => {
    if (asked !== id) return;
    wanted.set(null);
    // On the text of the request, not on an answer to it.
    const bar = box.current?.querySelector<HTMLElement>(".a-approval");
    bar?.setAttribute("tabindex", "-1");
    bar?.focus();
  }, [asked, id, box]);
}

/** The commands that hold wherever the request is. */
export function useRequestCommands(): CommandHandlers {
  const { go } = useApp();
  const { asks } = vaultAsks.use();
  const ask = asks.find(({ late }) => !late);
  if (!ask) return {};
  return {
    "vault.request_show": { run: () => showAsk(ask, go) },
    "vault.request_deny": { run: () => answerAsk(ask.id, "deny") },
  };
}

export function showAsk(ask: VaultAsk, go: (route: Route) => void): void {
  go(pageOfAsk(ask));
  wanted.set(ask.id);
}
