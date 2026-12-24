/**
 * `acta mcp`: the MCP server Claude Code starts, on stdio, one JSON-RPC message
 * a line (ADR 0005). Tools only, plain text results. Written by hand: a session
 * keeps one of these running, so it must stay small.
 */
import { createInterface } from "node:readline";
import { toWire } from "../core/error.ts";
import type { Cli } from "./cli.ts";
import { TOOLS, type Tool } from "./tools.ts";

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

interface Request {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const PARSE_ERROR = -32700;

class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

const text = (value: string, isError = false) => ({
  content: [{ type: "text", text: value }],
  ...(isError && { isError }),
});

/** Answers one message, or nothing for a notification. */
export async function answer(cli: Cli, tools: readonly Tool[], request: Request): Promise<object | null> {
  const { id, method, params = {} } = request;
  const reply = async () => {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: PROTOCOLS.find((p) => p === params.protocolVersion) ?? PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "acta", version: cli.version },
        };
      case "ping":
        return {};
      case "tools/list":
        return { tools: tools.map(({ run: _, ...described }) => described) };
      case "tools/call": {
        const tool = tools.find(({ name }) => name === params.name);
        if (!tool) throw new RpcError(INVALID_PARAMS, "unknown tool");
        try {
          return text(await tool.run(cli.store(), (params.arguments ?? {}) as Record<string, unknown>));
        } catch (error) {
          // For the model to read and correct, not a protocol failure.
          return text(toWire(error).message, true);
        }
      }
      default:
        throw new RpcError(METHOD_NOT_FOUND, "method not found");
    }
  };
  if (id === undefined) return null;
  if (typeof method !== "string") return failure(id, new RpcError(INVALID_REQUEST, "invalid request"));
  try {
    return { jsonrpc: "2.0", id, result: await reply() };
  } catch (error) {
    if (error instanceof RpcError) return failure(id, error);
    throw error;
  }
}

const failure = (id: string | number | null, { code, message }: RpcError) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

/** Until Claude Code closes our input. */
export async function serveMcp(cli: Cli): Promise<void> {
  const send = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY })) {
    if (!line.trim()) continue;
    let request: Request;
    try {
      request = JSON.parse(line);
      if (typeof request !== "object" || request === null) throw new SyntaxError("not an object");
    } catch {
      send(failure(null, new RpcError(PARSE_ERROR, "parse error")));
      continue;
    }
    const response = await answer(cli, TOOLS, request);
    if (response) send(response);
  }
}
