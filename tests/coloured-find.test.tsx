// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { CodeLine } from "../src/renderer/design/components/viewer.tsx";
import { Colours, pack } from "../src/renderer/repo/colour-lines.ts";

test("find reaches a match over several colours, and never what is said after a cut line", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("Highlight", class {});
  vi.stubGlobal("CSS", { highlights: new Map() });
  Object.assign(window, { acta: { onChanged: () => {} } });
  const { LineText } = await import("../src/renderer/repo/colours.tsx");
  const { drawnLines } = await import("../src/renderer/repo/find.tsx");
  const text = "const port = 8080;";
  const colours = new Colours(text, await pack(text, "ts"));
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () =>
    createRoot(host).render(
      <CodeLine number={1} row={0}>
        <LineText colours={colours} row={0} text={text} />
        <span className="r-cut">cut here</span>
      </CodeLine>,
    ),
  );
  expect(host.querySelector("[data-k=keyword]")?.textContent).toBe("const");
  const found = (column: number, length: number) =>
    drawnLines(host, [[0, column]], 0, length).all.map((range) => range.toString());
  expect(found(3, 5)).toEqual(["st po"]);
  expect(found(11, 7)).toEqual(["= 8080;"]);
  expect(found(18, 3)).toEqual([]);
});
