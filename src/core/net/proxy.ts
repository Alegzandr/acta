/** A proxy's address: how it is typed, shown and given to Chromium, and the hosts that go around it. */

const SCHEMES = {
  http: { rule: "http", port: 80 },
  https: { rule: "https", port: 443 },
  socks: { rule: "socks5", port: 1080 },
  socks5: { rule: "socks5", port: 1080 },
  socks5h: { rule: "socks5", port: 1080 },
  socks4: { rule: "socks4", port: 1080 },
  socks4a: { rule: "socks4", port: 1080 },
} as const;
type Rule = (typeof SCHEMES)[keyof typeof SCHEMES]["rule"];

export interface ProxyAddress {
  scheme: Rule;
  /** In lower case, an IPv6 address in its brackets. */
  host: string;
  port: number;
  username: string | null;
  password: string | null;
}

const LABEL = "[a-z0-9_-]+";
const HOST = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`);

/** `host`, `host:port`, `[v6]` or `[v6]:port`. */
function hostPort(text: string): { host: string; port: number | null } | null {
  const [, name = "", digits] = /^(\[[^\]]*\]|[^:]*)(?::(\d{1,5}))?$/.exec(text.toLowerCase()) ?? [];
  const port = digits === undefined ? null : Number(digits);
  if (port !== null && (port < 1 || port > 65_535)) return null;
  if (name.startsWith("[")) return URL.canParse(`http://${name}/`) ? { host: name, port } : null;
  const host = name.replace(/\.$/, "");
  return host.length <= 253 && HOST.test(host) ? { host, port } : null;
}

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** As a variable of the environment holds it: `host`, `host:port` or a URL, with a sign-in or not. */
export function parseProxy(text: string): ProxyAddress | null {
  const [, name = "http", rest = ""] = /^(?:([a-z0-9]+):\/\/)?(.*)$/i.exec(text.trim()) ?? [];
  const scheme = name.toLowerCase();
  if (!Object.hasOwn(SCHEMES, scheme)) return null;
  const { rule, port } = SCHEMES[scheme as keyof typeof SCHEMES];
  const authority = rest.split(/[/?#]/, 1)[0] ?? "";
  const at = authority.lastIndexOf("@");
  const found = hostPort(authority.slice(at + 1));
  if (!found) return null;
  const [username, ...password] = at < 0 ? [] : authority.slice(0, at).split(":");
  return {
    scheme: rule,
    host: found.host,
    port: found.port ?? port,
    username: username === undefined ? null : decoded(username),
    password: password.length === 0 ? null : decoded(password.join(":")),
  };
}

/** As a person types it: `host:port`, `http://host:port`, an IPv6 address in brackets with a port. No sign-in. */
export function parseTyped(text: string): ProxyAddress | null {
  const found = hostPort(
    text
      .trim()
      .replace(/^http:\/\//i, "")
      .replace(/\/$/, ""),
  );
  if (!found || found.port === null) return null;
  return { scheme: "http", host: found.host, port: found.port, username: null, password: null };
}

export const labelOf = ({ host, port }: ProxyAddress) => `${host}:${port}`;
/** Without the sign-in, ever: it goes to other programs. */
export const urlOf = (proxy: ProxyAddress) => `${proxy.scheme}://${labelOf(proxy)}`;

export const splitList = (text: string): string[] => text.split(/[,;\s]+/).filter(Boolean);

/**
 * Hosts that go around the proxy, as Chromium takes them. In Acta's own list a
 * name is that host and `*.` a whole domain; in `NO_PROXY` a name covers what
 * is under it too, as for curl.
 */
export function bypassRules(list: string[], from: "here" | "env"): string {
  const rules = list.flatMap((item) => {
    const name = item.toLowerCase().replace(/^https?:\/\//, "");
    const domain = /^\*?\.(.+)$/.exec(name)?.[1];
    if (domain) return [domain, `*.${domain}`];
    const plain = from === "env" && !name.includes("*") && !/^[\d.]+(?:[:/]\d+)?$|^\[/.test(name);
    return plain ? [name, `*.${name}`] : [name];
  });
  return [...new Set(rules)].join(",");
}

/** What of the list the programs of a terminal understand: hosts, and `.` before a whole domain. */
export const noProxyOf = (list: string[]) =>
  list
    .map((item) =>
      item
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/^\*(?=\.)/, ""),
    )
    .filter((item) => hostPort(item.replace(/^\./, "")) !== null);

/** Any `user:password@` taken out: a reason can quote a proxy's address. */
export const withoutSignIn = (reason: string) => reason.replace(/(^|\s|:\/\/)[^\s/]*@/g, "$1");
