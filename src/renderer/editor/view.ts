/** The editor itself: CodeMirror with the commands, the keys and the mouse of Acta, and no React. */
import { history, isolateHistory, redo, standardKeymap, undo } from "@codemirror/commands";
import {
  ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  StateField,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  keymap,
  type MouseSelectionStyle,
  placeholder,
  type ViewUpdate,
} from "@codemirror/view";
import type { Translate } from "../../shared/i18n/index.ts";
import { anchorOf, at as placeOf, plainText } from "../markdown/document.ts";
import type { Anchor } from "../markdown/popover.tsx";
import type { Drawing } from "../markdown/render.ts";
import { type Place, wordsAfter } from "../voice/insert.ts";
import {
  breakLine,
  type Change,
  type Draft,
  enter,
  type Formats,
  formats,
  indent,
  type KeyChange,
  type ListKind,
  linkAt,
  type Mark,
  plainLine,
  setHeading,
  toggleList,
  toggleMark,
  toggleQuote,
  toggleTask,
  typeOver,
} from "./commands.ts";
import { boxAt, config, draftOf, live, livePreview, sourceAt } from "./live.ts";
import { paste } from "./paste.ts";
import { type BlockName, opensAt, queryAt, setBlock } from "./slash.ts";
import { Stored } from "./stored.ts";

export type Format = Mark | ListKind | "text" | "h1" | "h2" | "h3" | "quote" | "link" | "source";

export interface EditorOptions {
  text: string;
  label: string;
  placeholder?: string;
  t: Translate;
  /** Whether files of the folder can be opened from here. */
  paths: boolean;
  /** The attached files its images may name (`Drawing.files`). */
  files?: Drawing["files"] | undefined;
  /** How a link is opened from here, in words. */
  hint?: string;
  source: boolean;
  onChange(): void;
  /** Anything a menu or a bubble would have to follow or leave for. */
  onMove(): void;
  onSave?(): void;
  /** `false` when there was nothing to close. */
  onEscape(): boolean;
  /** A link of the source was pressed: its address, the text it shows and where it is. */
  onLink(url: string, shown: string, at: Anchor): void;
  onLinkForm(): void;
  onMenu(at: { x: number; y: number }): void;
  onSelected(): void;
  onSourceToggle(): void;
  /** A `/` was typed, or what follows it changed; `null` once there is nothing to choose. */
  onSlash?(slash: Slash | null): void;
  /** Whether the menu of the `/` took the key. */
  onSlashKey?(key: string): boolean;
  /** `false` when the field takes no files. */
  onFiles(files: File[]): boolean;
  onImagesDropped(): void;
}

/** The `/` that opened the menu, and what was typed after it. */
export interface Slash {
  from: number;
  query: string;
}

type Look = Pick<EditorOptions, "label" | "placeholder" | "t" | "paths" | "files" | "hint" | "source">;

// Undo: a run of typing is a step, until a second without a key, a move or another kind of change.

const kindOf = (tr: Transaction): string =>
  tr.isUserEvent("input.type.compose") ? "compose" : tr.isUserEvent("delete") ? "delete" : "type";

const lastKind = StateField.define<string>({
  create: () => "",
  update: (kind, tr) => (tr.docChanged ? kindOf(tr) : kind),
});

const steps = [
  lastKind,
  EditorState.transactionExtender.of((tr) => {
    if (!tr.docChanged || tr.annotation(isolateHistory) !== undefined) return null;
    const other = kindOf(tr) !== tr.startState.field(lastKind) || tr.isUserEvent("input.type.compose.start");
    return other ? { annotations: isolateHistory.of("before") } : null;
  }),
  history({ newGroupDelay: 1000, minDepth: 500 }),
];

const changes = StateField.define<ChangeSet>({
  create: (state) => ChangeSet.empty(state.doc.length),
  update: (all, tr) => (tr.docChanged ? all.compose(tr.changes) : all),
});

function formatted(draft: Draft, format: Exclude<Format, "link" | "source">): Change {
  switch (format) {
    case "bold":
    case "italic":
    case "code":
    case "strike":
      return toggleMark(draft, format);
    case "text":
      return plainLine(draft);
    case "h1":
    case "h2":
    case "h3":
      return setHeading(draft, Number(format[1]));
    case "bullets":
    case "numbers":
    case "tasks":
      return toggleList(draft, format);
    case "quote":
      return toggleQuote(draft);
  }
}

/** Where dictated words go. */
interface Dictated {
  at: number;
  /** The last change of the text was its own: the next words are part of the same step to undo. */
  last: boolean;
  late(text: string): void;
}

export class Editor {
  readonly view: EditorView;
  private readonly options: EditorOptions;
  private readonly stored: Stored;
  private readonly look = new Compartment();
  private pastePlain = false;
  /** Whether the key being pressed is with Shift. */
  private shifted = false;
  /** Where the `/` of the open menu is. */
  private slash: number | null = null;
  private readonly dictated = new Set<Dictated>();
  /** Set while a dictation writes. */
  private writing: Dictated | null = null;
  /** What it held when it went away, for the words that come after. */
  private left: EditorState | null = null;

  constructor(parent: HTMLElement, options: EditorOptions) {
    this.options = options;
    this.stored = new Stored(options.text);
    this.view = new EditorView({
      parent,
      state: EditorState.create({ doc: this.stored.text, extensions: this.extensions() }),
    });
  }

  /** The text to store: what was not edited is byte for byte what it was. */
  value(): string {
    const state = this.left ?? this.view.state;
    return this.stored.after(state.field(changes), state.doc.toString());
  }

  draft(): Draft {
    return draftOf(this.view.state);
  }

  formats(): Formats {
    return formats(this.draft());
  }

  configure(look: Look): void {
    this.view.dispatch({ effects: this.look.reconfigure(this.lookOf(look)) });
  }

  destroy(): void {
    this.left = this.view.state;
    this.view.destroy();
  }

  /** Applies what a command answered, as one step to undo. */
  apply(change: Change, event = "input.command"): void {
    if (!change) return;
    this.dispatch({ changes: change.edits, selection: change.selection }, event);
  }

  /** Puts `text` in place of the selection: a dictation, the mark of an attached file. */
  insert(text: string): void {
    const { state } = this.view;
    this.dispatch(state.replaceSelection(state.toText(text.replace(/\r\n?/g, "\n"))), "input.command");
  }

  /** Words said, at the caret of now: typing elsewhere meanwhile never splits them. */
  dictate(late: (text: string) => void): Place {
    const dictated: Dictated = { at: this.view.state.selection.main.head, last: false, late };
    this.dictated.add(dictated);
    return {
      write: (phrase) => this.writeDictated(dictated, phrase),
      end: () => void this.dictated.delete(dictated),
    };
  }

  private writeDictated(dictated: Dictated, phrase: string): void {
    const state = this.left ?? this.view.state;
    const { at } = dictated;
    const insert = wordsAfter(state.sliceDoc(Math.max(0, at - 1), at), phrase);
    if (!insert) return;
    const { main } = state.selection;
    const follows = main.empty && main.head === at;
    const spec: TransactionSpec = {
      changes: { from: at, insert },
      ...(follows && { selection: { anchor: at + insert.length }, scrollIntoView: true }),
      // CodeMirror joins what is composed to the step before it, however long ago that was.
      ...(dictated.last
        ? { userEvent: "input.type.compose" }
        : { userEvent: "input.command", annotations: isolateHistory.of("full") }),
    };
    if (this.left) {
      const { changes, state: next } = state.update(spec);
      this.left = next;
      for (const other of this.dictated) other.at = changes.mapPos(other.at, 1);
      dictated.late(this.value());
      return;
    }
    this.writing = dictated;
    this.view.dispatch(spec);
    this.writing = null;
  }

  run(format: Format): void {
    if (format === "link") this.options.onLinkForm();
    else if (format === "source") this.options.onSourceToggle();
    else this.apply(formatted(this.draft(), format));
  }

  /** The next paste takes the plain text only, whatever the clipboard holds. */
  expectPlainPaste(): void {
    this.pastePlain = true;
  }

  private dispatch(spec: TransactionSpec, event: string): void {
    this.view.dispatch(spec, {
      annotations: isolateHistory.of("full"),
      userEvent: event,
      scrollIntoView: true,
    });
  }

  /** Writes the block chosen in the menu of the `/`, in place of what was typed: one step to undo. */
  choose(block: BlockName, header: string): void {
    const { state } = this.view;
    const { slash } = this;
    if (slash === null) return;
    // Words dictated where the menu was called go on inside the block.
    const { head } = state.selection.main;
    const here = [...this.dictated].filter(({ at }) => slash <= at && at <= head);
    // A block that comes after the paragraph leaves those at its end where they are.
    const isApart = block === "code" || block === "table" || block === "divider";
    const others = isApart
      ? [...this.dictated].filter((one) => !here.includes(one)).map((one) => ({ one, at: one.at }))
      : [];
    this.closeSlash();
    const typed = state.changes({ from: slash, to: head });
    const without = state.update({ changes: typed, selection: { anchor: slash } }).state;
    const change = setBlock(draftOf(without), block, header);
    const written = change ? typed.compose(without.changes(change.edits)) : typed;
    this.dispatch({ changes: written, selection: change?.selection ?? { anchor: slash } }, "input.command");
    for (const dictated of here) dictated.at = this.view.state.selection.main.to;
    for (const { one, at } of others) one.at = written.mapPos(at, -1);
  }

  closeSlash(): void {
    if (this.slash === null) return;
    this.slash = null;
    this.options.onSlash?.(null);
  }

  /** Follows a link of the text that leads inside it. Whether there was a place to go to. */
  goTo({ anchor, note }: { anchor?: string | undefined; note?: string | undefined }): boolean {
    const doc = this.draft().outline.document;
    const cited = [...doc.facts.notes.values()][Number(note) - 1];
    const to = anchor === undefined ? cited && placeOf(cited.part, cited.definition).from : doc.anchors.get(anchor);
    if (to === undefined) return false;
    this.show(to);
    return true;
  }

  private show(at: number): void {
    this.view.focus();
    this.view.dispatch({
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 24 }),
      userEvent: "select",
    });
  }

  /** From a reference to its footnote; from the sign a footnote starts with to its first reference. */
  private followNote(at: number): boolean {
    const { outline } = this.draft();
    const { parts, facts } = outline.document;
    const reference = outline.at(at, "footnoteReference")?.node;
    if (reference?.type === "footnoteReference") {
      return this.goTo({ note: String(facts.notes.get(reference.identifier)?.number) });
    }
    const definition = outline.at(at, "footnoteDefinition");
    if (definition?.node.type !== "footnoteDefinition" || at > outline.text.indexOf("]:", definition.from))
      return false;
    const { identifier } = definition.node;
    for (const [index, { source }] of parts.entries()) {
      const first = source.includes("[^")
        ? outline.part(index).find(({ node }) => node.type === "footnoteReference" && node.identifier === identifier)
        : undefined;
      if (!first) continue;
      this.show(first.from);
      return true;
    }
    return false;
  }

  private lookOf({ label, placeholder: words, t, paths, files, hint, source }: Look) {
    const look = config.of({
      drawing: { t, paths, ...(files !== undefined && { files }), ...(hint && { hint }) },
      source,
    });
    const named = EditorView.contentAttributes.of({ "aria-label": label, spellcheck: "false" });
    return [look, named, words ? placeholder(words) : []];
  }

  private followSlash(update: ViewUpdate): void {
    if (update.docChanged && this.slash !== null) this.slash = update.changes.mapPos(this.slash, -1);
    const { head, empty } = update.state.selection.main;
    const typed = update.transactions.some(
      (tr) => tr.isUserEvent("input.type") && !tr.isUserEvent("input.type.compose"),
    );
    if (typed && empty && update.state.sliceDoc(head - 1, head) === "/" && opensAt(this.draft(), head - 1)) {
      this.slash = head - 1;
    }
    if (this.slash === null || !(update.docChanged || update.selectionSet)) return;
    const query = queryAt(this.draft(), this.slash);
    if (query === null) this.closeSlash();
    else this.options.onSlash?.({ from: this.slash, query });
  }

  private extensions() {
    const { options } = this;
    const key = (run: (draft: Draft) => KeyChange) => () => {
      const change = run(this.draft());
      if (change === "pass") return false;
      this.apply(change);
      return true;
    };
    const format = (name: Format) => () => {
      this.run(name);
      return true;
    };
    // CodeMirror takes Mod+Shift+K for Mod+K too: that one is the app's, and opens the palette.
    const unshifted = (name: Format) => () => !this.shifted && format(name)();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    return [
      this.look.of(this.lookOf(options)),
      livePreview,
      changes,
      steps,
      drawSelection({ cursorBlinkRate: still ? 0 : 1060 }),
      EditorView.lineWrapping,
      Prec.highest(
        keymap.of([
          {
            any: (_, event) => {
              this.shifted = event.shiftKey;
              const modified = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
              return this.slash !== null && !modified && !event.isComposing && options.onSlashKey?.(event.key) === true;
            },
          },
        ]),
      ),
      keymap.of([
        { key: "Enter", run: key(enter) },
        { key: "Shift-Enter", run: key(breakLine) },
        { key: "Tab", run: key((draft) => indent(draft, false)), shift: key((draft) => indent(draft, true)) },
        { key: "ArrowUp", run: () => this.vertical(false, false), shift: () => this.vertical(false, true) },
        { key: "ArrowDown", run: () => this.vertical(true, false), shift: () => this.vertical(true, true) },
        { key: "Mod-Enter", run: () => this.save() },
        { key: "Escape", run: () => options.onEscape() },
        { key: "Mod-b", run: unshifted("bold") },
        { key: "Mod-i", run: unshifted("italic") },
        { key: "Mod-e", run: unshifted("code") },
        { key: "Mod-k", run: unshifted("link") },
        { key: "Mod-Shift-1", run: format("h1") },
        { key: "Mod-Shift-2", run: format("h2") },
        { key: "Mod-Shift-3", run: format("h3") },
        { key: "Mod-Shift-7", run: format("numbers") },
        { key: "Mod-Shift-8", run: format("bullets") },
        { key: "Mod-Shift-9", run: format("tasks") },
        { key: "Mod-Shift-m", run: format("source") },
        { key: "Mod-Shift-v", run: () => this.expectPlainPaste() ?? false },
        // An empty history still keeps the key: it never undoes what is outside the draft.
        { key: "Mod-z", run: (view) => undo(view) || true, preventDefault: true },
        { key: "Mod-Shift-z", run: (view) => redo(view) || true, preventDefault: true },
        { key: "Ctrl-y", run: (view) => redo(view) || true, preventDefault: true },
        { key: "Shift-F10", run: () => this.menu() },
        { key: "ContextMenu", run: () => this.menu() },
        ...standardKeymap,
      ]),
      EditorView.inputHandler.of((view, _from, _to, text) => {
        if (view.composing) return false;
        const change = typeOver(this.draft(), text);
        this.apply(change, "input.type");
        return change !== null;
      }),
      EditorView.domEventHandlers({
        paste: (event) => this.paste(event),
        // With nothing selected, CodeMirror would take the whole line.
        copy: (event) => this.nothingSelected(event),
        cut: (event) => this.nothingSelected(event),
        // CodeMirror would write what the files hold.
        drop: (event) => {
          const files = [...(event.dataTransfer?.files ?? [])];
          if (files.length === 0) return false;
          event.preventDefault();
          event.stopPropagation();
          options.onFiles(files);
          return true;
        },
        mousedown: (event) => this.press(event),
        contextmenu: (event) => {
          event.preventDefault();
          options.onMenu({ x: event.clientX, y: event.clientY });
          return true;
        },
      }),
      EditorView.mouseSelectionStyle.of((view, event) => this.pointer(view, event)),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          for (const dictated of this.dictated) {
            dictated.at = update.changes.mapPos(dictated.at, 1);
            dictated.last = dictated === this.writing;
          }
          options.onChange();
        }
        if (update.docChanged || update.selectionSet) options.onMove();
        this.followSlash(update);
        if (update.focusChanged && !update.view.hasFocus) this.closeSlash();
      }),
    ];
  }

  private save(): boolean {
    this.options.onSave?.();
    return this.options.onSave !== undefined;
  }

  private menu(): boolean {
    const at = this.view.coordsAtPos(this.view.state.selection.main.head);
    if (at) this.options.onMenu({ x: at.left, y: at.bottom });
    return true;
  }

  private nothingSelected(event: ClipboardEvent): boolean {
    if (!this.view.state.selection.main.empty) return false;
    event.preventDefault();
    return true;
  }

  private paste(event: ClipboardEvent): boolean {
    const data = event.clipboardData;
    if (!data) return false;
    event.preventDefault();
    const plainOnly = this.pastePlain;
    this.pastePlain = false;
    const plain = data.getData("text/plain");
    const html = data.getData("text/html");
    const files = [...data.files];
    if (!plainOnly && !plain && files.length > 0) {
      if (!this.options.onFiles(files)) this.options.onImagesDropped();
      return true;
    }
    const { change, imagesDropped } = paste(this.draft(), plain, html, plainOnly);
    this.apply(change, "input.paste");
    if (imagesDropped) this.options.onImagesDropped();
    return true;
  }

  private press(event: MouseEvent): boolean {
    const { view, options } = this;
    if (event.button === 2) {
      event.preventDefault();
      view.focus();
      return true;
    }
    if (event.button !== 0) return false;
    const box = boxAt(view, event);
    if (box !== null) {
      event.preventDefault();
      this.apply(toggleTask(this.draft(), box));
      return true;
    }
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      // In a drawn block the link itself answers the click.
      if (sourceAt(view, event) !== null) return true;
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
      const link = at === null ? null : linkAt({ ...this.draft(), selection: { anchor: at, head: at } });
      if (link?.url.startsWith("#")) {
        this.goTo({ anchor: anchorOf(link.url) });
        return true;
      }
      if (at !== null && !link && this.followNote(at)) return true;
      const box = link && view.coordsAtPos(link.span.from);
      if (box) options.onLink(link.url, plainText(link.span.node), box);
      return true;
    }
    const released = () => {
      document.removeEventListener("mouseup", released);
      if (!view.state.selection.main.empty) options.onSelected();
    };
    document.addEventListener("mouseup", released);
    return false;
  }

  /** A press or a drag: on a drawn block, it is the character under the pointer in the source that counts. */
  private pointer(view: EditorView, start: MouseEvent): MouseSelectionStyle | null {
    if (start.button !== 0 || start.detail > 1) return null;
    const under = (event: MouseEvent) =>
      sourceAt(view, event) ?? view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
    let at = under(start);
    return {
      get: (event, extend) => {
        // The block may have moved under a pointer that did not.
        const moved = Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 4;
        return EditorSelection.single(extend ? view.state.selection.main.anchor : at, moved ? under(event) : at);
      },
      update: (update) => {
        if (update.docChanged) at = update.changes.mapPos(at);
      },
    };
  }

  /** Up or down a line. Out of its block, the next one first shows its source, then takes the caret at the same column. */
  private vertical(forward: boolean, extend: boolean): boolean {
    const { view } = this;
    const { main } = view.state.selection;
    if (!main.empty && !extend) return false;
    const shown = view.state.field(live);
    const here = shown.around(main.head);
    const moved = view.moveVertically(main, forward);
    const left = view.contentDOM.getBoundingClientRect().left;
    const goal = main.goalColumn ?? (view.coordsAtPos(main.head)?.left ?? left) - left;
    const go = (head: number, scrollIntoView = true) =>
      view.dispatch({
        selection: EditorSelection.create([EditorSelection.range(extend ? main.anchor : head, head, goal)]),
        scrollIntoView,
        userEvent: "select",
      });
    if (moved.head !== main.head && moved.head >= here.from && moved.head <= here.to) {
      go(moved.head);
      return true;
    }
    if (shown.source) return false;
    const next = shown.next(main.head, forward);
    if (!next) {
      go(forward ? view.state.doc.length : 0);
      return true;
    }
    const near = forward ? next.from : next.to;
    go(near, false);
    const line = view.coordsAtPos(near, forward ? 1 : -1);
    if (!line) {
      go(near);
      return true;
    }
    const at = view.posAtCoords({ x: left + goal, y: (line.top + line.bottom) / 2 }, false);
    go(Math.max(next.from, Math.min(next.to, at)));
    return true;
  }
}
