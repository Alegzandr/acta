import { ABOUT, defaultAgent } from "../../shared/providers.ts";
import { here, instancesOf, isRunning } from "../../shared/sessions.ts";
import { useApp } from "../context.ts";
import { SessionButton } from "../design/index.ts";
import { startSession, useSessions } from "../sessions.ts";
import { isAsking, vaultAsks } from "../vault/requests.ts";
import { focusView } from "../workbench/focus.ts";

/** Starts the default agent on this page, or brings back the terminal of the one that is. */
export function PageSessionButton({ page }: { page: string }) {
  const { preferences } = useApp();
  const { live, instances } = useSessions();
  const session = here(live, page);
  const own = instancesOf(instances, page);
  const inActa = own.length > 0;
  // One that has not reported yet, or runs without Acta's plugin, is only known to be open.
  const known = session?.state ?? (own.some(isRunning) ? "idle" : undefined);
  const state = isAsking(vaultAsks.use(), page) ? "waiting" : known;
  const agents = new Set(own.filter(isRunning).map(({ provider }) => provider));
  const there = session ? session.agent : agents.size === 1 ? [...agents][0] : null;
  const agent = state ? there : defaultAgent(preferences.providers);
  return (
    <SessionButton
      state={state}
      agent={agent ? ABOUT[agent].name : undefined}
      onClick={() => {
        // A session of another terminal is listed, and left alone.
        focusView(session && !inActa ? "sessions" : "terminal");
        if (!session && !inActa) void startSession(page);
      }}
    />
  );
}
