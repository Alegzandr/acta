/**
 * A command line as a shell would split it, far enough for the git guard:
 * separators, quotes, escapes, comments and redirections are read, heredoc
 * bodies skipped (a commit message may say anything), and what `$()` and
 * backticks run is listed too, wherever they stand.
 */

/** In a word that the shell may make several of: an expansion outside quotes. */
export const SPLIT = "\u0001";

export interface Parsed {
  /** Each simple command, as its words with the quotes removed. */
  commands: string[][];
  /** The text ended inside a quote, a substitution or a heredoc. */
  incomplete: boolean;
  /** A pipe, or an input redirection other than a heredoc. */
  stdin: boolean;
  /** Those, a heredoc, or what is written to another command: `>(...)`. */
  input: boolean;
  /** A function is defined: what it holds may run later. */
  functions: boolean;
}

export function parseShell(source: string): Parsed {
  const parser = new Parser(source);
  parser.parse(false);
  return parser.result;
}

const BLANK = /[ \t]/;
const WORD_END = /[ \t\n;&|()<>]/;

class Parser {
  readonly #text: string;
  #at = 0;
  readonly result: Parsed = { commands: [], incomplete: false, stdin: false, input: false, functions: false };

  constructor(text: string) {
    this.#text = text;
  }

  #peek(ahead = 0): string {
    return this.#text[this.#at + ahead] ?? "";
  }

  #skipBlanks(): void {
    while (BLANK.test(this.#peek())) this.#at++;
  }

  /** Reads commands to the end, or to the closing `)` when nested. */
  parse(nested: boolean): void {
    let words: string[] = [];
    /** The word being read; null between words. */
    let word: string | null = null;
    let heredocs: { end: string; tabs: boolean; plain: boolean }[] = [];
    let depth = 0;
    /** The next word is where a redirection goes. */
    let target = false;
    const endWord = () => {
      if (word === null) return;
      if (!target) words.push(word);
      target = false;
      word = null;
    };
    const endCommand = () => {
      endWord();
      target = false;
      if (words.length > 0) this.result.commands.push(words);
      words = [];
    };
    const add = (text: string) => {
      word = (word ?? "") + text;
    };
    while (this.#at < this.#text.length) {
      const c = this.#peek();
      const next = this.#peek(1);
      if (c === "$" && next === "(") {
        this.#at += 2;
        this.parse(true);
        add(`${SPLIT}$()`);
        continue;
      }
      if (c === "<" && next === "<" && this.#peek(2) !== "<") {
        this.#at += 2;
        endWord();
        this.result.input = true;
        const tabs = this.#peek() === "-";
        if (tabs) this.#at++;
        this.#skipBlanks();
        const from = this.#at;
        const end = this.#word();
        heredocs.push({ end, tabs, plain: /['"\\]/.test(this.#text.slice(from, this.#at)) });
        continue;
      }
      if (c === "<" || c === ">" || (c === "&" && next === ">")) {
        if (c === "<") this.result.stdin = true;
        // The number of a file descriptor is not a word.
        if (c !== "&" && word !== null && /^\d*$/.test(word)) word = null;
        endWord();
        this.#at++;
        while (/[<>&]/.test(this.#peek())) this.#at++;
        target = true;
        if (c === "<" || this.#peek() === "(") this.result.input = true;
        continue;
      }
      this.#at++;
      switch (c) {
        case " ":
        case "\t":
        case "\r":
          endWord();
          break;
        case "\n":
          endCommand();
          for (const heredoc of heredocs) this.#skipHeredoc(heredoc);
          heredocs = [];
          break;
        case "|":
          if (next === "|") this.#at++;
          else this.result.stdin = this.result.input = true;
          endCommand();
          break;
        case ";":
        case "&":
          endCommand();
          break;
        case "(":
          depth++;
          if (words.length > 0 || word !== null) this.result.functions ||= /^\s*\)/.test(this.#text.slice(this.#at));
          endCommand();
          break;
        case ")":
          endCommand();
          if (depth === 0 && nested) return;
          depth = Math.max(0, depth - 1);
          break;
        case "\\":
          if (next !== "\n" && next !== "") add(next);
          this.#at++;
          break;
        case "$":
          if (next === "'") add(this.#ansiQuoted());
          else add(next === '"' ? c : SPLIT + c);
          break;
        case "{":
          // `{a,b}` and `{1..3}` are several words.
          add(/^[^\s{}]*(,|\.\.)/.test(this.#text.slice(this.#at, this.#at + 1000)) ? SPLIT + c : c);
          break;
        case "'": {
          const end = this.#text.indexOf("'", this.#at);
          add(this.#text.slice(this.#at, end === -1 ? undefined : end));
          this.#at = end === -1 ? this.#text.length : end + 1;
          this.result.incomplete ||= end === -1;
          break;
        }
        case '"':
          add(this.#doubleQuoted());
          break;
        case "`":
          this.#backticks();
          add(`${SPLIT}$()`);
          break;
        default:
          if (c === "#" && word === null) while (this.#peek() && this.#peek() !== "\n") this.#at++;
          else add(c);
      }
    }
    endCommand();
    this.result.incomplete ||= nested || heredocs.length > 0;
  }

  /** `$'...'`, whose escapes are left as they are: the `$` tells that the text is not what the shell will see. */
  #ansiQuoted(): string {
    const from = this.#at++;
    while (this.#peek() && this.#peek() !== "'") this.#at += this.#peek() === "\\" ? 2 : 1;
    this.result.incomplete ||= this.#peek() === "";
    return `$${this.#text.slice(from + 1, this.#at++)}`;
  }

  /** A plain word: a heredoc's end. */
  #word(): string {
    let word = "";
    while (this.#peek() && !WORD_END.test(this.#peek())) {
      const c = this.#peek();
      this.#at++;
      if (c === "'" || c === '"') {
        while (this.#peek() && this.#peek() !== c) word += this.#text[this.#at++];
        this.#at++;
      } else if (c === "\\") word += this.#text[this.#at++] ?? "";
      else word += c;
    }
    return word;
  }

  /** `plain`: its end was quoted, and nothing in it is expanded. */
  #skipHeredoc({ end, tabs, plain }: { end: string; tabs: boolean; plain: boolean }): void {
    const from = this.#at;
    while (this.#at < this.#text.length) {
      const stop = this.#text.indexOf("\n", this.#at);
      const line = this.#text.slice(this.#at, stop === -1 ? undefined : stop).replace(/\r+$/, "");
      this.#at = stop === -1 ? this.#text.length : stop + 1;
      if ((tabs ? line.replace(/^\t+/, "") : line) === end) {
        if (!plain) this.#expansions(this.#text.slice(from, stop === -1 ? undefined : stop));
        return;
      }
    }
    this.result.incomplete = true;
  }

  /** What a heredoc's body runs. */
  #expansions(body: string): void {
    if (!/\$\(|`/.test(body)) return;
    const inner = new Parser(body);
    inner.#doubleQuoted(false);
    this.result.commands.push(...inner.result.commands);
    this.result.incomplete ||= inner.result.incomplete;
  }

  /** `ends`: at the next quote, else at the end of the text. */
  #doubleQuoted(ends = true): string {
    let text = "";
    while (this.#at < this.#text.length) {
      const c = this.#text[this.#at++];
      if (c === '"' && ends) return text;
      if (c === "\\") text += this.#text[this.#at++] ?? "";
      else if (c === "$" && this.#peek() === "(") {
        this.#at++;
        this.parse(true);
        text += "$()";
      } else if (c === "`") {
        this.#backticks();
        text += "$()";
      } else text += c;
    }
    this.result.incomplete ||= ends;
    return text;
  }

  /** What stands between backticks, which do not nest. */
  #backticks(): void {
    const end = this.#text.indexOf("`", this.#at);
    const inner = parseShell(this.#text.slice(this.#at, end === -1 ? undefined : end));
    this.#at = end === -1 ? this.#text.length : end + 1;
    this.result.incomplete ||= inner.incomplete || end === -1;
    this.result.commands.push(...inner.commands);
  }
}
