/** The database could not be opened. Nothing was changed on the disk. */
import { dateTime } from "../../shared/i18n/time.ts";
import { ABOUT, defaultAgent } from "../../shared/providers.ts";
import { useApp } from "../context.ts";
import { KeyLoss, OpenFailed } from "../design/index.ts";
import { exchangeDialog, startImport } from "../exchange/state.ts";

export function OpenError() {
  const { t, info, preferences, toast } = useApp();
  const { openError, lost, platform } = info;
  const { exchange } = window.acta;
  if (!lost) {
    return <OpenFailed onRetry={() => void exchange.retry()} onShowLog={() => void window.acta.showLog()} />;
  }
  const keychain = t(platform === "win32" ? "keychain.w" : "keychain.l");
  const body =
    openError?.code === "key_wrong"
      ? t("keyloss.body.unreadable")
      : platform === "darwin"
        ? t("keyloss.body.m")
        : t("keyloss.body", { keychain });
  const start = async (how: "startFromSnapshot" | "startEmpty") => {
    const result = await exchange[how]();
    if ("error" in result) {
      const { problem } = result.error.data;
      toast(
        problem === "busy"
          ? t("keyloss.in_use", { agent: ABOUT[defaultAgent(preferences.providers)].name })
          : t("error.save"),
        "error",
      );
    }
  };
  return (
    <KeyLoss
      {...{ body, ...lost }}
      snapshot={lost.snapshot === null ? null : dateTime(preferences.language, lost.snapshot)}
      onSnapshot={() => void start("startFromSnapshot")}
      onImport={() => void startImport()}
      onRetry={() => void exchange.retry()}
      onStartEmpty={() => void start("startEmpty")}
      onReset={() => exchangeDialog.set({ kind: "reset" })}
    />
  );
}
