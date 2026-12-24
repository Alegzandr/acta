import { here, instancesOf, isRunning } from "../../shared/sessions.ts";
import { useApp } from "../context.ts";
import { SessionButton } from "../design/index.ts";
import { askFocus, showView, startSession, useSessions } from "../sessions.ts";

/** Starts Claude Code on this page, or brings back the terminal of the one that is. */
export function PageSessionButton({ page }: { page: string }) {
  const { setPreferences } = useApp();
  const { live, instances } = useSessions();
  const session = here(live, page);
  const own = instancesOf(instances, page);
  const inActa = own.length > 0;
  // One that has not reported yet, or runs without Acta's plugin, is only known to be open.
  const state = session?.state ?? (own.some(isRunning) ? "idle" : undefined);
  return (
    <SessionButton
      state={state}
      onClick={() => {
        setPreferences({ toolsShown: true });
        askFocus();
        // A session of another terminal is listed, and left alone.
        showView(session && !inActa ? "sessions" : "page");
        if (!session && !inActa) void startSession(page);
      }}
    />
  );
}
