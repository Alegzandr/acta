import type { BrowserExtension } from "../../shared/browser-setup.ts";
import type { Translate } from "../../shared/i18n/index.ts";

export const accessText = (
  t: Translate,
  access: BrowserExtension["access"],
  list: (words: string[]) => string,
): string => {
  if (access === "all") return t("extension.access.all");
  return access.length === 0 ? t("extension.access.none") : t("extension.access.some", { sites: list(access) });
};
