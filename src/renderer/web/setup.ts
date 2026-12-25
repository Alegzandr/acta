/** The browser's profiles and extensions as the page knows them (ADR 0025). Small: it loads with the app. */
import type { BrowserProfile, BrowserSetup, ExtensionAsk } from "../../shared/browser-setup.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { store } from "../store.ts";

export const setup = store<BrowserSetup>({ profiles: [], extensions: [], extensionsWork: true });
window.acta.browser.onChanged(setup.set);
void window.acta.browser.state().then(setup.set);

/** What pages of extensions ask, the oldest first. */
export const asks = store<ExtensionAsk[]>([]);
window.acta.browser.onAsk((ask) => asks.set([...asks.get(), ask]));

export const profileName = (t: Translate, { name }: Pick<BrowserProfile, "name">): string =>
  name ?? t("browser.profile.main");

/** `but`: the one that is being named. */
export const isTaken = (t: Translate, profiles: BrowserProfile[], name: string, but?: string): boolean =>
  profiles.some((one) => one.id !== but && profileName(t, one).toLowerCase() === name.trim().toLowerCase());
