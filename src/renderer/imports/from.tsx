/** "From import I-3", before the line that says who changed a record last. */
import { importId, type RecordRef } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { tip } from "../design/index.ts";
import { openImport } from "./state.ts";

export function FromImport({ record }: { record: RecordRef }) {
  const app = useApp();
  const origin = useQuery("imports.origin", record).data;
  if (!origin) return null;
  const { importId: id, source, key } = origin;
  return (
    <button type="button" onClick={() => openImport(app, id)} {...tip(key === null ? source : `${source}, ${key}`)}>
      {app.t("meta.from_import", { id: importId(id) })}
    </button>
  );
}
