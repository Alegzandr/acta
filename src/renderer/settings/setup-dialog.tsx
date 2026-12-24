/** Asks before Acta is added to Claude Code, or taken out of it. */
import { samePlace } from "../../shared/path-text.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Confirm } from "../design/index.ts";
import { useActiveProject, usePlaces } from "../places.ts";
import { setupDialog } from "./state.ts";

export function SetupDialog() {
  const asked = setupDialog.use();
  return asked && (asked === "install" ? <InstallDialog /> : <RemoveDialog />);
}

const close = () => setupDialog.set(null);

function InstallDialog() {
  const { t } = useApp();
  const projectId = useActiveProject();
  const project = usePlaces().trees.find((tree) => tree.project.id === projectId)?.project;
  const folders = useQuery("folders.all", null).data;
  if (!folders) return null;
  const paths = folders.filter((folder) => folder.projectId === projectId).map(({ path }) => path);
  const n = paths.filter((path, i) => paths.findIndex((other) => samePlace(other, path)) === i).length;
  const also = project && n > 0 ? ` ${t("settings.setup.folders", { n, project: project.title })}` : "";
  return (
    <Confirm
      title={t("settings.setup.title")}
      text={t("settings.setup.body") + also}
      confirmLabel={t("settings.setup.confirm")}
      cancelLabel={t("common.cancel")}
      onConfirm={() => {
        close();
        void window.acta.claude.install(projectId);
      }}
      onClose={close}
    />
  );
}

function RemoveDialog() {
  const { t } = useApp();
  return (
    <Confirm
      danger
      title={t("settings.remove.title")}
      text={t("settings.remove.body")}
      confirmLabel={t("settings.remove.confirm")}
      cancelLabel={t("common.cancel")}
      onConfirm={() => {
        close();
        void window.acta.claude.remove();
      }}
      onClose={close}
    />
  );
}
