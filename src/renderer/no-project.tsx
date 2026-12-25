/** In the place of what a project holds, while there is none: the way to the first one. */
import { useApp } from "./context.ts";
import { Button, PageState } from "./design/index.ts";
import { startFromFolder } from "./start-folder.ts";

export function NoProject() {
  const app = useApp();
  return (
    <PageState
      title={app.t("tree.empty")}
      action={<Button onClick={() => void startFromFolder(app)}>{app.t("firstrun.choose")}</Button>}
    />
  );
}
