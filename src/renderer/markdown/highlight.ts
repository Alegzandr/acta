/**
 * Code colours by role, in the way of Monokai; the design's tokens hold the
 * colours. highlight.js and each language load when a block first needs them.
 */
import type { Emitter, HLJSApi, LanguageFn } from "highlight.js";

export type Role = "keyword" | "string" | "constant" | "function" | "type" | "parameter" | "comment";
export interface Run {
  from: number;
  to: number;
  role: Role;
}

/** A code over any of these draws plain. */
export interface Limits {
  lines: number;
  length: number;
  line: number;
  ms: number;
}
/** For a block of a page, read where the page is drawn. */
const BLOCK: Limits = { lines: 2_000, length: 200_000, line: 8 * 1024, ms: 300 };

/** Names a fence may give, and the module that reads it, with the languages it embeds. */
const LANGUAGES: [names: string, load: () => Promise<{ default: LanguageFn }>, embeds?: string[]][] = [
  ["awk gawk", () => import("highlight.js/lib/languages/awk")],
  ["bash sh zsh shellscript", () => import("highlight.js/lib/languages/bash")],
  ["c h", () => import("highlight.js/lib/languages/c")],
  ["clojure clj edn", () => import("highlight.js/lib/languages/clojure")],
  ["cmake", () => import("highlight.js/lib/languages/cmake")],
  ["cpp c++ cc cxx hpp hh", () => import("highlight.js/lib/languages/cpp")],
  ["csharp cs c#", () => import("highlight.js/lib/languages/csharp")],
  ["css", () => import("highlight.js/lib/languages/css")],
  ["dart", () => import("highlight.js/lib/languages/dart")],
  ["dockerfile docker", () => import("highlight.js/lib/languages/dockerfile"), ["bash"]],
  ["dos bat cmd batch", () => import("highlight.js/lib/languages/dos")],
  ["elixir ex exs", () => import("highlight.js/lib/languages/elixir")],
  ["erlang erl", () => import("highlight.js/lib/languages/erlang")],
  ["fsharp fs f#", () => import("highlight.js/lib/languages/fsharp")],
  ["go golang", () => import("highlight.js/lib/languages/go")],
  ["graphql gql", () => import("highlight.js/lib/languages/graphql")],
  ["groovy gradle", () => import("highlight.js/lib/languages/groovy")],
  ["haskell hs", () => import("highlight.js/lib/languages/haskell")],
  ["http", () => import("highlight.js/lib/languages/http")],
  ["ini toml conf cfg", () => import("highlight.js/lib/languages/ini")],
  ["java", () => import("highlight.js/lib/languages/java")],
  ["javascript js jsx mjs cjs", () => import("highlight.js/lib/languages/javascript"), ["html"]],
  ["json jsonc json5 jsonl", () => import("highlight.js/lib/languages/json")],
  ["julia jl", () => import("highlight.js/lib/languages/julia")],
  ["kotlin kt kts", () => import("highlight.js/lib/languages/kotlin")],
  ["latex tex", () => import("highlight.js/lib/languages/latex")],
  ["less", () => import("highlight.js/lib/languages/less")],
  ["lua", () => import("highlight.js/lib/languages/lua")],
  ["makefile make mk", () => import("highlight.js/lib/languages/makefile")],
  ["markdown md mdx", () => import("highlight.js/lib/languages/markdown")],
  ["nginx", () => import("highlight.js/lib/languages/nginx")],
  ["nix", () => import("highlight.js/lib/languages/nix")],
  ["objectivec objc mm", () => import("highlight.js/lib/languages/objectivec")],
  ["ocaml ml", () => import("highlight.js/lib/languages/ocaml")],
  ["perl pl pm", () => import("highlight.js/lib/languages/perl")],
  ["php", () => import("highlight.js/lib/languages/php")],
  ["powershell ps ps1 pwsh psm1", () => import("highlight.js/lib/languages/powershell")],
  ["properties env dotenv", () => import("highlight.js/lib/languages/properties")],
  ["protobuf proto", () => import("highlight.js/lib/languages/protobuf")],
  ["python py python3", () => import("highlight.js/lib/languages/python")],
  ["r", () => import("highlight.js/lib/languages/r")],
  ["ruby rb", () => import("highlight.js/lib/languages/ruby")],
  ["rust rs", () => import("highlight.js/lib/languages/rust")],
  ["scala", () => import("highlight.js/lib/languages/scala")],
  ["scss sass", () => import("highlight.js/lib/languages/scss")],
  ["shell console shellsession", () => import("highlight.js/lib/languages/shell"), ["bash"]],
  ["sql", () => import("highlight.js/lib/languages/sql")],
  ["swift", () => import("highlight.js/lib/languages/swift")],
  ["typescript ts tsx mts cts", () => import("highlight.js/lib/languages/typescript"), ["html"]],
  ["vbnet vb", () => import("highlight.js/lib/languages/vbnet")],
  ["vim", () => import("highlight.js/lib/languages/vim")],
  ["html xml svg xhtml xsl plist vue svelte", () => import("highlight.js/lib/languages/xml"), ["css", "javascript"]],
  ["yaml yml", () => import("highlight.js/lib/languages/yaml")],
];

/** The language an info string names: its first word, `null` for none and for those drawn plain. */
export function languageOf(info: string | null | undefined): string | null {
  const word = info?.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return /^(|text|plaintext|plain|txt|mermaid|math)$/.test(word) ? null : word;
}

/** Files whose ending does not say what they are, or says it in a way no fence does. */
const NAMES = new Map(
  Object.entries({
    ...{ dockerfile: "docker", containerfile: "docker", makefile: "make", gnumakefile: "make" },
    ...{ jenkinsfile: "groovy", gemfile: "ruby", rakefile: "ruby", "cmakelists.txt": "cmake", "nginx.conf": "nginx" },
    ...{ ".bashrc": "bash", ".bash_profile": "bash", ".profile": "bash", ".zshrc": "bash", ".env": "env" },
    ...{ ".editorconfig": "ini", ".gitconfig": "ini", ".gitmodules": "ini", ".npmrc": "ini" },
    ...{ "cargo.lock": "toml", "poetry.lock": "toml", "uv.lock": "toml", ".prettierrc": "json", ".babelrc": "json" },
  }),
);
const ENDINGS = new Map(
  Object.entries({
    ...{ htm: "html", csproj: "xml", vbproj: "xml", fsproj: "xml", props: "xml", targets: "xml", config: "xml" },
    ...{ resx: "xml", xaml: "xml", nuspec: "xml", xsd: "xml", wsdl: "xml", cshtml: "xml", razor: "xml" },
    ...{ psd1: "powershell", gemspec: "ruby", rake: "ruby", pyi: "python", pyw: "python", ipynb: "json" },
    ...{ geojson: "json", webmanifest: "json", cmake: "cmake", ino: "cpp", hxx: "cpp", csx: "cs", kts: "kotlin" },
  }),
);

/** The language of a file, by its name; `null` for one that draws plain. */
export function languageOfFile(path: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  // `Dockerfile.dev`, `.env.local`.
  const known = NAMES.get(name) ?? /^(dockerfile|\.env)\./.exec(name)?.[1];
  if (known) return NAMES.get(known) ?? known;
  const ending = /\.([^.]+)$/.exec(name)?.[1];
  const language = languageOf(ending && (ENDINGS.get(ending) ?? ending));
  return language !== null && (isDiff(language) || entryOf(language)) ? language : null;
}

/** Tabs to spaces, stopping every 4 columns. */
export function expandTabs(code: string): string {
  if (!code.includes("\t")) return code;
  return code.replace(/[^\n]*\t[^\n]*/g, (line) => {
    let out = "";
    let column = 0;
    for (const c of line) {
      const add = c === "\t" ? " ".repeat(4 - (column % 4)) : c;
      out += add;
      column += c === "\t" ? add.length : 1;
    }
    return out;
  });
}

/** The coloured runs of `code`, in order and apart; none when it draws plain. One at a time. */
export async function highlight(code: string, language: string, limits = BLOCK): Promise<Run[]> {
  if (code.length > limits.length) return [];
  const lines = code.split("\n");
  if (lines.length > limits.lines || lines.some((line) => line.length > limits.line)) return [];
  if (isDiff(language)) return diff(lines);
  const name = await load(language);
  if (!name) return [];
  const hljs = await core();
  deadline = performance.now() + limits.ms;
  // A failure, running out of time included, comes back in the result.
  const { _emitter, errorRaised } = hljs.highlight(code, { language: name, ignoreIllegals: true });
  return _emitter instanceof Roles && !errorRaised ? _emitter.runs : [];
}

/** Writes `code` in `element`, coloured. */
export function paint(element: HTMLElement, code: string, coloured: Run[]): void {
  const nodes: (Node | string)[] = [];
  let at = 0;
  for (const { from, to, role } of coloured) {
    if (from > at) nodes.push(code.slice(at, from));
    const span = document.createElement("span");
    span.dataset.k = role;
    span.textContent = code.slice(from, to);
    nodes.push(span);
    at = to;
  }
  nodes.push(code.slice(at));
  element.replaceChildren(...nodes);
}

const isDiff = (language: string) => language === "diff" || language === "patch";

function diff(lines: string[]): Run[] {
  const found: Run[] = [];
  let from = 0;
  for (const line of lines) {
    const role = line.startsWith("@@") ? "comment" : /^(\+\+\+|---)/.test(line) ? null : DIFF[line[0] ?? ""];
    if (role) found.push({ from, to: from + line.length, role });
    from += line.length + 1;
  }
  return found;
}
const DIFF: Record<string, Role> = { "+": "function", "-": "keyword" };

/** The innermost scope named here decides. */
const ROLES: Record<string, Role> = {
  comment: "comment",
  quote: "comment",
  string: "string",
  regexp: "string",
  link: "string",
  code: "string",
  "char.escape": "constant",
  number: "constant",
  literal: "constant",
  symbol: "constant",
  bullet: "constant",
  "variable.constant": "constant",
  keyword: "keyword",
  operator: "keyword",
  meta: "keyword",
  name: "keyword",
  "selector-tag": "keyword",
  title: "function",
  section: "function",
  attr: "function",
  attribute: "function",
  "selector-class": "function",
  "selector-id": "function",
  type: "type",
  built_in: "type",
  params: "parameter",
};
const roleOf = (scope: string): Role | undefined => ROLES[scope] ?? ROLES[scope.split(".")[0] ?? ""];

let deadline = 0;

/** Keeps the roles where highlight.js would build HTML. */
class Roles implements Emitter {
  readonly runs: Run[] = [];
  private at = 0;
  private readonly scopes: (Role | undefined)[] = [];

  addText(text: string): void {
    if (performance.now() > deadline) throw new Error("too slow");
    const role = this.role();
    const from = this.at;
    this.at += text.length;
    // White space has no colour: the runs stay few.
    if (role && text.trim()) this.push(from, this.at, role);
  }
  startScope(scope: string): void {
    this.scopes.push(roleOf(scope));
  }
  endScope(): void {
    this.scopes.pop();
  }
  openNode(scope: string): void {
    this.startScope(scope);
  }
  closeNode(): void {
    this.endScope();
  }
  __addSublanguage(inner: Roles): void {
    for (const { from, to, role } of inner.runs) this.push(this.at + from, this.at + to, role);
    this.at += inner.at;
  }
  finalize(): void {}
  toHTML(): string {
    return "";
  }

  private role(): Role | undefined {
    return this.scopes.findLast((scope) => scope !== undefined);
  }
  private push(from: number, to: number, role: Role): void {
    const last = this.runs.at(-1);
    if (last && last.to === from && last.role === role) last.to = to;
    else this.runs.push({ from, to, role });
  }
}

let hljs: Promise<HLJSApi> | null = null;
function core(): Promise<HLJSApi> {
  hljs ??= import("highlight.js/lib/core").then(({ default: api }) => {
    api.configure({ __emitter: Roles as never });
    return api;
  });
  return hljs;
}

const entryOf = (language: string) => LANGUAGES.find(([names]) => names.split(" ").includes(language));

const loaded = new Map<string, Promise<unknown>>();
/** Loads what reads `language`; its registered name, `null` when nothing does. */
async function load(language: string): Promise<string | null> {
  const entry = entryOf(language);
  if (!entry) return null;
  const [names, module, embeds = []] = entry;
  const [name = language, ...aliases] = names.split(" ");
  let ready = loaded.get(name);
  if (!ready) {
    ready = Promise.all([core(), module()]).then(([api, { default: read }]) => {
      // highlight.js itself calls HTML "xml" where one language holds another.
      api.registerLanguage(name === "html" ? "xml" : name, read);
      if (name === "html") aliases.push("html");
      if (aliases.length > 0) api.registerAliases(aliases, { languageName: name === "html" ? "xml" : name });
    });
    loaded.set(name, ready);
    for (const embedded of embeds) await load(embedded);
  }
  await ready;
  return name;
}
