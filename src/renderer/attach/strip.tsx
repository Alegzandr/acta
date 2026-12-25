/** The files of a note, an entry or a description, and those an editor is adding. */
import { File, FileText, Info, Paperclip, TriangleAlert } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type Attachment, type AttachOwner, refId } from "../../core/model.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import type { Language } from "../../shared/preferences.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import { Icon, IconButton, tip } from "../design/index.ts";
import { pushUndo } from "../undo.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { useFileActions } from "./actions.ts";
import "./attach.css";
import { useDraftThumbnail, useThumbnail } from "./images.ts";
import { middleName, openable, pastedName, stripOrder } from "./model.ts";
import { type DraftFile, type Refusal, Tray } from "./tray.ts";

const KEEP_MS = 30 * 60_000;
/** What an "Adding" is said after: most files are stored before. */
const SAID_AFTER_MS = 400;

const NONE: Attachment[] = [];

/** The files of several records at once: ask for all the rows of a list together. */
export function useFiles(owners: readonly AttachOwner[]): (owner: AttachOwner) => Attachment[] {
  const { data } = useQuery("files.of", { owners: [...owners] });
  return useMemo(() => {
    const by = Map.groupBy(data ?? NONE, ({ owner }) => refId(owner));
    return (owner) => by.get(refId(owner)) ?? NONE;
  }, [data]);
}

/** The files a record holds. Nothing without any. */
export function Files({ files }: { files: readonly Attachment[] }) {
  return <Strip files={files} drafts={[]} />;
}

function Strip({ files, drafts, tray, plain }: StripProps) {
  if (files.length + drafts.length === 0) return null;
  const isTile = ({ kind }: Attachment | DraftFile) => !plain && kind === "image";
  const ordered = stripOrder(files);
  const row = (tiles: boolean) => {
    const own = ordered.filter((file) => isTile(file) === tiles);
    const added = drafts.filter((file) => isTile(file) === tiles);
    if (own.length + added.length === 0) return null;
    return (
      <div className="f-row">
        {own.map((file) => (
          <Stored key={file.id} file={file} siblings={files} tile={tiles} first={file === ordered[0]} plain={plain} />
        ))}
        {tray && added.map((file) => <Draft key={file.key} file={file} tile={tiles} tray={tray} />)}
      </div>
    );
  };
  return (
    <div className="f-strip" data-keys="own">
      {row(true)}
      {row(false)}
    </div>
  );
}

interface StripProps {
  files: readonly Attachment[];
  drafts: readonly DraftFile[];
  tray?: Tray;
  /** Names only, in a quiet tone: files that are elsewhere now. */
  plain?: boolean;
}

/** One stop for Tab; the arrows go from file to file. */
function move(e: KeyboardEvent<HTMLElement>): boolean {
  const all = [...(e.currentTarget.closest(".f-strip")?.querySelectorAll<HTMLElement>(".f-file") ?? [])];
  const at = all.indexOf(e.currentTarget);
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 }[e.key];
  if (to === undefined) return false;
  all[Math.min(all.length - 1, Math.max(0, to))]?.focus();
  return true;
}

function Stored({
  file,
  siblings,
  tile,
  first,
  plain,
}: {
  file: Attachment;
  siblings: readonly Attachment[];
  tile: boolean;
  first: boolean;
  plain: boolean | undefined;
}) {
  const { info, preferences } = useApp();
  const actions = useFileActions();
  const size = sizeText(preferences.language, file.size);
  const button = useRef<HTMLButtonElement>(null);
  const open = openable(file, info.platform) ? { run: () => actions.open(file) } : undefined;
  const versions = open && file.versioned ? { run: () => void actions.pickVersion(file) } : undefined;
  const saveAs = { run: () => actions.saveAs(file) };
  useCommands({ "file.save_as": saveAs, "file.open": open, "file.versions": versions }, button);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const mac = info.platform === "darwin";
    const mod = mac ? e.metaKey : e.ctrlKey;
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s") actions.saveAs(file);
    else if (e.key === "Delete" || (mac && e.metaKey && e.key === "Backspace")) actions.remove(file);
    else if (mod || e.altKey || !move(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <button
      ref={button}
      type="button"
      className={tile ? "f-file f-tile" : "f-file f-chip"}
      data-plain={plain || undefined}
      tabIndex={first ? 0 : -1}
      aria-label={`${file.name}, ${size}`}
      {...tip(`${file.name}, ${size}`)}
      onClick={(e) => {
        e.stopPropagation();
        actions.activate(file, siblings, e.currentTarget);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        actions.menu(file, siblings, e.button === 2 ? { x: e.clientX, y: e.clientY } : e.currentTarget);
      }}
      onKeyDown={onKeyDown}
    >
      {tile ? <Thumbnail file={file} /> : <Chip name={file.name} kind={file.kind} end={size} />}
    </button>
  );
}

function Thumbnail({ file }: { file: Attachment }) {
  const url = useThumbnail(file);
  return url && <img src={url} alt="" draggable={false} />;
}
function DraftThumbnail({ source }: { source: Blob }) {
  const url = useDraftThumbnail(source);
  return url && <img src={url} alt="" draggable={false} />;
}

function Chip({ name, kind, end }: { name: string; kind: Attachment["kind"] | null; end: string }) {
  return (
    <>
      <Icon of={kind === "text" || kind === "pdf" ? FileText : File} />
      <span className="a-truncate">{middleName(name)}</span>
      <span className="f-size">{end}</span>
    </>
  );
}

function Draft({ file, tile, tray }: { file: DraftFile; tile: boolean; tray: Tray }) {
  const { t, preferences } = useApp();
  const [menu, openMenu] = useMenu();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SAID_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const size = sizeText(preferences.language, file.size);
  const end = slow && !file.staged ? t("attach.adding", { percent: "" }).trim() : size;
  const open = (at: HTMLElement | { x: number; y: number }) =>
    openMenu(at, file.name, [
      { label: t("attach.remove"), icon: iconOf("file.delete"), danger: true, run: () => tray.remove(file.key) },
    ]);
  return (
    <>
      <button
        type="button"
        className={tile ? "f-file f-tile" : "f-file f-chip"}
        aria-label={`${file.name}, ${end}`}
        {...tip(`${file.name}, ${end}`)}
        onClick={(e) => open(e.currentTarget)}
        onContextMenu={(e) => {
          e.preventDefault();
          open(e.button === 2 ? { x: e.clientX, y: e.clientY } : e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (e.key === "Delete") tray.remove(file.key);
          else if (!move(e)) return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {tile ? <DraftThumbnail source={file.source} /> : <Chip name={file.name} kind={file.kind} end={end} />}
      </button>
      {menu}
    </>
  );
}

/** Under a filed note: the files that went with it, and where they are. */
export function MovedFiles({ noteId }: { noteId: number }) {
  const { t, go } = useApp();
  const files = useQuery("files.movedFrom", { id: noteId }).data ?? NONE;
  const owner = files[0]?.owner;
  if (!owner) return null;
  const id = refId(owner);
  const [before, after] = t("attach.moved_to", { id: "\n" }).split("\n");
  return (
    <div className="f-moved">
      <span>
        {before}
        {owner.kind === "topic" || owner.kind === "epic" ? (
          <button type="button" className="f-to" onClick={() => go({ page: owner.kind as "topic", id: owner.id })}>
            {id}
          </button>
        ) : (
          id
        )}
        {after}
      </span>
      <Strip plain files={files} drafts={[]} />
    </div>
  );
}

// ---- adding ----

const newTray = () =>
  new Tray({
    stage: (bytes) => call("files.stage", { bytes }),
    attach: (to, name, hash) => call("files.attach", { owner: to, name, hash }),
    pushUndo,
  });

/** Those of the texts kept as drafts: an editor left and opened again finds its files with its text. */
const kept = new Map<string, Tray>();
function keptTray(draftKey: string): Tray {
  const tray = kept.get(draftKey) ?? newTray();
  kept.set(draftKey, tray);
  return tray;
}

/** Whether files wait for the text kept under this key. */
export const hasFiles = (draftKey: string): boolean => (kept.get(draftKey)?.shown.files.length ?? 0) > 0;

/**
 * The files of an editor: `owner` is the record it edits, null for one that is
 * not there yet. With the key of its draft, they stay until saved or given up.
 */
export function useTray(owner: AttachOwner | null, draftKey?: string): Tray {
  const [tray] = useState(() => (draftKey === undefined ? newTray() : keptTray(draftKey)));
  tray.held = useFiles(owner ? [owner] : [])(owner ?? { kind: "note", id: 0 }).length;
  const { t, toast, preferences } = useApp();
  tray.onLost = (refusals) => {
    for (const refusal of refusals) toast(refusalText(t, preferences.language, refusal), "error");
  };
  useEffect(() => {
    const touch = () => {
      if (tray.hashes.length > 0) void call("files.touchStaged", { hashes: tray.hashes });
    };
    touch();
    const timer = setInterval(touch, KEEP_MS);
    return () => clearInterval(timer);
  }, [tray]);
  return tray;
}

export const useShown = (tray: Tray) => useSyncExternalStore(tray.subscribe, () => tray.shown);

/** Under the text of an editor: the files the record has, those being added, and why one was not. */
export function TrayFiles({ tray, files = NONE }: { tray: Tray; files?: readonly Attachment[] }) {
  const { t } = useApp();
  const shown = useShown(tray);
  return (
    <>
      <Strip files={files} drafts={shown.files} tray={tray} />
      <Refusals refusals={shown.refusals} />
      {shown.notice && (
        <p className="f-line">
          <Icon of={Info} />
          {t("attach.large_notice")}
        </p>
      )}
    </>
  );
}

function refusalText(t: Translate, language: Language, refusal: Refusal): string {
  switch (refusal.why) {
    case "too_large":
      return t("attach.too_large", { name: refusal.name, size: sizeText(language, refusal.size) });
    case "too_many":
      return t("attach.too_many");
    case "unreadable":
      return t("attach.read_failed", { name: refusal.name });
    case "gone":
      return t("attach.gone");
  }
}

function Refusals({ refusals }: { refusals: readonly Refusal[] }) {
  const { t, preferences } = useApp();
  const text = (refusal: Refusal) => refusalText(t, preferences.language, refusal);
  return refusals.map((refusal) => (
    <p key={text(refusal)} className="f-line" data-tone="danger" role="alert">
      <Icon of={TriangleAlert} />
      {text(refusal)}
    </p>
  ));
}

/** The system's window to choose files. */
export function chooseFiles(tray: Tray): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.onchange = () => tray.add([...(input.files ?? [])].map((source) => ({ name: source.name, source })));
  input.click();
}

export function AttachButton({ tray }: { tray: Tray }) {
  const { t, info } = useApp();
  return (
    <IconButton
      icon={Paperclip}
      compact
      label={t("attach.button")}
      keys={info.platform === "darwin" ? "⌘ ⇧ A" : "Ctrl Shift A"}
      // The caret stays in the text, whose keys save and cancel.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => chooseFiles(tray)}
    />
  );
}

interface DropProps {
  tray: Tray;
  /** A record that is not being edited: what is dropped on it is attached at once. */
  atRest?: AttachOwner;
  children: ReactNode;
}

const holdsFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");

/** Around an editor and its foot: takes files pasted and dropped there. */
export function TrayDrop({ tray, atRest, children }: DropProps) {
  const { t, info } = useApp();
  const [over, setOver] = useState(false);
  const { refusals } = useShown(tray);
  const box = useRef<HTMLDivElement>(null);
  useCommands(atRest ? {} : { "file.attach": { run: () => chooseFiles(tray) } }, box);
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    // Someone who copies from a page or a document means the words.
    if (files.length === 0 || e.clipboardData.getData("text/plain")) return;
    e.preventDefault();
    e.stopPropagation();
    tray.add(
      files.map((source) => ({
        // What Chromium calls an image that came without a file.
        name: files.length === 1 && source.name === "image.png" ? pastedName(t, new Date()) : source.name,
        source,
      })),
    );
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only takes what is dropped and pasted inside it
    <div
      ref={box}
      className="a-file-drop"
      onPasteCapture={atRest ? undefined : onPaste}
      onKeyDown={(e) => {
        const mod = info.platform === "darwin" ? e.metaKey : e.ctrlKey;
        if (atRest || !mod || !e.shiftKey || e.altKey || e.key.toLowerCase() !== "a") return;
        e.preventDefault();
        chooseFiles(tray);
      }}
      onDragOver={(e) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDropCapture={(e) => {
        setOver(false);
        if (!holdsFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        tray.add([...e.dataTransfer.files].map((source) => ({ name: source.name, source })));
        if (atRest) void tray.commit(atRest, { atRest: true });
      }}
    >
      {children}
      {atRest && <Refusals refusals={refusals} />}
      {over && <div className="a-file-drop-over">{t("attach.drop")}</div>}
    </div>
  );
}
