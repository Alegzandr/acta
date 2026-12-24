/**
 * The shell's state: route, history, preferences, language and theme. The look
 * comes from `design/`, whose components take data and callbacks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { translator } from "../shared/i18n/index.ts";
import type { AppInfo } from "../shared/ipc.ts";
import { isKept, type Route, sameRoute } from "../shared/route.ts";
import { FilesLayer } from "./attach/layer.tsx";
import { CaptureLayer } from "./capture/layer.tsx";
import { type AppContext, Context } from "./context.ts";
import { StringsProvider, type Toast, Toasts, TooltipLayer, type Translate } from "./design/index.ts";
import { OpenError } from "./pages/open-error.tsx";
import { Page } from "./pages/page.tsx";
import { Shell } from "./shell.tsx";
import { AddTranscriptLayer } from "./transcripts/add.tsx";
import { VaultProvider } from "./vault/provider.tsx";

const HISTORY_MAX = 50;
const TOAST_MS = 6_000;
const TOASTS_MAX = 3;

export function App({ info }: { info: AppInfo }) {
  const [preferences, setShown] = useState(info.preferences);
  const [history, setHistory] = useState({ routes: preferences.route ? [preferences.route] : [], at: 0 });
  const route = history.routes[history.at] ?? null;

  // Shown at once; the main process checks it, keeps it and answers with what it kept.
  const latest = useRef(info.preferences);
  const setPreferences = useCallback<AppContext["setPreferences"]>((change) => {
    const patch = typeof change === "function" ? change(latest.current) : change;
    latest.current = { ...latest.current, ...patch };
    setShown(latest.current);
    window.acta.setPreferences(patch);
  }, []);
  useEffect(
    () =>
      window.acta.onPreferences((kept) => {
        latest.current = kept;
        setShown(kept);
      }),
    [],
  );

  useEffect(() => {
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = dark.matches ? "dark" : "light";
      document.documentElement.lang = preferences.language;
      document.documentElement.dataset.platform = info.platform;
    };
    apply();
    dark.addEventListener("change", apply);
    return () => dark.removeEventListener("change", apply);
  }, [preferences.language, info.platform]);

  const go = useCallback(
    (next: Route) => {
      setHistory(({ routes, at }) => {
        if (sameRoute(routes[at] ?? null, next)) return { routes, at };
        const kept = [...routes.slice(0, at + 1), next].slice(-HISTORY_MAX);
        return { routes: kept, at: kept.length - 1 };
      });
      if (isKept(next)) setPreferences({ route: next });
    },
    [setPreferences],
  );
  const step = useCallback((by: -1 | 1) => {
    setHistory((h) => (h.routes[h.at + by] ? { ...h, at: h.at + by } : h));
  }, []);

  const [toasts, setToasts] = useState<(Toast & { run?: () => void })[]>([]);
  const toastId = useRef(0);
  const dropToast = useCallback((id: string) => setToasts((shown) => shown.filter((one) => one.id !== id)), []);
  const toast = useCallback<AppContext["toast"]>(
    (text, more) => {
      toastId.current++;
      const id = String(toastId.current);
      const extra = more === "error" ? { danger: true } : more && { action: more.label, run: more.run };
      setToasts((shown) => [...shown.slice(1 - TOASTS_MAX), { id, text, ...extra }]);
      setTimeout(() => dropToast(id), TOAST_MS);
    },
    [dropToast],
  );

  const context = useMemo<AppContext>(
    () => ({ info, preferences, setPreferences, t: translator(preferences.language), route, go, toast }),
    [info, preferences, setPreferences, route, go, toast],
  );
  return (
    <Context value={context}>
      <StringsProvider value={context.t as Translate}>
        {info.openError ? (
          <OpenError error={info.openError} />
        ) : (
          <VaultProvider>
            <Shell
              back={history.at > 0 ? () => step(-1) : null}
              forward={history.at < history.routes.length - 1 ? () => step(1) : null}
            >
              <Page route={route} />
            </Shell>
            <CaptureLayer />
            <FilesLayer />
            <AddTranscriptLayer />
          </VaultProvider>
        )}
        <Toasts
          toasts={toasts}
          onAction={(id) => {
            toasts.find((one) => one.id === id)?.run?.();
            dropToast(id);
          }}
        />
        <TooltipLayer />
      </StringsProvider>
    </Context>
  );
}
