/**
 * A command line as a shell would split it, far enough for the git guard:
 * separators, quotes, escapes, comments and redirections are read, heredoc
 * bodies skipped (a commit message may say anything), and what `$()` and
 * backticks run is listed too.
 */

export interface Parsed {
  /** Each simple command, as its words with the quotes removed. */
  commands: string[][];
  /** The text ended inside a quote, a substitution or a heredoc. */
  incomplete: boolean;
  /** A pipe, or an input redirection other than a heredoc. */
  stdin: boolean;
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
  readonly result: Parsed = { commands: [], incomplete: false, stdin: false };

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
    let heredocs: { end: string; tabs: boolean }[] = [];
    let depth = 0;
    const endWord = () => {
      if (word !== null) words.push(word);
      word = null;
    };
    const endCommand = () => {
      endWord();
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
        add("$()");
        continue;
      }
      if (c === "<" && next === "<" && this.#peek(2) !== "<") {
        this.#at += 2;
        endWord();
        const tabs = this.#peek() === "-";
        if (tabs) this.#at++;
        this.#skipBlanks();
        heredocs.push({ end: this.#word(), tabs });
        continue;
      }
      if (c === "<" || c === ">" || (c === "&" && next === ">")) {
        if (c === "<") this.result.stdin = true;
        // The number of a file descriptor is not a word.
        if (c !== "&" && word !== null && /^\d*$/.test(word)) word = null;
        endWord();
        this.#redirection();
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
          else this.result.stdin = true;
          endCommand();
          break;
        case ";":
        case "&":
          endCommand();
          break;
        case "(":
          depth++;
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
          add("$()");
          break;
        default:
          if (c === "#" && word === null) while (this.#peek() && this.#peek() !== "\n") this.#at++;
          else add(c);
      }
    }
    endCommand();
    this.result.incomplete ||= nested || heredocs.length > 0;
  }

  /** The operator and its target. */
  #redirection(): void {
    this.#at++;
    while (/[<>&]/.test(this.#peek())) this.#at++;
    this.#skipBlanks();
    this.#word();
  }

  /** A plain word: a heredoc's end, a redirection's target. */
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

  #skipHeredoc({ end, tabs }: { end: string; tabs: boolean }): void {
    while (this.#at < this.#text.length) {
      const stop = this.#text.indexOf("\n", this.#at);
      const line = this.#text.slice(this.#at, stop === -1 ? undefined : stop).replace(/\r+$/, "");
      this.#at = stop === -1 ? this.#text.length : stop + 1;
      if ((tabs ? line.replace(/^\t+/, "") : line) === end) return;
    }
    this.result.incomplete = true;
  }

  #doubleQuoted(): string {
    let text = "";
    while (this.#at < this.#text.length) {
      const c = this.#text[this.#at++];
      if (c === '"') return text;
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
    this.result.incomplete = true;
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
