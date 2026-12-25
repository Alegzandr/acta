import type { ReactNode } from "react";
import { use, useEffect } from "react";
import { focusedPage } from "../../shared/layout.ts";
import { TabContext } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Button, PageState, tip } from "../design/index.ts";
import { bench } from "../workbench/bench.ts";
import type { useFileActions } from "./file-menu.tsx";
import { showKey } from "./show-key.ts";
import { nameOf } from "./tree.ts";

interface NotShownProps {
  path: string;
  why: string;
  /** Absent when the file must not leave Acta by a click: a link that leads out, a file that is gone. */
  open?: { actions: ReturnType<typeof useFileActions>; program: boolean };
  onRetry?: () => void;
}

/** In the place of a file Acta does not show. */
export function NotShown({ path, why, open, onRetry }: NotShownProps) {
  const { t, info } = useApp();
  let action: ReactNode;
  if (onRetry) action = <Button onClick={onRetry}>{t("common.try_again")}</Button>;
  else if (open) {
    const { actions, program } = open;
    action = (
      <div className="r-actions">
        <Button
          aria-disabled={program || undefined}
          {...(program ? tip(t("files.no_run")) : { onClick: () => void actions.openDefault(path) })}
        >
          {t("files.open_default")}
        </Button>
        <Button variant="ghost" onClick={() => actions.show(path)}>
          {t(showKey(info.platform))}
        </Button>
      </div>
    );
  }
  return <PageState title={nameOf(path)} text={why} action={action} />;
}

/**
 * Keys of the page on screen, wherever the focus is: opening a file leaves it
 * in the list the file was chosen from. A field, a menu and the terminal keep
 * theirs, and of two pages side by side only the last used answers.
 */
export function usePageKeys(onKey: (e: KeyboardEvent) => boolean): void {
  const tab = use(TabContext);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (tab !== null && focusedPage(bench.get().layout) !== tab) return;
      const target = e.target as Element;
      if (e.defaultPrevented || target.closest("input, textarea, [contenteditable=true], .a-overlay, .t-view")) return;
      if (onKey(e)) e.preventDefault();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  });
}

/** Nothing else has the focus: the arrows scroll what is read. */
export function focusBody(page: HTMLElement | null): void {
  const now = document.activeElement;
  if (now !== document.body && now !== null) return;
  // The text, before the buttons above it.
  const text = page?.querySelector<HTMLElement>(".a-code, .r-document");
  (text ?? page?.querySelector<HTMLElement>("[tabindex='0']"))?.focus();
}
