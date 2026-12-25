/** The menu of a file, its viewer and what is asked once before another app opens it. Mounted once. */
import { lazy, Suspense } from "react";
import { flushSync } from "react-dom";
import { useApp } from "../context.ts";
import { Button, Dialog, DialogForm, Menu } from "../design/index.ts";
import { entriesOf, runAt } from "../vault/use-menu.tsx";
import { layer, useFileActions } from "./actions.ts";
import { useCopyNews } from "./copies.tsx";

const Viewer = lazy(() => import("./viewer.tsx").then((module) => ({ default: module.Viewer })));

export function FilesLayer() {
  const { t, setPreferences } = useApp();
  const actions = useFileActions();
  const shown = layer.use();
  useCopyNews();
  const close = () => layer.set(null);
  switch (shown?.kind) {
    case "viewer":
      return (
        <Suspense>
          <Viewer files={shown.files} at={shown.at} />
        </Suspense>
      );
    case "menu": {
      const items = actions.items(shown.file, shown.siblings, shown.versions);
      return (
        <Menu
          label={shown.file.name}
          anchor={shown.anchor}
          items={entriesOf(items)}
          onClose={close}
          onPick={(id) => {
            // The menu gives the focus back as it goes; only then may the action take it.
            flushSync(close);
            runAt(items, id);
          }}
        />
      );
    }
    case "ask": {
      const open = () => {
        close();
        setPreferences({ openNoticeSeen: true });
        void actions.openNow(shown.file, shown.versionId);
      };
      return (
        <Dialog label={t("attach.open_title")} onClose={close}>
          <DialogForm
            title={t("attach.open_title")}
            text={t("attach.open_notice")}
            onSubmit={open}
            actions={
              <>
                <Button onClick={close}>{t("common.cancel")}</Button>
                <Button type="submit" variant="primary" data-autofocus>
                  {t("common.open")}
                </Button>
              </>
            }
          />
        </Dialog>
      );
    }
    default:
      return null;
  }
}
