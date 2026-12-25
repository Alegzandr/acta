/** What the agents ask of the vault and what they were allowed, as the main process tells it, in words. */

import { shortId } from "../../core/model.ts";
import type { VaultUse } from "../../core/vault/model.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import { ABOUT, type Provider } from "../../shared/providers.ts";
import type { Route } from "../../shared/route.ts";
import { type PageId, pageOf, parsePage } from "../../shared/sessions.ts";
import type { VaultAnswer, VaultAsk, VaultAsker, VaultAsks } from "../../shared/vault.ts";
import { store } from "../store.ts";
import { vaultCall } from "./state.ts";

export const vaultAsks = store<VaultAsks>({ asks: [], allowed: [] });
window.acta.onVaultAsks(vaultAsks.set);
void vaultCall("asks", null).then((result) => "ok" in result && vaultAsks.set(result.ok));

/** Where a request is shown: the page of its session, else the vault of all projects. */
export const pageOfAsk = ({ page }: VaultAsker): Route => {
  const owner = parsePage(page);
  return owner ? { page: owner.level, id: owner.id } : { page: "vault", id: null };
};
export function isShownOn(ask: VaultAsker, route: Route | null): boolean {
  if (ask.page !== null) return pageOf(route) === ask.page;
  return route?.page === "vault" && route.id === null;
}
/** An agent of this page, or its session `n`, waits for the person to answer. */
export const isAsking = ({ asks }: VaultAsks, page: PageId, n: number | null = null) =>
  page !== null &&
  asks.some((ask) => ask.page === page && !ask.late && (n === null || ask.instance === null || ask.instance === n));

export const answerAsk = (id: number, answer: VaultAnswer) => void vaultCall("answer", { id, answer });
export const dismissAsk = (id: number) => void vaultCall("dismiss", { id });

/** "Claude 1 on T-42 Embed the terminal", or the agent alone. */
export function whoAsks(t: Translate, asker: VaultAsker, titleOf: (page: string) => string): string {
  const { agent, page, instance } = asker;
  const session = sessionName(t, agent, instance);
  return page ? t("vault.who", { session, record: recordName(t, page, titleOf(page)) }) : session;
}
/** `T-42 “Embed the terminal”`: an agent may have written the title, which must read as one. */
export function recordName(t: Translate, id: string, title: string): string {
  const said = title
    .replace(/["“”«»]/g, "'")
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, " ")
    .trim();
  const chars = [...said];
  const short =
    chars.length > TITLE_SHOWN
      ? `${chars
          .slice(0, TITLE_SHOWN - 1)
          .join("")
          .trimEnd()}…`
      : said;
  return short ? t("vault.record", { id, title: short }) : id;
}
const TITLE_SHOWN = 60;
export const sessionName = (t: Translate, agent: Provider, n: number | null) =>
  n === null ? ABOUT[agent].name : t("tool.claude_n", { agent: ABOUT[agent].short, n });

const USE_KEYS: Record<VaultUse, Key> = {
  sign_in: "vault.use.short.sign_in",
  http: "vault.use.short.http",
  run: "vault.use.short.run",
};
export const nameOfUse = (t: Translate, use: VaultUse) => t(USE_KEYS[use]);

/** What a request says on the bar. */
export function askText(t: Translate, ask: VaultAsk, who: string): { message: string; detail?: string } {
  const { wish, title } = ask;
  if (ask.late) {
    return { message: t("vault.req.late", { who, use_phrase: t("vault.use_phrase.sign_in", { site: wish.site }) }) };
  }
  const fields = wish.fields.map((field) => t(`vault.req.field.${field}`)).join(", ");
  const browser = t("tool.browser_n", { n: wish.browser });
  return {
    message: t("vault.req.sign_in", { who, site: wish.site, title, id: shortId("vaultEntry", ask.entry) }),
    detail: t(wish.once ? "vault.req.signin_detail_one" : "vault.req.signin_detail", { browser, fields }),
  };
}
