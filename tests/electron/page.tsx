/** What only a real page can tell: the selection of a transcript, the status bar when it is short, and Esc in a dialog. Run by `web-views.ts`. */
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Dialog, StatusBar, StatusItem, TranscriptRow } from "../../src/renderer/design/index.ts";
import { linesOf } from "../../src/renderer/transcripts/model.ts";
import { BLOCK, chosenText } from "../../src/renderer/transcripts/selection.ts";
import "../../src/renderer/design/index.css";

function same(got: unknown, wanted: unknown, what: string): void {
  if (got !== wanted) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
}

const host = document.body.appendChild(document.createElement("div"));
const root = createRoot(host);

function selection(): void {
  const source = Array.from(
    { length: 200 },
    (_, i) => `[00:00:${String(i % 60).padStart(2, "0")}] Alexandre: line ${i}`,
  );
  const text = linesOf(source.join("\n"));
  const { lines } = text;
  const blocks = [0, 1, 2, 3].map((at) => ({ at, lines: lines.slice(at * BLOCK, (at + 1) * BLOCK) }));
  flushSync(() =>
    root.render(
      <>
        <h1>Title</h1>
        <section>
          {blocks.map(({ at, lines }) => (
            // The two in the middle are not drawn.
            <div key={at}>
              {(at === 0 || at === 3) && lines.map((line) => <TranscriptRow key={line.id} line={line} timed />)}
            </div>
          ))}
        </section>
        <p id="after">After</p>
      </>,
    ),
  );
  const box = host.querySelector("section") as HTMLElement;
  const words = (row: number) => box.querySelector(`[data-row="${row}"] p`)?.firstChild as Node;
  const chosen = (from: [Node, number], to: [Node, number]) => {
    window.getSelection()?.setBaseAndExtent(...from, ...to);
    return chosenText(box, text);
  };
  const title = host.querySelector("h1")?.firstChild as Node;
  const after = host.querySelector("#after")?.firstChild as Node;
  const count = (copied: string | null) => copied?.split("\n").length;

  same(chosen([words(3), 0], [words(3), 4]), "line", "a part of a line");
  same(chosen([words(3), 4], [words(3), 0]), "line", "backwards");
  same(count(chosen([words(3), 0], [words(160), 3])), 158, "across blocks that are not drawn");
  same(
    chosen([words(3), 0], [words(160), 3])?.split("\n")[100],
    "0:43 Alexandre: line 103",
    "a line that is not drawn",
  );
  same(count(chosen([title, 1], [words(160), 3])), 161, "from above the text");
  same(count(chosen([words(3), 0], [after, 2])), 197, "to below the text");
  same(count(chosen([title, 1], [after, 2])), 200, "from above to below");
  same(chosen([after, 0], [after, 3]), null, "outside of the text");
  const time = box.querySelector('[data-row="5"] .a-line-time')?.firstChild as Node;
  same(count(chosen([time, 1], [words(6), 6])), 2, "from the time");
}

function statusBar(): void {
  const steps: string[] = [];
  let last = -1;
  for (let width = 700; width >= 40; width -= 10) {
    host.style.width = `${width}px`;
    flushSync(() =>
      root.render(
        <StatusBar key={width} end={<StatusItem gives="version">0.8.0</StatusItem>}>
          <StatusItem gives="usage">Usage of Alexandre</StatusItem>
          <StatusItem gives="words">Synchronised</StatusItem>
          <StatusItem gives="count" count={2}>
            2 files being edited
          </StatusItem>
          <StatusItem>100%</StatusItem>
        </StatusBar>,
      ),
    );
    const bar = host.querySelector("footer") as HTMLElement;
    const given = Number(bar.dataset.given);
    if (given < last) throw new Error(`the bar takes back at ${width} px`);
    if (given <= 4) same(bar.scrollWidth <= bar.clientWidth, true, `all fits at ${width} px, step ${given}`);
    if (given !== last) steps.push(String(given));
    last = given;
  }
  same(steps.join(), "0,1,2,3,4,5", "the steps of the status bar");
}

let asked = 0;

Object.assign(window, {
  /** A dialog that refuses to close, as one that writes does. */
  busyDialog() {
    const field = <input onKeyDown={(e) => e.stopPropagation()} />;
    flushSync(() =>
      root.render(
        <Dialog label="Import" onClose={() => asked++}>
          <button type="button">Alexandre</button>
          {field}
        </Dialog>,
      ),
    );
  },
  dialogState: () => [document.querySelector("dialog")?.matches(":modal"), asked].join(),
  check: () => {
    try {
      selection();
      statusBar();
      return "ok";
    } catch (error) {
      return String(error);
    }
  },
});
