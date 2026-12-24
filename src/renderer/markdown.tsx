import { type MouseEvent, type SyntheticEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useApp } from "./context.ts";
import { Button } from "./design/components/controls";
import { icon } from "./markdown/icons.ts";
import { deceptiveHost } from "./markdown/policy.ts";
import { type Anchor, Popover } from "./markdown/popover.tsx";
import { Surface } from "./markdown/surface.ts";
import "./markdown/markdown.css";

interface Props {
  text: string;
  /** Only where nothing around it says so already (`.a-prose` of the design). */
  role?: "lead" | "document";
  /** Opens a file of the folder; without it, paths are not links. */
  onOpenPath?(path: string): void;
}

/** What people and agents wrote, drawn (docs/design/components-editor.md 5). */
export function Markdown({ text, role, onOpenPath }: Props) {
  const { t } = useApp();
  const host = useRef<HTMLDivElement>(null);
  const surface = useRef<Surface | null>(null);
  const links = useLinks(onOpenPath);
  const paths = onOpenPath !== undefined;
  const drawing = useMemo(() => ({ t, paths }), [t, paths]);

  useLayoutEffect(() => {
    if (!host.current) return;
    surface.current ??= new Surface(host.current);
    surface.current.show(text, drawing);
  }, [text, drawing]);
  useEffect(
    () => () => {
      surface.current?.destroy();
      surface.current = null;
    },
    [],
  );

  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the links inside take the focus and the keys */}
      <div
        ref={host}
        className="a-prose md"
        data-role={role}
        onClick={(event) => links.activate(event)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement) && links.activate(event)) {
            // The same press would answer the warning.
            event.preventDefault();
          }
        }}
      />
      {links.warning}
    </>
  );
}

/** Follows what is pressed in a drawn text: a link, a path, a copy button. A link that lies asks first. */
export function useLinks(onOpenPath?: (path: string) => void) {
  const { t } = useApp();
  const [lie, setLie] = useState<{ url: string; host: string; at: Anchor } | null>(null);

  function open(url: string, shown: string, at: Anchor): void {
    const host = deceptiveHost(shown, url);
    if (host) setLie({ url, host, at });
    else void window.acta.openLink(url);
  }

  function activate(event: SyntheticEvent | MouseEvent): boolean {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return false;
    const copy = target.closest<HTMLElement>(".md-copy");
    if (copy) {
      void copyCode(copy, t("common.copied"));
      return true;
    }
    const link = target.closest<HTMLElement>("[data-link], [data-path]");
    const { nativeEvent } = event;
    const meant = nativeEvent instanceof KeyboardEvent || (nativeEvent as globalThis.MouseEvent).ctrlKey;
    // The end of a selection is not a click.
    if (!link || !(meant || (nativeEvent as globalThis.MouseEvent).metaKey || getSelection()?.isCollapsed))
      return false;
    const { link: url, host, path } = link.dataset;
    if (url && host) setLie({ url, host, at: link.getBoundingClientRect() });
    else if (url) void window.acta.openLink(url);
    else if (path) onOpenPath?.(path);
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
  return { activate, open, warning };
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
