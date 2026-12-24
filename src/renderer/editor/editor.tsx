import {
  Bold,
  ChevronDown,
  Code,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Pilcrow,
  SquareCode,
  Table,
  TextQuote,
} from "lucide-react";
import { type CSSProperties, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Button, Icon, IconButton, TextField } from "../design/components/controls";
import { Menu, type MenuEntry } from "../design/components/overlay";
import { type Early, type EditorHandle, type EditorProps, editorFocused, editorGone } from "../editor.tsx";
import { type Anchor, Popover } from "../markdown/popover.tsx";
import { type Drawing, filesNamed } from "../markdown/render.ts";
import { useFilesNamed, useLinks } from "../markdown.tsx";
import { completeAddress, linkAt, removeLink, setLink } from "./commands.ts";
import { type BlockName, choices } from "./slash.ts";
import { SlashMenu } from "./slash-menu.tsx";
import { Editor, type EditorOptions, type Format, type Slash } from "./view.ts";

type Action = Format | "cut" | "copy" | "paste" | "pastePlain";
type Overlay =
  | { kind: "bubble" }
  | { kind: "menu"; at: HTMLElement | { x: number; y: number }; headings: boolean }
  | { kind: "link"; at: Anchor; url: string | null; ask: boolean };

const KEYS: Partial<Record<Action, string>> = {
  cut: "X",
  copy: "C",
  paste: "V",
  pastePlain: "Shift V",
  bold: "B",
  italic: "I",
  code: "E",
  link: "K",
  h1: "Shift 1",
  h2: "Shift 2",
  h3: "Shift 3",
  numbers: "Shift 7",
  bullets: "Shift 8",
  tasks: "Shift 9",
};
const SLASH_ICONS: Record<BlockName, typeof Bold> = {
  text: Pilcrow,
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  bullets: List,
  numbers: ListOrdered,
  tasks: ListChecks,
  quote: TextQuote,
  code: SquareCode,
  table: Table,
  divider: Minus,
};
/** What the palette offers while the text has the focus. */
const COMMANDS = [
  ...(["bold", "italic", "code", "strike", "link", "text", "h1", "h2", "h3"] as const),
  ...(["bullets", "numbers", "tasks", "quote", "pastePlain"] as const),
];
type Files = NonNullable<Drawing["files"]>;

export default function MarkdownEditor({ early, ...props }: EditorProps & { early: Early }) {
  const { t, info, preferences, setPreferences } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [notice, setNotice] = useState(false);
  const [slash, setSlash] = useState<(Slash & { active: number }) | null>(null);
  const { projectId } = props;
  const [named, setNamed] = useState(() => (projectId === undefined ? [] : filesNamed(props.initial)));
  const [found, setFound] = useState<Files | null>(null);
  const files = projectId === undefined ? undefined : named.length > 0 ? found : NO_FILES;
  const links = useLinks({
    onOpenPath: props.onOpenPath,
    files,
    goTo: ({ dataset: { anchor, note } }) => editor?.goTo({ anchor, note }),
  });
  const mac = info.platform === "darwin";
  const hint = t("md.mod_click", { mod: mac ? "Cmd" : "Ctrl" });
  const paths = props.onOpenPath !== undefined;
  const source = preferences.editorSource;

  /** What the `/` offers now, by the names people read. */
  const offered: BlockName[] =
    slash && editor ? choices(editor.draft(), slash.query, (block) => t(`slash.${block}`)) : [];
  const chosen = (index: number) => {
    const block = offered[index];
    if (block) editor?.choose(block, t("slash.table_header"));
  };

  type Fixed = "text" | "label" | "placeholder" | "t" | "paths" | "files" | "hint" | "source";
  const actions: Required<Omit<EditorOptions, Fixed | "onSave">> & Pick<EditorOptions, "onSave"> = {
    onChange: () => {
      setNotice(false);
      if (projectId !== undefined && editor) {
        const now = filesNamed(editor.view.state.doc.toString());
        setNamed((ids) => (ids.join() === now.join() ? ids : now));
      }
      props.onChange?.();
    },
    onMove: () => setOverlay((shown) => (shown?.kind === "bubble" ? null : shown)),
    onSave: props.onSave,
    onEscape: () => {
      if (overlay) setOverlay(null);
      else if (props.onCancel) props.onCancel();
      else return false;
      return true;
    },
    onLink: links.open,
    onLinkForm: () => {
      if (!editor) return;
      const draft = editor.draft();
      if (draft.outline.literalAt(draft.selection.head)) return;
      const link = linkAt(draft);
      const { from, to, empty } = editor.view.state.selection.main;
      const start = editor.view.coordsAtPos(from);
      const end = editor.view.coordsAtPos(to);
      if (!start || !end) return;
      const at = { left: start.left, top: start.top, bottom: end.bottom };
      setOverlay({ kind: "link", at, url: link?.url ?? null, ask: empty && !link });
    },
    onMenu: (at) => setOverlay({ kind: "menu", at, headings: false }),
    onSelected: () => setOverlay({ kind: "bubble" }),
    onSlash: (typed) => setSlash(typed && { ...typed, active: 0 }),
    onSlashKey: (key) => {
      if (!slash || offered.length === 0) return false;
      const go = (active: number) => setSlash({ ...slash, active: (active + offered.length) % offered.length });
      if (key === "ArrowDown") go(slash.active + 1);
      else if (key === "ArrowUp") go(slash.active - 1);
      else if (key === "Home") go(0);
      else if (key === "End") go(-1);
      else if (key === "Enter" || key === "Tab") chosen(slash.active);
      else if (key === "Escape") editor?.closeSlash();
      else return false;
      return true;
    },
    onSourceToggle: () => setPreferences((shown) => ({ editorSource: !shown.editorSource })),
    onFiles: (files) => {
      props.onFiles?.(files);
      return props.onFiles !== undefined;
    },
    onImagesDropped: () => setNotice(true),
  };
  useCommands(
    {
      "editor.source": { run: actions.onSourceToggle, checked: source },
      ...Object.fromEntries(COMMANDS.map((id) => [`editor.${id}`, { run: () => run(id) }])),
    },
    box,
  );
  const now = useRef(actions);
  now.current = actions;

  // biome-ignore lint/correctness/useExhaustiveDependencies: made once, and what changes is read through `now` or set below
  useLayoutEffect(() => {
    if (!box.current) return;
    const made = new Editor(box.current, {
      text: props.initial,
      label: props.label,
      placeholder: props.placeholder,
      t,
      paths,
      files,
      hint,
      source,
      onChange: () => now.current.onChange(),
      onMove: () => now.current.onMove(),
      ...(props.onSave && { onSave: () => now.current.onSave?.() }),
      onEscape: () => now.current.onEscape(),
      onLink: (...link) => now.current.onLink(...link),
      onLinkForm: () => now.current.onLinkForm(),
      onMenu: (at) => now.current.onMenu(at),
      onSelected: () => now.current.onSelected(),
      onSourceToggle: () => now.current.onSourceToggle(),
      onSlash: (typed) => now.current.onSlash(typed),
      onSlashKey: (key) => now.current.onSlashKey(key),
      onFiles: (files) => now.current.onFiles(files),
      onImagesDropped: () => now.current.onImagesDropped(),
    });
    setEditor(made);
    if (props.autoFocus) {
      made.view.focus();
      // One goes on from what is written. A document is read from its start.
      if (props.role !== "document") made.view.dispatch({ selection: { anchor: made.view.state.doc.length } });
    }
    return () => made.destroy();
  }, []);
  useEffect(() => editor?.configure({ t, paths, files, hint, source }), [editor, t, paths, files, hint, source]);

  const run = (action: Action) => {
    if (!editor) return;
    editor.view.focus();
    if (action === "cut" || action === "copy") document.execCommand(action);
    else if (action === "paste" || action === "pastePlain") {
      if (action === "pastePlain") editor.expectPlainPaste();
      void window.acta.paste(action === "pastePlain");
    } else editor.run(action);
  };
  const handle = useMemo<EditorHandle>(
    () => ({
      value: () => editor?.value() ?? props.initial,
      insert: (text) => editor?.insert(text),
      run: (format) => runs.current(format),
      focus: () => editor?.view.focus(),
    }),
    [editor, props.initial],
  );
  const runs = useRef(run);
  runs.current = run;
  useImperativeHandle(props.ref, () => handle, [handle]);
  useEffect(() => () => editorGone(handle), [handle]);
  useEffect(() => {
    if (!editor || !early.current) return;
    editor.insert(early.current);
    early.current = "";
  }, [editor, early]);

  const labels: Record<Action, string> = {
    cut: t("md.cut"),
    copy: t("md.copy"),
    paste: t("md.paste"),
    pastePlain: t("cmd.md_paste_plain"),
    bold: t("cmd.md_bold"),
    italic: t("cmd.md_italic"),
    code: t("cmd.md_code"),
    strike: t("cmd.md_strike"),
    link: t("cmd.md_link"),
    text: t("slash.text"),
    h1: t("slash.h1"),
    h2: t("slash.h2"),
    h3: t("slash.h3"),
    bullets: t("slash.bullets"),
    numbers: t("slash.numbers"),
    tasks: t("slash.tasks"),
    quote: t("slash.quote"),
    source: t(source ? "cmd.md_source_hide" : "cmd.md_source_show"),
  };
  const keys = (action: Action) => {
    const key = KEYS[action];
    return key && (mac ? `⌘ ${key.replace("Shift", "⇧")}` : `Ctrl ${key}`);
  };
  const entry = (id: Action, icon?: typeof Bold): MenuEntry => ({
    id,
    label: labels[id],
    ...(icon && { icon }),
    ...(keys(id) && { keys: keys(id) as string }),
    disabled: (id === "cut" || id === "copy") && editor?.view.state.selection.main.empty === true,
  });
  const headings = [entry("text", Pilcrow), entry("h1", Heading1), entry("h2", Heading2), entry("h3", Heading3)];
  const blocks = [
    ...headings,
    entry("bullets", List),
    entry("numbers", ListOrdered),
    entry("tasks", ListChecks),
    entry("quote", TextQuote),
  ];
  const menu: MenuEntry[] = [
    entry("cut"),
    entry("copy"),
    entry("paste"),
    entry("pastePlain"),
    "line",
    entry("bold"),
    entry("italic"),
    entry("code"),
    entry("link"),
    "line",
    { id: "turn", label: t("md.turn_into"), submenu: blocks },
  ];

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: what is inside takes the focus and the keys */}
      <div
        ref={box}
        className="ed a-prose"
        data-role={props.role}
        style={{ "--min-lines": props.minLines ?? 1 } as CSSProperties}
        onFocus={() => editorFocused(handle)}
        onClick={(event) => {
          const copy = event.target instanceof Element && event.target.closest(".md-copy");
          if (copy || ((event.ctrlKey || event.metaKey) && inDrawn(event.target))) links.activate(event);
        }}
        onKeyDown={(event) => {
          const control = event.target instanceof HTMLButtonElement;
          if (event.key === "Enter" && !control && inDrawn(event.target) && links.activate(event))
            event.preventDefault();
        }}
      />
      {notice && (
        <p className="ed-notice" role="status">
          {t("md.paste_images_dropped")}
        </p>
      )}
      {links.warning}
      {projectId !== undefined && named.length > 0 && (
        <NamedFiles projectId={projectId} ids={named} onFound={setFound} />
      )}
      {editor && slash && offered.length > 0 && (
        <SlashMenu
          label={t("md.turn_into")}
          items={offered.map((id) => ({
            ...{ id, label: t(`slash.${id}`), icon: SLASH_ICONS[id] },
            keys: id === "code" || id === "table" || id === "divider" ? undefined : keys(id),
          }))}
          active={slash.active}
          at={editor.view.coordsAtPos(slash.from) ?? editor.view.dom.getBoundingClientRect()}
          field={editor.view.contentDOM}
          onActive={(active) => active !== slash.active && setSlash({ ...slash, active })}
          onPick={chosen}
        />
      )}
      {editor && overlay?.kind === "bubble" && (
        <Bubble
          editor={editor}
          label={(action) => labels[action]}
          keys={keys}
          run={run}
          onHeadings={(at) => setOverlay({ kind: "menu", at, headings: true })}
          turnInto={t("md.turn_into")}
        />
      )}
      {editor && overlay?.kind === "menu" && (
        <Menu
          label={overlay.headings ? t("md.turn_into") : props.label}
          items={overlay.headings ? headings : menu}
          anchor={overlay.at}
          onClose={() => setOverlay(null)}
          onPick={(id) => {
            setOverlay(null);
            // The menu gives the focus back first.
            setTimeout(() => run(id as Action));
          }}
        />
      )}
      {editor && overlay?.kind === "link" && (
        <LinkForm
          {...overlay}
          label={labels.link}
          onClose={() => setOverlay(null)}
          onLink={(url, text) => {
            setOverlay(null);
            editor.apply(setLink(editor.draft(), url, text));
          }}
          onRemove={() => {
            setOverlay(null);
            editor.apply(removeLink(editor.draft()));
          }}
        />
      )}
    </>
  );
}

const NO_FILES: Files = new Map();

/** Looks for the files a text names, only while it names some. */
function NamedFiles(props: { projectId: number; ids: number[]; onFound(files: Files | null): void }) {
  const { onFound } = props;
  const files = useFilesNamed(props.projectId, props.ids);
  useEffect(() => onFound(files), [files, onFound]);
  return null;
}

const inDrawn = (target: EventTarget): boolean => target instanceof Element && target.closest(".ed-block") !== null;

interface BubbleProps {
  editor: Editor;
  label(action: Action): string;
  keys(action: Action): string | undefined;
  run(action: Action): void;
  onHeadings(at: HTMLElement): void;
  turnInto: string;
}

const BUBBLE = { width: 268, height: 38, gap: 8, edge: 44 };

/** What a selection made with the pointer offers, over its first line or under its last. */
function Bubble({ editor, label, keys, run, onHeadings, turnInto }: BubbleProps) {
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const follow = () => {
      const { view } = editor;
      const { from, to } = view.state.selection.main;
      const start = view.coordsAtPos(from, 1);
      const end = view.coordsAtPos(to, -1);
      const seen = view.dom.getBoundingClientRect();
      const top = Math.max(0, seen.top);
      if (!start || !end || end.bottom < top || start.top > Math.min(innerHeight, seen.bottom)) return setPlace(null);
      const right = Math.abs(start.top - end.top) < 1 ? end.right : seen.right;
      const left = (start.left + right - BUBBLE.width) / 2;
      setPlace({
        left: Math.max(BUBBLE.gap, Math.min(left, innerWidth - BUBBLE.gap - BUBBLE.width)),
        top: start.top < BUBBLE.edge ? end.bottom + BUBBLE.gap : start.top - BUBBLE.gap - BUBBLE.height,
      });
    };
    follow();
    document.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow);
    return () => {
      document.removeEventListener("scroll", follow, { capture: true });
      window.removeEventListener("resize", follow);
    };
  }, [editor]);
  if (!place) return null;

  const on = editor.formats();
  const button = (action: Action, icon: typeof Bold, pressed: boolean) => (
    <IconButton
      compact
      tabIndex={-1}
      icon={icon}
      label={label(action)}
      keys={keys(action)}
      pressed={pressed}
      onClick={() => run(action)}
    />
  );
  return (
    <div
      className="ed-bubble a-overlay"
      role="toolbar"
      style={place}
      // The selection stays, and with it the focus.
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      {button("bold", Bold, on.bold)}
      {button("italic", Italic, on.italic)}
      {button("code", Code, on.code)}
      {button("link", Link, on.link)}
      <span className="ed-bubble-line" />
      <button
        type="button"
        tabIndex={-1}
        className="ed-bubble-turn a-icon-button"
        aria-label={turnInto}
        aria-haspopup="menu"
        aria-pressed={on.heading > 0}
        data-tip={turnInto}
        onClick={(event) => onHeadings(event.currentTarget)}
      >
        <Icon of={Heading} />
        <Icon of={ChevronDown} size={14} />
      </button>
      {button("bullets", List, on.list === "bullets")}
      {button("tasks", ListChecks, on.list === "tasks")}
      {button("quote", TextQuote, on.quote)}
    </div>
  );
}

interface LinkFormProps {
  at: Anchor;
  label: string;
  /** The address of the link the caret is in. */
  url: string | null;
  /** Whether there is no text yet to make a link of. */
  ask: boolean;
  onLink(url: string, text: string): void;
  onRemove(): void;
  onClose(): void;
}

function LinkForm({ at, label, url, ask, onLink, onRemove, onClose }: LinkFormProps) {
  const { t } = useApp();
  const [text, setText] = useState("");
  const [address, setAddress] = useState(url ?? "");
  const [invalid, setInvalid] = useState(false);
  return (
    <Popover label={label} at={at} width={360} onClose={onClose}>
      <form
        className="ed-link-form"
        onSubmit={(event) => {
          event.preventDefault();
          const complete = completeAddress(address);
          if (complete) onLink(complete, text);
          else setInvalid(true);
        }}
      >
        {ask && (
          <TextField
            aria-label={t("md.link_text")}
            placeholder={t("md.link_text")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
        <div className="ed-link-address">
          <TextField
            aria-label={t("md.link_placeholder")}
            placeholder={t("md.link_placeholder")}
            value={address}
            invalid={invalid}
            onChange={(event) => {
              setInvalid(false);
              setAddress(event.target.value);
            }}
          />
          {url !== null && (
            <>
              <Button variant="ghost" onClick={() => void window.acta.openLink(url)}>
                {t("md.link_open")}
              </Button>
              <Button variant="ghost" onClick={onRemove}>
                {t("md.link_remove")}
              </Button>
            </>
          )}
        </div>
        {invalid && (
          <p className="ed-link-invalid" role="alert">
            {t("md.link_invalid")}
          </p>
        )}
      </form>
    </Popover>
  );
}
