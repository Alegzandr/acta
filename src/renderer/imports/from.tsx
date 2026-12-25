/** "From import I-3", before the line that says who changed a record last. */
import { importId, type RecordRef } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Fact, tip } from "../design/index.ts";
import { openImport } from "./state.ts";

/** `fact`: among the facts of a reader. `before`: what parts it from the text it follows. */
export function FromImport({ record, fact, before }: { record: RecordRef; fact?: boolean; before?: string }) {
  const app = useApp();
  const origin = useQuery("imports.origin", record).data;
  if (!origin) return null;
  const { importId: id, source, key } = origin;
  const text = app.t("meta.from_import", { id: importId(id) });
  const from = key === null ? source : `${source}, ${key}`;
  if (fact) {
    return (
      <Fact tooltip={from} onEdit={() => openImport(app, id)}>
        {text}
      </Fact>
    );
  }
  return (
    <>
      {before}
      <button type="button" onClick={() => openImport(app, id)} {...tip(from)}>
        {text}
      </button>
    </>
  );
}
