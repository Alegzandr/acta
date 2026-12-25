/** What Claude Code has just filled a project with, on its page, until the person closes it. */
import { Import, X } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import { Button, IconButton, Notice, tip } from "../design/index.ts";
import { closeNotice } from "./actions.ts";
import { noticeText } from "./model.ts";
import { openImport, undoDialog } from "./state.ts";

/** Null while there is nothing to tell, or without a project. */
export function useImportNotice(projectId: number | null): ReactNode {
  const app = useApp();
  const { t } = app;
  const one = useQuery("imports.notice", { id: projectId ?? 0 }).data;
  const id = one?.id;
  const writtenAt = one?.writtenAt;
  // The page is where the project's dot leads. A later part of the import brings it back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (id === undefined) return;
    const mark = () => {
      if (document.hasFocus()) void call("imports.seen", { id });
    };
    mark();
    window.addEventListener("focus", mark);
    return () => window.removeEventListener("focus", mark);
  }, [id, writtenAt]);
  if (!one) return null;
  return (
    <Notice
      icon={Import}
      actions={
        <>
          <Button
            variant="ghost"
            compact
            onClick={() => {
              closeNotice(one.id);
              openImport(app, one.id);
            }}
          >
            {t("imports.show")}
          </Button>
          <Button variant="ghost" compact disabled={one.blocked !== null} onClick={() => undoDialog.set(one.id)}>
            {t("imports.undo")}
          </Button>
          <IconButton icon={X} compact label={t("common.dismiss")} onClick={() => closeNotice(one.id)} />
        </>
      }
    >
      <span {...(one.folderPath ? tip(one.folderPath) : {})}>{noticeText(t, one)}</span>
    </Notice>
  );
}
