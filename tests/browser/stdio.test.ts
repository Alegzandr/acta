/** An MCP server on its input and output: a call the client gives up is told so. */
import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { type McpServer, serve } from "../../src/cli/mcp.ts";

function start() {
  const signals: AbortSignal[] = [];
  const server: McpServer = {
    ...{ name: "test", version: "0", tools: [] },
    call: (name, _args, _meta, signal) =>
      new Promise((resolve) => {
        const end = (text: string) => resolve({ content: [{ type: "text", text }] });
        if (name === "quick" || !signal) return end("done");
        signals.push(signal);
        signal.addEventListener("abort", () => end("stopped"));
      }),
  };
  const [input, output] = [new PassThrough(), new PassThrough()];
  const said: { id?: number }[] = [];
  output.on("data", (line) => said.push(JSON.parse(String(line))));
  const ended = serve(server, input, output);
  const send = (message: object) => input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const call = (id: number, name: string) => send({ id, method: "tools/call", params: { name } });
  return { input, said, signals, ended, send, call };
}

it("cancelled, a call is stopped and gets no answer; the others go on", async () => {
  const { input, said, signals, ended, send, call } = start();
  call(1, "slow");
  call(2, "slow");
  send({ method: "notifications/cancelled", params: { requestId: 1 } });
  call(3, "quick");
  await expect.poll(() => said.map(({ id }) => id)).toEqual([3]);
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
  // The client is gone: what waits for the person stops waiting.
  input.end();
  await ended;
  expect(signals[1]?.aborted).toBe(true);
});
