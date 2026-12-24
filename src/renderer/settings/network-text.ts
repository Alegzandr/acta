/** The sentences about the network (ADR 0019). */

import type { Translate } from "../../shared/i18n/index.ts";
import type { NetworkFailure, NetworkRoute, ProxySettings } from "../../shared/network.ts";

/** `inSettings`: the proxy is set just above. Elsewhere, the sentence names where. */
export function failureText(t: Translate, failure: NetworkFailure, inSettings: boolean): string {
  const { why, ...args } = failure;
  if (why === "ntlm" && !inSettings) return t("net.err.ntlm_elsewhere", { settings: t("settings.network.link") });
  return t(`net.err.${why}`, args);
}

/** One sentence: where Acta's requests go now. */
export function routeText(t: Translate, { mode, address }: ProxySettings, { proxy, source }: NetworkRoute): string {
  if (mode === "manual" && !address) return t("settings.proxy.no_address");
  if (!proxy) return t("settings.proxy.direct");
  const from =
    source.from === "env"
      ? t("settings.proxy.from_env", { variable: source.variable })
      : t(`settings.proxy.from_${source.from}`);
  return t("settings.proxy.through", { proxy, source: from });
}
