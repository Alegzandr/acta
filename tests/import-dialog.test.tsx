// @vitest-environment jsdom
/** An import that is being written goes to its end: its dialog stays until then. */
import { act } from "react";
import { expect, test } from "vitest";
import { emptyReport } from "../src/core/exchange/place.ts";
import { button, click, type, world } from "./page.tsx";

test("an import being written cannot be left", async () => {
  const { draw, exchange, settle } = await world();
  const opened = { exportedAt: 0, version: 1, projects: 1, places: null, vault: { opened: true } };
  exchange.openImport = async () => ({
    ok: { ...opened, report: emptyReport(), changes: JSON.stringify({ rows: [], elsewhere: [] }) },
  });
  let written = (_: unknown) => {};
  exchange.import = () => new Promise((done) => (written = done));
  const { Import } = await import("../src/renderer/exchange/import.tsx");
  let closed = 0;
  await draw(<Import name="acta.backup" refused={null} onClose={() => closed++} />);
  await type(document.querySelector("input"), "made-up passphrase");
  await click(document.querySelector("[type=submit]"));
  const leave = () =>
    act(async () => void document.querySelector("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true })));
  expect(button("Cancel")?.disabled).toBe(false);
  await click(button("Import"));
  expect(button("Cancel")?.disabled).toBe(true);
  await leave();
  expect(closed).toBe(0);
  written({ ok: null });
  await settle();
  expect(closed).toBe(1);
});
