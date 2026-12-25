/** "Export for the client": what goes at the left, and at the right the very sheet that will be written. */
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import type { DocSource } from "../../core/store/client-doc.ts";
import { DOC_FORMATS, type DocFormat } from "../../shared/client-doc.ts";
import { DOC_CSS, docBody } from "../../shared/client-doc-html.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import {
  Button,
  Dialog,
  DialogForm,
  DocDraft,
  FieldNote,
  LoadError,
  Paper,
  PickTree,
  Segmented,
} from "../design/index.ts";
import { Cancel, useSaving } from "../exchange/parts.tsx";
import { useActiveProject } from "../places.ts";
import { Texts } from "./blocks.ts";
import { leftOut, makeDoc, pickRows, preticked, type Span, toggled } from "./model.ts";

const FORMAT_NAMES: Record<DocFormat, string> = { docx: "Word", pdf: "PDF" };

export function ExportForClient({ projectId, onClose }: { projectId: number | undefined; onClose: () => void }) {
  const { t } = useApp();
  const active = useActiveProject();
  const [id] = useState(projectId ?? active);
  // Read once: what an agent writes meanwhile is neither on the sheet nor in the file.
  const [source, setSource] = useState<DocSource | "failed" | null>(null);
  const read = useCallback(async () => {
    if (id === null) return;
    const result = await call("clientDoc.source", { id });
    setSource("ok" in result ? result.ok : "failed");
  }, [id]);
  useEffect(() => void read(), [read]);
  if (!source) return null;
  if (source !== "failed" && source.topics.length + source.questions.length > 0) {
    return <Draft source={source} onClose={onClose} />;
  }
  const title = t("client.title");
  return (
    <Dialog label={title} onClose={onClose}>
      <DialogForm
        title={title}
        text={source !== "failed" && t("client.nothing")}
        actions={<Cancel onClick={onClose} label={t("common.close")} />}
      >
        {source === "failed" && <LoadError onRetry={read} />}
      </DialogForm>
    </Dialog>
  );
}

function Draft({ source, onClose }: { source: DocSource; onClose: () => void }) {
  const { t, preferences } = useApp();
  const { language } = preferences;
  const [span, setSpan] = useState<Span>("all");
  const [format, setFormat] = useState<DocFormat>("docx");
  const [ticked, setTicked] = useState(() => preticked(source));
  const [texts] = useState(() => new Texts());
  const rows = useMemo(() => pickRows(source, span, ticked, texts, t), [source, span, ticked, texts, t]);
  const doc = useMemo(
    () => makeDoc({ source, span, ticked, texts, t, language }),
    [source, span, ticked, texts, t, language],
  );
  const shown = useDeferredValue(doc);
  const html = useMemo(() => shown && docBody(shown), [shown]);
  const { busy, said, save } = useSaving<{ name: string }>("client.failed", onClose, "client.failed");
  const title = t("client.title");

  const submit = () => {
    // Never a sheet that is not on screen yet.
    if (!doc || doc !== shown || busy) return;
    const name = t(span === "week" ? "client.file.week" : "client.file", {
      // The date must stay when the name is cut.
      project: [...source.title].slice(0, 45).join("").trim(),
      date: source.week.to,
    });
    void save(window.acta.exchange.clientDoc({ doc, format, name }), ({ name: file }) => {
      void call("clientDoc.keepLeftOut", { projectId: source.projectId, left: leftOut(source, ticked) });
      return t("client.done", { file });
    });
  };

  return (
    <Dialog size="full" label={title} onClose={() => !busy && onClose()}>
      <DialogForm
        title={title}
        text={t("client.body")}
        onSubmit={submit}
        aside={
          <Segmented
            label={t("client.format")}
            value={format}
            onChange={setFormat}
            options={DOC_FORMATS.map((value) => ({ value, label: FORMAT_NAMES[value] }))}
          />
        }
        actions={
          <>
            <Cancel onClick={onClose} disabled={busy} />
            <Button type="submit" variant="primary" disabled={!doc || busy}>
              {t("client.choose")}
            </Button>
          </>
        }
      >
        <DocDraft
          picks={
            <>
              <Segmented
                label={t("client.span")}
                value={span}
                onChange={setSpan}
                options={[
                  { value: "all", label: t("client.span.all") },
                  { value: "week", label: t("client.span.week") },
                ]}
              />
              <PickTree
                label={t("client.picks")}
                rows={rows}
                onToggle={(row) => setTicked(toggled(source, span, ticked, texts, row))}
              />
              <FieldNote>{t("client.unprotected")}</FieldNote>
              {said}
            </>
          }
        >
          {html === null ? (
            <p className="a-quiet">{t("client.empty")}</p>
          ) : (
            <Paper label={t("client.preview")} html={html} css={DOC_CSS} />
          )}
        </DocDraft>
      </DialogForm>
    </Dialog>
  );
}
