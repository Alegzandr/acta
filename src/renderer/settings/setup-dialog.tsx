/** Asks before Acta is added to an agent or taken out of it, and before an agent is turned on or off. */
import { named } from "../../shared/i18n/index.ts";
import { samePlace } from "../../shared/path-text.ts";
import { ABOUT, type Provider } from "../../shared/providers.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Confirm } from "../design/index.ts";
import { useActiveProject, usePlaces } from "../places.ts";
import { setupDialog } from "./state.ts";

export function SetupDialog() {
  const asked = setupDialog.use();
  if (!asked) return null;
  const Asked = DIALOGS[asked.ask];
  return <Asked agent={asked.agent} />;
}
const aboutOf = (agent: Provider) => ({ ...named(agent), program: ABOUT[agent].program });

const close = () => setupDialog.set(null);

function InstallDialog({ agent }: { agent: Provider }) {
  const { t } = useApp();
  const projectId = useActiveProject();
  const project = usePlaces().trees.find((tree) => tree.project.id === projectId)?.project;
  const folders = useQuery("folders.all", null).data;
  if (!folders) return null;
  const paths = folders.filter((folder) => folder.projectId === projectId).map(({ path }) => path);
  const n = paths.filter((path, i) => paths.findIndex((other) => samePlace(other, path)) === i).length;
  const isClaude = agent === "claude";
  const about = aboutOf(agent);
  const also = isClaude && project && n > 0 ? ` ${t("settings.setup.folders", { n, project: project.title })}` : "";
  return (
    <Confirm
      title={t("settings.setup.title", about)}
      text={t(isClaude ? "settings.setup.body" : "settings.setup.body.other", about) + also}
      confirmLabel={t("settings.setup.confirm")}
      cancelLabel={t("common.cancel")}
      onConfirm={() => {
        close();
        void window.acta.agents.install(agent, projectId);
      }}
      onClose={close}
    />
  );
}

function RemoveDialog({ agent }: { agent: Provider }) {
  const { t } = useApp();
  const about = aboutOf(agent);
  return (
    <Confirm
      danger
      title={t("settings.remove.title", about)}
      text={t(agent === "claude" ? "settings.remove.body" : "settings.remove.body.other", about)}
      confirmLabel={t("settings.remove.confirm")}
      cancelLabel={t("common.cancel")}
      onConfirm={() => {
        close();
        void window.acta.agents.remove(agent);
      }}
      onClose={close}
    />
  );
}

/** Claude Code's setup changes its settings, and asks for itself. */
function AddDialog({ agent }: { agent: Provider }) {
  const { t, setPreferences } = useApp();
  const projectId = useActiveProject();
  const about = aboutOf(agent);
  return (
    <Confirm
      title={t("settings.agent_add.title", about)}
      text={t(`settings.agent_add.body.${agent}`, about)}
      confirmLabel={t("settings.agent_add.confirm")}
      cancelLabel={t("common.cancel")}
      onConfirm={() => {
        close();
        setPreferences(({ providers }) => ({ providers: [...new Set([...providers, agent])] }));
        if (agent !== "claude") void window.acta.agents.install(agent, projectId);
      }}
      onClose={close}
    />
  );
}

function OffDialog({ agent }: { agent: Provider }) {
  const { t, toast, setPreferences } = useApp();
  const about = aboutOf(agent);
  return (
    <Confirm
      danger
      title={t("settings.agent_off.title", about)}
      text={t("settings.agent_off.body", about)}
      confirmLabel={t("settings.agent_off.confirm")}
      cancelLabel={t("common.cancel")}
      onConfirm={() => {
        close();
        void window.acta.agents.remove(agent).then((done) => done || toast(t("settings.agent_off.left", about)));
        setPreferences(({ providers }) => ({ providers: providers.filter((one) => one !== agent) }));
      }}
      onClose={close}
    />
  );
}

const DIALOGS = { install: InstallDialog, remove: RemoveDialog, add: AddDialog, off: OffDialog };
