/**
 * An MCP server on stdio, one JSON-RPC message a line (ADR 0005). Tools only,
 * no `structuredContent`. Written by hand: a session keeps one of these
 * running, so it must stay small.
 */
import type { Readable, Writable } from "node:stream";
import { lines } from "./cli.ts";

/** The newest first: a client that asks for another gets that one. */
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface ToolInfo {
  name: string;
  description: string;
  inputSchema: object;
  annotations?: { readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint?: boolean };
  _meta?: Record<string, unknown>;
}

export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export interface ToolResult {
  content: Content[];
  /** For the model to read and correct, not a protocol failure. */
  isError?: true;
}

export interface McpServer {
  name: string;
  version: string;
  instructions?: string;
  /** Those the model is offered. */
  tools: readonly ToolInfo[];
  /** Null for a name it does not know. `meta` is what the client says beside the arguments. */
  call(
    name: string,
    args: Record<string, unknown>,
    meta?: Record<string, unknown>,
    /** Aborted when the client cancels the call, or goes away. */
    signal?: AbortSignal,
  ): Promise<ToolResult> | null;
  /** The client has its list of tools. */
  started?(): void;
  /** The client went away. */
  ended?(): Promise<void>;
}

interface Request {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const PARSE_ERROR = -32700;
/** Such a call gets no answer. */
const CANCELLED = "cancelled";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const failure = (id: string | number | null, code: number, message: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

/** Answers one message, or null for a notification. */
export async function answer(server: McpServer, request: Request, signal?: AbortSignal): Promise<object | null> {
  const { id, method } = request;
  const params = isObject(request.params) ? request.params : {};
  if (id === undefined) return null;
  const result = (value: unknown) => ({ jsonrpc: "2.0", id, result: value });
  switch (method) {
    case "initialize":
      return result({
        protocolVersion: PROTOCOLS.find((p) => p === params.protocolVersion) ?? PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: server.name, version: server.version },
        ...(server.instructions && { instructions: server.instructions }),
      });
    case "ping":
      return result({});
    case "tools/list":
      return result({ tools: server.tools });
    case "tools/call": {
      const called = server.call(
        String(params.name),
        isObject(params.arguments) ? params.arguments : {},
        isObject(params._meta) ? params._meta : {},
        signal,
      );
      return called ? result(await called) : failure(id, INVALID_PARAMS, "unknown tool");
    }
    case undefined:
      return failure(id, INVALID_REQUEST, "invalid request");
    default:
      return failure(id, METHOD_NOT_FOUND, "method not found");
  }
}

/** Until the client closes our input. A slow call does not hold the next ones. */
export async function serve(
  server: McpServer,
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Promise<void> {
  const send = (message: object) => output.write(`${JSON.stringify(message)}\n`);
  const running = new Set<Promise<void>>();
  const calls = new Map<unknown, AbortController>();
  const handle = async (request: Request) => {
    if (request.method === "notifications/cancelled") calls.get(request.params?.requestId)?.abort(CANCELLED);
    const call = new AbortController();
    if (request.id !== undefined) calls.set(request.id, call);
    const response = await answer(server, request, call.signal);
    if (calls.get(request.id) === call) calls.delete(request.id);
    if (response && call.signal.reason !== CANCELLED) send(response);
    if (request.method === "tools/list") server.started?.();
  };
  // Claude Code may be gone before the last answer.
  output.on("error", () => {});
  for await (const line of lines(input)) {
    if (!line.trim()) continue;
    let request: unknown;
    try {
      request = JSON.parse(line);
    } catch {}
    if (!isObject(request)) {
      send(failure(null, PARSE_ERROR, "parse error"));
      continue;
    }
    const handled = handle(request).finally(() => running.delete(handled));
    running.add(handled);
  }
  // What the memory was told is written all the same: only a call that waits for someone reads it.
  for (const call of calls.values()) call.abort();
  await Promise.all(running);
  await server.ended?.();
}
