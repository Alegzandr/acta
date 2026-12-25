/** What a call that failed says, in the person's words. */
import { useEffect, useReducer, useRef } from "react";
import type { ErrorCode } from "../../core/error.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import type { Result } from "../../shared/ipc.ts";

type Known = Partial<Record<ErrorCode, Key>>;

/** Null when it went well. `known`: what a refusal means in the field it came from. */
export function problem(t: Translate, result: Result<unknown>, known: Known = {}): string | null {
  if ("ok" in result) return null;
  const { code } = result.error;
  if (code === "from_backup") return t("vault.locked_foreign");
  if (code === "secret_damaged") return t("vault.value_damaged");
  if (code === "vault_locked") return t("vault.status.locked");
  return t((code !== "internal" && known[code]) || "error.save");
}

/** False once the component is gone: what waited for an unlock is dropped with its page. */
export function useAlive(): { readonly current: boolean } {
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

/** The seconds left until then. It draws again at each, while something on screen counts down. */
export function useSeconds(until: number): number {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(() => {
      if (Date.now() >= until) clearInterval(timer);
      tick();
    }, 1_000);
    return () => clearInterval(timer);
  }, [until]);
  return Math.max(0, Math.ceil((until - Date.now()) / 1_000));
}
