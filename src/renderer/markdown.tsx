import { ClipboardType, Copy, ExternalLink, Link } from "lucide-react";
import {
  type ClipboardEvent,
  type MouseEvent,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Attachment } from "../core/model.ts";
import type { Tick } from "../core/tasks.ts";
import { filesInMarkdown } from "../shared/named-files.ts";
import type { FileRoute } from "../shared/route.ts";
import { layer } from "./attach/actions.ts";
import { useApp } from "./context.ts";
import { useQuery } from "./data.ts";
import { Button } from "./design/components/controls";
import { Menu, type MenuEntry } from "./design/components/overlay";
import { type Copied, copied } from "./markdown/copy.ts";
import { icon } from "./markdown/icons.ts";
import { deceptiveHost } from "./markdown/policy.ts";
import { type Anchor, Popover } from "./markdown/popover.tsx";
import { type Drawing, filesNamed } from "./markdown/render.ts";
import { Surface } from "./markdown/surface.ts";
import { NamedPaths } from "./repo/named-paths.tsx";
import { wantedLine } from "./repo/state.ts";
import { forgetPlace } from "./workbench/kept-place.ts";
import "./markdown/markdown.css";

interface Props {
  text: string;
  /** Only where nothing around it says so already (`.a-prose` of the design). */
  role?: "lead" | "document";
  /** Opens a file of the folder; without it, paths are not links. */
  onOpenPath?(path: string): void;
  /** The project whose attached images it may show, and whose folders have the files it names; without it, neither. */
  projectId?: number | undefined;
  /** Ticks a task of the text; without it, the boxes only show. */
  onTick?: ((tick: Tick) => void) | undefined;
  /** How a key named in the text is shown, for a text of Acta's own. Always the same function. */
  keys?: Drawing["keys"];
  /** Goes to this heading once the text is drawn, by its anchor. */
  goTo?: string | undefined;
}

type Named = NonNullable<Drawing["named"]>;
export type Files = NonNullable<Drawing["files"]>;
const NO_FILES: Files = new Map();

/** Looks for the files a text names. It draws nothing, and is there only while the text names some. */
export function NamedFiles(props: { projectId: number; ids: number[]; onFound(files: Files): void }) {
  const { projectId, ids, onFound } = props;
  const { data } = useQuery("files.inProject", { projectId, ids });
  // Until the answer for other files is there, those already found stay.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the answer is for these files
  useEffect(() => {
    if (data) onFound(new Map(ids.map((id) => [id, data.find((file) => file.id === id) ?? null])));
  }, [data, onFound]);
  return null;
}

/** What people and agents wrote, drawn (docs/design/components-editor.md 5). */
export function Markdown({ text, role, onOpenPath, projectId, onTick, keys, goTo }: Props) {
  const ids = useMemo(() => (projectId === undefined ? [] : filesNamed(text)), [projectId, text]);
  const [found, setFound] = useState(NO_FILES);
  const files = projectId === undefined ? undefined : found;
  const names = useMemo(() => (projectId === undefined ? [] : filesInMarkdown(text)), [projectId, text]);
  const [named, setNamed] = useState<Named | undefined>();
  const { t, go } = useApp();
  const openPath = (path: string) => {
    const file = named?.get(path);
    if (!file) return onOpenPath?.(path);
    const route: FileRoute = { page: "file", folder: file.folder, path: file.path, from: file.from };
    // Not where it was left.
    if (file.line !== null) forgetPlace(route);
    wantedLine.set(file.line === null ? null : { route, line: file.line });
    go(route);
  };
  const host = useRef<HTMLDivElement>(null);
  const surface = useRef<Surface | null>(null);
  const links = useLinks({ onOpenPath: openPath, files, goTo: (link) => surface.current?.goTo(link) });
  const [menu, setMenu] = useState<ReadingMenu | null>(null);
  const paths = onOpenPath !== undefined;
  const ticks = onTick !== undefined;
  const drawing = useMemo(
    () => ({ t, paths, ticks, ...(files !== undefined && { files }), ...(named && { named }), ...(keys && { keys }) }),
    [t, paths, ticks, files, named, keys],
  );

  useLayoutEffect(() => {
    if (!host.current) return;
    surface.current ??= new Surface(host.current);
    surface.current.show(text, drawing);
  }, [text, drawing]);
  useEffect(() => {
    if (goTo) surface.current?.goToHeading(goTo);
  }, [goTo]);
  useEffect(
    () => () => {
      surface.current?.destroy();
      surface.current = null;
    },
    [],
  );

  /** Whether the event was on a box, which nothing around the text hears then. */
  const tick = (event: SyntheticEvent): boolean => {
    const box = event.target instanceof Element ? event.target.closest<HTMLElement>(".md-check") : null;
    const asked = box && onTick && surface.current?.tick(box);
    if (!asked) return false;
    event.preventDefault();
    event.stopPropagation();
    if (event.type !== "dblclick") onTick(asked);
    return true;
  };
  const selection = (): Copied | null => {
    const chosen = getSelection();
    if (!surface.current || !host.current || !chosen?.rangeCount) return null;
    return copied(surface.current, host.current, chosen.getRangeAt(0));
  };
  const copy = (event: ClipboardEvent) => {
    const chosen = selection();
    if (!chosen) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", chosen.source);
  };
  /** On what is selected or on a link; anywhere else the menu is that of the page. */
  const openMenu = (event: MouseEvent) => {
    const chosen = isOnSelection(event) ? selection() : null;
    const link = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-link]") : null;
    if (!chosen && !link) return;
    event.preventDefault();
    event.stopPropagation();
    setMenu({ at: { x: event.clientX, y: event.clientY }, chosen, link });
  };

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the links inside take the focus and the keys */}
      <div
        ref={host}
        className="a-prose md"
        data-role={role}
        onClick={(event) => tick(event) || links.activate(event)}
        onDoubleClick={tick}
        onCopy={copy}
        onContextMenu={openMenu}
        onKeyDown={(event) => {
          const { key, target } = event;
          if (scrolledCode(key, target as Element)) return event.preventDefault();
          if (target instanceof HTMLButtonElement || event.ctrlKey || event.metaKey || event.altKey) return;
          if (key === " " && tick(event)) return;
          const presses = key === "Enter" || (key === " " && (target as Element).getAttribute("role") === "button");
          // The same press would answer the warning.
          if (presses && links.activate(event)) event.preventDefault();
        }}
      />
      {links.warning}
      {projectId !== undefined && ids.length > 0 && <NamedFiles projectId={projectId} ids={ids} onFound={setFound} />}
      {projectId !== undefined && names.length > 0 && (
        <NamedPaths projectId={projectId} names={names} onFound={setNamed} />
      )}
      {menu && <TextMenu {...menu} onFollow={links.follow} onClose={() => setMenu(null)} />}
    </>
  );
}

interface ReadingMenu {
  at: { x: number; y: number };
  chosen: Copied | null;
  link: HTMLElement | null;
}

function TextMenu({
  at,
  chosen,
  link,
  onFollow,
  onClose,
}: ReadingMenu & { onFollow(link: HTMLElement): void; onClose(): void }) {
  const { t } = useApp();
  const items: MenuEntry[] = [
    ...(chosen
      ? [
          { id: "copy", label: t("md.copy"), icon: Copy },
          { id: "plain", label: t("md.copy_plain"), icon: ClipboardType },
        ]
      : []),
    ...(chosen && link ? ["line" as const] : []),
    ...(link
      ? [
          { id: "open", label: t("md.open_link"), icon: ExternalLink },
          { id: "address", label: t("md.copy_link"), icon: Link },
        ]
      : []),
  ];
  const texts: Record<string, string | undefined> = {
    copy: chosen?.source,
    plain: chosen?.plain,
    address: link?.dataset.link?.replace(/^mailto:/i, ""),
  };
  return (
    <Menu
      label={t(chosen ? "md.copy" : "md.open_link")}
      items={items}
      anchor={at}
      onClose={onClose}
      onPick={(id) => {
        onClose();
        const text = texts[id];
        if (text !== undefined) void window.acta.copyText(text);
        // The menu gives the focus back first.
        else if (link) setTimeout(() => onFollow(link));
      }}
    />
  );
}

/** Whether the pointer is over what is selected. */
function isOnSelection({ clientX: x, clientY: y }: MouseEvent): boolean {
  const chosen = getSelection();
  if (!chosen?.rangeCount || chosen.isCollapsed) return false;
  return [...chosen.getRangeAt(0).getClientRects()].some(
    ({ left, right, top, bottom }) => left <= x && x <= right && top <= y && y <= bottom,
  );
}

interface Links {
  onOpenPath?: ((path: string) => void) | undefined;
  files?: Files | undefined;
  /** Follows a link inside the text: to a heading, to a footnote and back. */
  goTo(link: HTMLElement): void;
}

const LINKS = "[data-link], [data-path], [data-anchor]";
const OTHERS = "[data-note], [data-back], [data-picture]";

/** Follows what is pressed in a drawn text: a link, an image, a copy button. A link that lies asks first. */
export function useLinks({ onOpenPath, files, goTo }: Links) {
  const { t } = useApp();
  const [lie, setLie] = useState<{ url: string; host: string; at: Anchor } | null>(null);

  function open(url: string, shown: string, at: Anchor): void {
    const host = deceptiveHost(shown, url);
    if (host) setLie({ url, host, at });
    else void window.acta.openLink(url);
  }

  function follow(link: HTMLElement): void {
    const { link: url, host, path, picture } = link.dataset;
    if (url && host) setLie({ url, host, at: link.getBoundingClientRect() });
    else if (url) void window.acta.openLink(url);
    else if (path) onOpenPath?.(path);
    else if (picture) showPicture(link, Number(picture), files ?? NO_FILES);
    else goTo(link);
  }

  function activate(event: SyntheticEvent | MouseEvent): boolean {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return false;
    const copy = target.closest<HTMLElement>(".md-copy");
    if (copy) {
      void copyCode(copy, t("common.copied"));
      return true;
    }
    const link = target.closest<HTMLElement>(LINKS) ?? target.closest<HTMLElement>(OTHERS);
    const { nativeEvent } = event;
    const meant = nativeEvent instanceof KeyboardEvent || (nativeEvent as globalThis.MouseEvent).ctrlKey;
    // The end of a selection is not a click.
    if (!link || !(meant || (nativeEvent as globalThis.MouseEvent).metaKey || getSelection()?.isCollapsed))
      return false;
    follow(link);
    return true;
  }

  const warning = lie && (
    <Popover label={t("md.link_open_host", { host: lie.host })} at={lie.at} width={320} onClose={() => setLie(null)}>
      <p>{t("md.link_mismatch", { host: lie.host })}</p>
      <div className="md-popover-actions">
        <Button data-autofocus onClick={() => setLie(null)}>
          {t("common.cancel")}
        </Button>
        <Button
          onClick={() => {
            void window.acta.openLink(lie.url);
            setLie(null);
          }}
        >
          {t("md.link_open_host", { host: lie.host })}
        </Button>
      </div>
    </Popover>
  );
  return { activate, follow, open, warning };
}

/** Opens the image `id` in the viewer, with the others of its text beside it. */
function showPicture(from: HTMLElement, id: number, files: Files): void {
  const all = from.closest(".ed, .md")?.querySelectorAll<HTMLElement>("[data-picture]") ?? [];
  const ids = new Set([...all].map(({ dataset }) => Number(dataset.picture)));
  const shown = [...ids].map((one) => files.get(one)).filter((file): file is Attachment => !!file);
  const at = shown.findIndex((file) => file.id === id);
  if (at >= 0) layer.set({ kind: "viewer", files: shown, at });
}

/** With the focus on the button of a code block, left and right move along its lines. */
function scrolledCode(key: string, target: Element): boolean {
  const code = target.matches(".md-copy") ? target.closest(".md-code")?.querySelector("pre") : null;
  if (!code || (key !== "ArrowLeft" && key !== "ArrowRight")) return false;
  code.scrollBy({ left: key === "ArrowLeft" ? -48 : 48 });
  return true;
}

/** Copies the block of `button`, which says so for a moment. */
async function copyCode(button: HTMLElement, copied: string): Promise<void> {
  const code = button.closest(".md-code")?.querySelector("code")?.textContent ?? "";
  await window.acta.copyText(code);
  if (button.dataset.copied !== undefined) return;
  const { tip } = button.dataset;
  button.dataset.copied = "";
  button.dataset.tip = copied;
  button.replaceChildren(icon("check"));
  setTimeout(() => {
    delete button.dataset.copied;
    button.dataset.tip = tip;
    button.replaceChildren(icon("copy"));
  }, 1500);
}
