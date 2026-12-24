/** Images and texts over the page, never written to the disk. */
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { Attachment } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Button, Dialog, IconButton } from "../design/index.ts";
import { layer, useFileActions } from "./actions.ts";
import { blobOf } from "./images.ts";
import { fileDetail, middleName, TEXT_VIEW_BYTES, textView } from "./model.ts";

const NAME_MAX = 60;
const PAN = 80;

type Content = { kind: "image"; url: string } | { kind: "text"; text: string; cut: boolean } | { kind: "failed" };

function useContent({ id, kind, mediaType, size }: Attachment): Content | null {
  const [shown, setShown] = useState<{ id: number; content: Content } | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let gone = false;
    void call("files.content", kind === "text" ? { id, max: TEXT_VIEW_BYTES } : { id }).then((result) => {
      if (gone) return;
      const show = (content: Content) => setShown({ id, content });
      if ("error" in result) return show({ kind: "failed" });
      if (kind === "text") return show({ kind: "text", ...textView(result.ok, size) });
      url = URL.createObjectURL(blobOf(result.ok, mediaType));
      show({ kind: "image", url });
    });
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, kind, mediaType, size]);
  return shown?.id === id ? shown.content : null;
}

export function Viewer({ files, at }: { files: Attachment[]; at: number }) {
  const { t, info, preferences } = useApp();
  const actions = useFileActions();
  const [actual, setActual] = useState(false);
  const body = useRef<HTMLElement>(null);
  const file = files[at] as Attachment;
  const close = () => layer.set(null);
  const go = (by: -1 | 1) => {
    if (!files[at + by]) return;
    setActual(false);
    layer.set({ kind: "viewer", files, at: at + by });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const mod = info.platform === "darwin" ? e.metaKey : e.ctrlKey;
    const pan = { ArrowLeft: [-PAN, 0], ArrowRight: [PAN, 0], ArrowUp: [0, -PAN], ArrowDown: [0, PAN] }[e.key];
    if (mod && e.key.toLowerCase() === "s") actions.saveAs(file);
    else if (mod && e.key.toLowerCase() === "a" && file.kind === "text" && body.current) {
      getSelection()?.selectAllChildren(body.current);
    } else if (mod || e.altKey) return;
    else if (e.shiftKey && pan) body.current?.scrollBy(pan[0] as number, pan[1] as number);
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "ArrowRight") go(1);
    else if (e.key === "0" && file.kind === "image") setActual(!actual);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <Dialog label={file.name} light onClose={close}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys of the whole dialog */}
      <div className="f-viewer" onKeyDown={onKeyDown}>
        <div className="f-viewer-head">
          <span className="f-viewer-name a-truncate">{middleName(file.name, NAME_MAX)}</span>
          <span className="f-size">{fileDetail(preferences.language, file)}</span>
          {file.kind === "image" && (
            <Button variant="ghost" onClick={() => setActual(!actual)}>
              {t(actual ? "attach.fit" : "attach.actual")}
            </Button>
          )}
          {files.length > 1 && (
            <>
              <span className="f-size">{t("attach.position", { i: at + 1, n: files.length })}</span>
              <IconButton
                icon={ChevronLeft}
                compact
                label={t("attach.prev")}
                disabled={at === 0}
                onClick={() => go(-1)}
              />
              <IconButton
                icon={ChevronRight}
                compact
                label={t("attach.next")}
                disabled={at === files.length - 1}
                onClick={() => go(1)}
              />
            </>
          )}
          <Button variant="ghost" onClick={() => actions.saveAs(file)}>
            {t("attach.save_as")}
          </Button>
          <IconButton icon={X} compact label={t("common.close")} onClick={close} />
        </div>
        <Shown key={file.id} file={file} body={body} actual={actual} onToggle={() => setActual(!actual)} />
      </div>
    </Dialog>
  );
}

interface ShownProps {
  file: Attachment;
  body: React.RefObject<HTMLElement | null>;
  actual: boolean;
  onToggle(): void;
}

function Shown({ file, body, actual, onToggle }: ShownProps) {
  const { t } = useApp();
  const content = useContent(file);
  const [failed, setFailed] = useState(false);
  const pan = (e: PointerEvent<HTMLElement>) => {
    if (actual && e.buttons === 1) e.currentTarget.scrollBy(-e.movementX, -e.movementY);
  };
  if (failed || content?.kind === "failed") {
    return <p className="f-line">{t(file.kind === "image" ? "viewer.image_failed" : "viewer.gone")}</p>;
  }
  if (content?.kind === "text") {
    return (
      <>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrolled with the keys */}
        <pre ref={body as React.RefObject<HTMLPreElement>} className="f-text" tabIndex={0} data-autofocus>
          {content.text}
        </pre>
        {content.cut && <p className="f-line">{t("attach.truncated")}</p>}
      </>
    );
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the button of the head does the same
    <div
      ref={body as React.RefObject<HTMLDivElement>}
      className="f-image"
      data-actual={actual || undefined}
      onDoubleClick={onToggle}
      onPointerMove={pan}
    >
      {content && <img src={content.url} alt={file.name} draggable={false} onError={() => setFailed(true)} />}
    </div>
  );
}
