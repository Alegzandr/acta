/** The database could not be opened. Nothing was changed on the disk. */
import { useApp } from "../context.ts";
import { KeyLoss, OpenFailed } from "../design/index.ts";
import { exchangeDialog, startImport } from "../exchange/state.ts";

export function OpenError() {
  const { t, info, toast } = useApp();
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
  const startEmpty = async () => {
    const result = await exchange.startEmpty();
    if ("error" in result) toast(t("error.save"), "error");
  };
  return (
    <KeyLoss
      {...{ body, ...lost }}
      onImport={() => void startImport()}
      onRetry={() => void exchange.retry()}
      onStartEmpty={() => void startEmpty()}
      onReset={() => exchangeDialog.set({ kind: "reset" })}
    />
  );
}
