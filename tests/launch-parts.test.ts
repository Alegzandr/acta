/** The launch in parts: what the page asks too soon, and what the main process's files share. */
import path from "node:path";
import { type BuildOptions, build } from "esbuild";
import { expect, test, vi } from "vitest";
// @ts-expect-error: a script, without types.
import { mainBuilds } from "../scripts/build.mjs";
import type { Bridge } from "../src/shared/ipc.ts";

test("what the page asks waits until the main process can answer, then goes at once", async () => {
  const sent: string[] = [];
  let letAsk = () => {};
  let bridge: Bridge | undefined;
  vi.doMock("electron", () => ({
    contextBridge: {
      exposeInMainWorld: (_name: string, given: Bridge) => {
        bridge = given;
      },
    },
    webUtils: {},
    ipcRenderer: {
      invoke: (channel: string, ...args: unknown[]) => {
        sent.push([channel, ...args.map((arg) => String(arg))].join(" "));
        return channel === "opened" ? new Promise<void>((done) => (letAsk = done)) : Promise.resolve(channel);
      },
    },
  }));
  await import("../src/preload/preload.ts");
  const answers = Promise.all([bridge?.zoom(), bridge?.info()]);
  expect(sent).toEqual(["opened"]);
  letAsk();
  expect(await answers).toEqual(["zoom", "info"]);
  // Emptied as soon as it is sent.
  void bridge?.voice.phrase("take" as never, new Float32Array([1, 2]));
  expect(sent).toEqual(["opened", "zoom", "info", "voice.phrase take 1,2"]);
});

test("the main process has one log and one set of preferences, whatever file asks", async () => {
  const holders = { "src/main/log.ts": [] as string[], "src/main/preferences.ts": [] as string[] };
  const parts = (mainBuilds(false) as (BuildOptions & { outfile: string })[]).filter(({ outfile }) =>
    /main\/(main|start|home|log)\.cjs$/.test(outfile),
  );
  expect(parts).toHaveLength(4);
  for (const options of parts) {
    const { metafile } = await build({ ...options, metafile: true, write: false });
    for (const [file, found] of Object.entries(holders))
      if (metafile?.inputs[file]) found.push(path.basename(options.outfile));
  }
  expect(holders).toEqual({ "src/main/log.ts": ["log.cjs"], "src/main/preferences.ts": ["home.cjs"] });
});
