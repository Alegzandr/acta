/** What the agents ask of the vault and what they were allowed, as the main process tells it, in words. */

import { shortId } from "../../core/model.ts";
import type { VaultUse } from "../../core/vault/model.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import { ABOUT, type Provider } from "../../shared/providers.ts";
import type { Route } from "../../shared/route.ts";
import { type PageId, parsePage } from "../../shared/sessions.ts";
import type { VaultAnswer, VaultAsk, VaultAsker, VaultAsks, VaultWish } from "../../shared/vault.ts";
import type { VaultRequest } from "../design/index.ts";
import { sessionPageOf } from "../session-page.ts";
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
  if (ask.page !== null) return sessionPageOf(route) === ask.page;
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
  const short = shortTitle(title);
  return short ? t("vault.record", { id, title: short }) : id;
}
function shortTitle(title: string): string {
  const said = title
    .replace(/["“”«»]/g, "'")
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, " ")
    .trim();
  const chars = [...said];
  if (chars.length <= TITLE_SHOWN) return said;
  const kept = chars.slice(0, TITLE_SHOWN - 1).join("");
  return `${kept.trimEnd()}…`;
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
export function askText(
  t: Translate,
  ask: VaultAsk,
  who: string,
): Pick<VaultRequest, "message" | "command" | "detail"> {
  const { wish } = ask;
  // Imported or typed: it must not pass for the rest of the sentence.
  const title = shortTitle(ask.title);
  const id = shortId("vaultEntry", ask.entry);
  if (ask.late) return { message: t("vault.req.late", { who, use_phrase: phraseOf(t, wish) }) };
  if (wish.use === "sign_in") {
    const fields = wish.fields.map((field) => t(`vault.req.field.${field}`)).join(", ");
    const browser = t("tool.browser_n", { n: wish.browser });
    return {
      message: t("vault.req.sign_in", { who, site: wish.site, title, id }),
      detail: t(wish.once ? "vault.req.signin_detail_one" : "vault.req.signin_detail", { browser, fields }),
    };
  }
  if (wish.use === "http") {
    const { headers, query, body } = wish.where;
    const where = [
      ...headers.map((name) => t("vault.req.http_in_header", { name })),
      ...(query ? [t("vault.req.http_in_query")] : []),
      ...(body ? [t("vault.req.http_in_body")] : []),
    ].join(", ");
    return {
      message: t("vault.req.http", { who, host: wish.host, title, id }),
      command: wish.text,
      detail: [
        wish.certificate ? t("vault.req.http_client_cert") : t("vault.req.http_detail", { where }),
        ...(body ? [t("vault.req.http_body_warning")] : []),
        ...(ask.forSession ? [t("vault.req.http_session", { method: wish.method, host: wish.host })] : []),
      ].join(" "),
    };
  }
  const { folder, command, gives } = wish;
  const values =
    "map" in gives
      ? gives.map.map(({ variable, field }) => t("vault.req.map", { variable, field })).join(", ")
      : "database" in gives
        ? t("vault.req.run_database", { names: gives.database.join(", ") })
        : t("vault.req.run_all", { names: firstOf(gives.all), n: gives.all.length });
  const n = "map" in gives ? gives.map.length : "database" in gives ? gives.database.length : gives.all.length;
  return {
    message: t("vault.req.run", { who, title, id }),
    command,
    detail: `${t("vault.req.run_detail", { folder, values })} ${t("vault.req.run_warning", { n })}`,
  };
}
const NAMES_SHOWN = 8;
const firstOf = (names: string[]) =>
  names.slice(0, NAMES_SHOWN).join(", ") + (names.length > NAMES_SHOWN ? ` +${names.length - NAMES_SHOWN}` : "");

function phraseOf(t: Translate, wish: VaultWish): string {
  if (wish.use === "sign_in") return t("vault.use_phrase.sign_in", { site: wish.site });
  return wish.use === "http" ? t("vault.use_phrase.http", { host: wish.host }) : t("vault.use_phrase.run");
}
