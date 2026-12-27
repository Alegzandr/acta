/**
 * What the whole page shares: preferences, language, theme, the page in front,
 * the keys and what is said at the foot of the window. The look comes from
 * `design/`, whose components take data and callbacks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { translator } from "../shared/i18n/index.ts";
import type { AppInfo } from "../shared/ipc.ts";
import { focusedPage } from "../shared/layout.ts";
import { FilesLayer } from "./attach/layer.tsx";
import { CaptureLayer } from "./capture/layer.tsx";
import { followShownTab, listenToKeys } from "./commands/use-commands.ts";
import { type AppContext, Context } from "./context.ts";
import { StringsProvider, type Toast, Toasts, TooltipLayer, type Translate } from "./design/index.ts";
import { ExchangeLayer } from "./exchange/layer.tsx";
import { noticeText } from "./exchange/notice.ts";
import { ImportsLayer } from "./imports/layer.tsx";
import { MessagesLayer } from "./messages/layer.tsx";
import { OpenError } from "./pages/open-error.tsx";
import { PaletteLayer } from "./palette/palette.tsx";
import { PickLayer } from "./pick.tsx";
import { ReadyDialog, UpdatedNotice } from "./settings/ready.tsx";
import { SetupDialog } from "./settings/setup-dialog.tsx";
import { share } from "./share.ts";
import { Shell } from "./shell.tsx";
import { keptByApp } from "./terminal/keys.ts";
import { AddTranscriptLayer } from "./transcripts/add.tsx";
import { VaultProvider } from "./vault/provider.tsx";
import { VoiceLayer } from "./voice/setup.tsx";
import { ExtensionAsk } from "./web/extensions.tsx";
import { bench, currentRoute, go } from "./workbench/bench.ts";

const TOAST_MS = 6_000;
const TOASTS_MAX = 3;

export function App({ info }: { info: AppInfo }) {
  const [preferences, setShown] = useState(info.preferences);
  const route = currentRoute(bench.use());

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
        // The bench and the window have their own: where the tabs are is no reason to draw the page again.
        const { layout, places, window } = latest.current;
        latest.current = share(latest.current, { ...kept, layout, places, window });
        setShown(latest.current);
      }),
    [],
  );

  useEffect(() => {
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = dark.matches ? "dark" : "light";
      document.documentElement.lang = preferences.language;
      document.documentElement.dataset.textSize = preferences.textSize;
      document.documentElement.dataset.platform = info.platform;
    };
    apply();
    dark.addEventListener("change", apply);
    return () => dark.removeEventListener("change", apply);
  }, [preferences.language, preferences.textSize, info.platform]);

  useEffect(() => {
    followShownTab(() => focusedPage(bench.get().layout));
    const mac = info.platform === "darwin";
    return listenToKeys({
      mac,
      linux: info.platform === "linux",
      passes: (e) => e.target instanceof Element && e.target.closest(".t-view") !== null && !keptByApp(e, mac),
    });
  }, [info.platform]);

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

  // Said by the first page only: the main process gives it once.
  useEffect(() => {
    const { notice, preferences: at } = info;
    if (!notice) return;
    const { text, failed } = noticeText(translator(at.language, at.providers), at.language, notice);
    toast(text, failed ? "error" : undefined);
  }, [info, toast]);

  const context = useMemo<AppContext>(
    () => ({
      info,
      preferences,
      setPreferences,
      t: translator(preferences.language, preferences.providers),
      route,
      go,
      toast,
    }),
    [info, preferences, setPreferences, route, toast],
  );
  return (
    <Context value={context}>
      <StringsProvider value={context.t as Translate}>
        {info.openError ? (
          <>
            <OpenError />
            <ExchangeLayer />
          </>
        ) : (
          <VaultProvider>
            <Shell />
            <PaletteLayer />
            <PickLayer />
            <CaptureLayer />
            <FilesLayer />
            <AddTranscriptLayer />
            <MessagesLayer />
            <VoiceLayer />
            <SetupDialog />
            <ExtensionAsk />
            <ReadyDialog />
            <UpdatedNotice />
            <ExchangeLayer />
            <ImportsLayer />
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
