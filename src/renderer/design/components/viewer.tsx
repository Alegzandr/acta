import type { CSSProperties, ReactNode } from "react";

type ViewerProps = {
  /** The working folder, then the path inside it. */
  folder: string;
  path: string;
  /** Lines and size, or what the change is. Find takes their place. */
  facts?: ReactNode;
  /** Previous and next change, Rendered or Source, history, more. */
  tools?: ReactNode;
  /** Deleted since, or too large to read whole. */
  notice?: ReactNode;
  children: ReactNode;
};

/** The tab that shows a file, or what a commit did to it. */
export function Viewer({ folder, path, facts, tools, notice, children }: ViewerProps) {
  return (
    <main className="a-viewer">
      <div className="a-viewer-head">
        <span className="a-viewer-folder a-truncate">{folder}</span>
        <span className="a-viewer-path a-truncate">{path}</span>
        {facts && <span className="a-viewer-facts a-num">{facts}</span>}
        {tools && <span className="a-viewer-tools">{tools}</span>}
      </div>
      {notice}
      {children}
    </main>
  );
}

/** Lines of 20, virtualised by the app. The line numbers stay when it scrolls sideways. */
export function Code({ digits, children }: { digits: number; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region is read with the keyboard
    <section className="a-code a-selectable" tabIndex={0} style={{ "--digits": `${digits}ch` } as CSSProperties}>
      <div className="a-code-lines">{children}</div>
    </section>
  );
}

export function CodeLine({ number, children }: { number: number; children?: ReactNode }) {
  return (
    <div className="a-code-line">
      <span className="a-code-gutter">
        <span data-line={number} />
      </span>
      <span className="a-code-text">{children}</span>
    </div>
  );
}

const SIGN = { added: "+", removed: "−", context: "" };

type DiffLineProps = { kind: keyof typeof SIGN; before?: number; after?: number; children?: ReactNode };

export function DiffLine({ kind, before, after, children }: DiffLineProps) {
  return (
    <div className="a-code-line" data-kind={kind}>
      <span className="a-code-gutter">
        <span data-line={before} />
        <span data-line={after} />
      </span>
      <span className="a-code-sign">{SIGN[kind]}</span>
      <span className="a-code-text">{children}</span>
    </div>
  );
}

/** Git's own header of a change: "@@ -12,7 +12,9 @@ fn resize". */
export function DiffHunk({ children }: { children: string }) {
  return <div className="a-code-hunk">{children}</div>;
}

type ImageDiffProps = { before?: ReactNode; after?: ReactNode; beforeLabel: string; afterLabel: string };

export function ImageDiff({ before, after, beforeLabel, afterLabel }: ImageDiffProps) {
  return (
    <div className="a-image-diff">
      {before && (
        <figure>
          <figcaption>{beforeLabel}</figcaption>
          {before}
        </figure>
      )}
      {after && (
        <figure>
          <figcaption>{afterLabel}</figcaption>
          {after}
        </figure>
      )}
    </div>
  );
}
