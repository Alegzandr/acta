import { useEffect, useState } from "react";
import type { Translate } from "../../shared/i18n/index.ts";
import type { Through } from "../../shared/message.ts";

/** The computer's mail app by its name, empty when it has none; undefined until it is known. */
export function useMailApp(): string | undefined {
  const [name, setName] = useState<string>();
  useEffect(() => {
    let left = false;
    const know = (found: string) => {
      if (!left) setName(found);
    };
    window.acta.mailApp().then(know, () => know(""));
    return () => {
      left = true;
    };
  }, []);
  return name;
}

/** Linux tells the file that starts it, which is no name to show. */
export const appName = (t: Translate, through: Through, mailApp: string): string => {
  if (through === "teams") return t("message.teams");
  if (through === "outlook_web") return t("message.outlook_web");
  return mailApp && !mailApp.endsWith(".desktop") ? mailApp : t("message.mail_app");
};
