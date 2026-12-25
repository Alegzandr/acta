import type { BrowserExtension } from "../../shared/browser-setup.ts";
import type { Translate } from "../../shared/i18n/index.ts";

export const accessText = (
  t: Translate,
  access: BrowserExtension["access"],
  list: (words: string[]) => string,
): string => (access === "all" ? t("extension.access.all") : t("extension.access.some", { sites: list(access) }));
