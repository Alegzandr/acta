/**
 * The screen of one start of a session: xterm.js, drawn with DOM nodes, since
 * a machine short of memory runs without the GPU process. It lives as long as
 * its session, on or off the page: off the page it only keeps up with the output.
 */
import { FitAddon } from "@xterm/addon-fit";
import { type ILink, type ITheme, Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { findLinks, isWebLink } from "../../shared/links.ts";
import type { Instance, Size } from "../../shared/sessions.ts";
import { copiedText } from "./clipboard.ts";
import { agentIdle } from "./idle.ts";
import { type Command, keptByApp, terminalCommand } from "./keys.ts";

const FONT = "JetBrains Mono NL";
const SCROLLBACK = 10_000;
const RESIZE_MS = 75;
/** Claude Code reads the text and the key apart: together they would be one paste. */
const ENTER_AFTER_MS = 50;

const COLOURS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];

/** "rgb(217 173 92 / 34%)" as xterm.js reads it: "rgba(217, 173, 92, 0.34)". */
function withCommas(colour: string): string {
  const [r, g, b, a = 100] = (colour.match(/[\d.]+/g) ?? []).map(Number);
  return `rgba(${r}, ${g}, ${b}, ${a / 100})`;
}

/** The colours where it is shown: the left sidebar is dark in both themes. */
function theme(place: Element): ITheme {
  const style = getComputedStyle(place);
  const token = (name: string) => style.getPropertyValue(`--${name}`).trim();
  const bright = (name: string) => `bright${name[0]?.toUpperCase()}${name.slice(1)}`;
  return {
    background: token("terminal-bg"),
    foreground: token("terminal-fg"),
    cursor: token("terminal-fg"),
    cursorAccent: token("terminal-bg"),
    // Else a line down the side of the scroll bar.
    overviewRulerBorder: token("terminal-bg"),
    selectionBackground: withCommas(token("selection")),
    scrollbarSliderBackground: withCommas(token("fill-selected")),
    scrollbarSliderHoverBackground: withCommas(token("fill-pressed")),
    scrollbarSliderActiveBackground: withCommas(token("fill-pressed")),
    ...Object.fromEntries(COLOURS.map((name) => [name, token(`terminal-${name}`)])),
    ...Object.fromEntries(COLOURS.map((name) => [bright(name), token(`terminal-bright-${name}`)])),
  };
}

export interface ScreenOptions {
  mac: boolean;
  textSize: number;
  onTextSize(by: 1 | -1): void;
}

export class Screen {
  readonly run: number;
  readonly #key: string;
  readonly #options: ScreenOptions;
  readonly #element = document.createElement("div");
  readonly #terminal: Terminal;
  readonly #fit = new FitAddon();
  readonly #observer = new ResizeObserver(() => this.#resized());
  #opened = false;
  #focusWhenOpen = false;
  #ended = false;
  #timer = 0;
  #size: Size | null = null;
  #lastKey = Number.NEGATIVE_INFINITY;
  #lastOutput = 0;

  constructor({ key, run }: Instance, options: ScreenOptions) {
    this.#key = key;
    this.run = run;
    this.#options = options;
    this.#element.className = "t-screen";
    const terminal = new Terminal({
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono"),
      fontSize: options.textSize,
      theme: theme(document.documentElement),
      scrollback: SCROLLBACK,
      scrollbar: { width: 10 },
      // Shift+Enter and the like reach Claude Code as such.
      vtExtensions: { kittyKeyboard: true },
      linkHandler: { activate: follow },
    });
    this.#terminal = terminal;
    terminal.loadAddon(this.#fit);
    terminal.attachCustomKeyEventHandler((event) => this.#onKey(event));
    terminal.onData((text) => {
      if (!this.#ended) window.acta.sessions.input(key, text);
    });
    terminal.registerLinkProvider({ provideLinks: (line, done) => done(linksOn(terminal, line)) });
    terminal.parser.registerOscHandler(52, (data) => this.#onClipboard(data));
  }

  dispose(): void {
    window.clearTimeout(this.#timer);
    this.#observer.disconnect();
    this.#terminal.dispose();
    this.#element.remove();
  }

  /** Shows it in `parent`. The first time, its size starts the process. */
  async attach(parent: HTMLElement): Promise<void> {
    parent.append(this.#element);
    this.restyle();
    this.#observer.observe(this.#element);
    if (this.#opened) return;
    this.#opened = true;
    // Measured with another font, the cells would be of another size.
    await document.fonts.load(`${this.#options.textSize}px "${FONT}"`);
    this.#terminal.open(this.#element);
    this.#resized();
    if (this.#focusWhenOpen) this.#terminal.focus();
  }

  detach(): void {
    this.#observer.disconnect();
    this.#element.remove();
  }

  focus(): void {
    this.#focusWhenOpen = true;
    this.#terminal.focus();
  }

  get focused(): boolean {
    return this.#element.contains(document.activeElement);
  }

  write(text: string): void {
    this.#lastOutput = performance.now();
    this.#terminal.write(text, () => window.acta.sessions.drawn(this.#key, this.run, text.length));
  }

  /** Its last screen stays, without a cursor. */
  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#terminal.write("\x1b[?25l");
  }

  setTextSize(size: number): void {
    if (this.#terminal.options.fontSize === size) return;
    this.#terminal.options.fontSize = size;
    this.#resized();
  }

  restyle(): void {
    this.#terminal.options.theme = theme(this.#element.isConnected ? this.#element : document.documentElement);
  }

  get idle(): boolean {
    if (this.#ended) return false;
    const { screen, plain } = this.#text();
    return agentIdle(screen, plain, performance.now() - this.#lastOutput);
  }

  /** At the prompt, without Enter. */
  paste(text: string): void {
    if (!this.#ended) this.#terminal.paste(text);
  }

  /** Types a command for the user, as a paste, then Enter. */
  send(command: string): void {
    this.paste(command);
    window.setTimeout(() => {
      if (!this.#ended) window.acta.sessions.input(this.#key, "\r");
    }, ENTER_AFTER_MS);
  }

  #text(): { screen: string[]; plain: string[] } {
    const { active } = this.#terminal.buffer;
    const screen: string[] = [];
    const plain: string[] = [];
    for (let row = 0; row < this.#terminal.rows; row++) {
      const line = active.getLine(active.baseY + row);
      let all = "";
      let kept = "";
      for (let col = 0; line && col < line.length; col++) {
        const cell = line.getCell(col);
        if (!cell || cell.getWidth() === 0) continue;
        const text = cell.getChars() || " ";
        all += text;
        if (!cell.isDim() && !cell.isInverse()) kept += text;
      }
      screen.push(all);
      plain.push(kept);
    }
    return { screen, plain };
  }

  /** At once the first time; then once the view rests, not at each step of a drag. */
  #resized(): void {
    window.clearTimeout(this.#timer);
    if (this.#size === null) this.#applySize();
    else this.#timer = window.setTimeout(() => this.#applySize(), RESIZE_MS);
  }

  #applySize(): void {
    if (!this.#element.isConnected || !this.#terminal.element) return;
    const size = this.#fit.proposeDimensions();
    if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) return;
    const { cols, rows } = size;
    if (this.#size?.cols === cols && this.#size.rows === rows) return;
    const first = this.#size === null;
    this.#size = { cols, rows };
    this.#terminal.resize(cols, rows);
    if (first) window.acta.sessions.open(this.#key, this.run, this.#size);
    else window.acta.sessions.resize(this.#key, this.#size);
  }

  /** False: xterm leaves the key alone. */
  #onKey(event: KeyboardEvent): boolean {
    if (event.type !== "keydown") return !keptByApp(event, this.#options.mac);
    this.#lastKey = performance.now();
    const command = terminalCommand(event, this.#options.mac);
    if (command) {
      event.preventDefault();
      event.stopPropagation();
      this.#run(command);
      return false;
    }
    if (keptByApp(event, this.#options.mac)) return false;
    if (!this.#ended) return true;
    if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
      event.preventDefault();
      void window.acta.sessions.restart(this.#key);
    }
    return false;
  }

  #run(command: Command): void {
    const selected = this.#terminal.getSelection();
    if (command === "copy" && selected) void window.acta.copyText(selected);
    if (command === "paste" && !this.#ended) void window.acta.paste(false);
    if (command === "larger") this.#options.onTextSize(1);
    if (command === "smaller") this.#options.onTextSize(-1);
  }

  /** OSC 52: handled here in every case. */
  #onClipboard(data: string): boolean {
    const focused = document.hasFocus() && this.#element.contains(document.activeElement);
    const text = copiedText(data, focused, performance.now() - this.#lastKey);
    if (text) void window.acta.copyText(text);
    return true;
  }
}

/** Ctrl or Cmd with a click: a plain click is the program's, or a selection. */
function follow(event: MouseEvent, url: string): void {
  if ((event.ctrlKey || event.metaKey) && isWebLink(url)) void window.acta.openLink(url);
}

/** The web addresses of the line, with the rows it wraps on. */
function linksOn(terminal: Terminal, row: number): ILink[] {
  const buffer = terminal.buffer.active;
  let first = row - 1;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
  let text = "";
  /** The cell of each character. */
  const cells: { x: number; y: number }[] = [];
  for (let y = first; ; y++) {
    const line = buffer.getLine(y);
    if (!line || (y > first && !line.isWrapped)) break;
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x);
      if (!cell || cell.getWidth() === 0) continue;
      const chars = cell.getChars() || " ";
      for (let i = 0; i < chars.length; i++) cells.push({ x: x + 1, y: y + 1 });
      text += chars;
    }
  }
  return findLinks(text).flatMap(({ start, url }) => {
    const [from, to] = [cells[start], cells[start + url.length - 1]];
    return from && to ? [{ range: { start: from, end: to }, text: url, activate: follow }] : [];
  });
}
