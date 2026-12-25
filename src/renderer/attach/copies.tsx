/** Files open in another app: what comes back from there is said, and listed in the status bar. */
import { ExternalLink } from "lucide-react";
import { useEffect, useRef } from "react";
import type { OpenCopyState } from "../../shared/files.ts";
import { useApp } from "../context.ts";
import { StatusItem } from "../design/index.ts";
import { store } from "../store.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { reasonText } from "./actions.ts";

const copies = store<OpenCopyState[]>([]);
window.acta.files.onCopies(copies.set);
const atStart = window.acta.files.copies().then((kept) => {
  copies.set(kept);
  return kept;
});

function useDone() {
  const { t, toast, preferences } = useApp();
  return async ({ key, name }: { key: number; name: string }) => {
    const outcome = await window.acta.files.done(key);
    if (outcome === "busy") toast(t("attach.edit_busy", { file: name }), "error");
    else if (outcome !== "done") {
      toast(
        t("attach.sync_failed", { name, reason: reasonText(t, preferences.language, name, outcome) }).trim(),
        "error",
      );
    }
  };
}

/** Says what the other apps saved, and asks whether that is all once the person is back. */
export function useCopyNews(): void {
  const { t, toast, preferences } = useApp();
  const done = useDone();
  const saved = useRef<number | null>(null);
  const latest = useRef({ t, toast, done, language: preferences.language });
  latest.current = { t, toast, done, language: preferences.language };
  useEffect(() => {
    void atStart.then((kept) => {
      const n = kept.filter(({ unsaved }) => unsaved).length;
      if (n > 0) latest.current.toast(latest.current.t("attach.recover_kept", { n }), "error");
    });
    const stop = window.acta.files.onCopyEvent((event) => {
      const { t, toast, language } = latest.current;
      if (event.kind === "saved") {
        saved.current = event.key;
        toast(t("attach.saved_back", { note: event.to }));
      } else if (event.kind === "failed") {
        const { name } = event;
        toast(t("attach.sync_failed", { name, reason: reasonText(t, language, name, event.reason) }).trim(), "error");
      } else if (saved.current === event.key) saved.current = null;
    });
    const back = () => {
      const copy = copies.get().find(({ key }) => key === saved.current);
      saved.current = null;
      if (!copy) return;
      const { t, toast, done } = latest.current;
      toast(t("attach.edit_prompt", { file: copy.name }), { label: t("attach.edit_done"), run: () => void done(copy) });
    };
    window.addEventListener("focus", back);
    return () => {
      stop();
      window.removeEventListener("focus", back);
    };
  }, []);
}

export function CopiesStatus() {
  const { t } = useApp();
  const open = copies.use();
  const done = useDone();
  const [menu, openMenu] = useMenu();
  if (open.length === 0) return null;
  const actions = ({ key, name, refused }: OpenCopyState): MenuAction[] => {
    const finish = { label: t("attach.editing_done", { file: name }), run: () => void done({ key, name }) };
    if (!refused) return [finish];
    return [
      { label: t("attach.editing_show", { file: name }), run: () => void window.acta.files.showCopy(key) },
      finish,
      {
        label: t("attach.editing_discard", { file: name }),
        danger: true,
        run: () => void window.acta.files.discard(key),
      },
    ];
  };
  return (
    <>
      <StatusItem
        icon={ExternalLink}
        gives="count"
        count={open.length}
        tone={open.some(({ refused }) => refused) ? "warning" : undefined}
        tooltip={open.map(({ name }) => name).join(", ")}
        onClick={(at) => openMenu(at, t("attach.editing", { n: open.length }), open.flatMap(actions))}
      >
        {t("attach.editing", { n: open.length })}
      </StatusItem>
      {menu}
    </>
  );
}
