/** What Acta says once as its page opens: what became of a restore, a reset or a recovery. */
import type { Notice } from "../../shared/exchange.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { dateTime } from "../../shared/i18n/time.ts";
import type { Language } from "../../shared/preferences.ts";
import { importedText } from "./model.ts";

export function noticeText(t: Translate, language: Language, notice: Notice): { text: string; failed: boolean } {
  switch (notice.kind) {
    case "restored":
      return { text: t("snapshot.restored", { datetime: dateTime(language, notice.at) }), failed: false };
    case "reset_failed":
      return { text: t("reset.failed"), failed: true };
    case "recovered":
      return { text: importedText(t, notice.imported), failed: false };
    case "recovery_failed":
      return { text: t("recovery.failed", { file: notice.keptAs }), failed: true };
  }
}
