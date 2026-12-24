import type { WireError } from "../../core/error.ts";
import { useApp } from "../context.ts";
import { PageState } from "../design/index.ts";

/** The database could not be opened. Nothing was changed on the disk. */
export function OpenError({ error }: { error: WireError }) {
  const { t } = useApp();
  return <PageState title={t("keyloss.title")} text={error.message} />;
}
