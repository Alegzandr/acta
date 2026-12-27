import type { IncomingMessage, Server, ServerResponse } from "node:http";

interface Pool {
  size: number;
  open: number;
}

/** Traffic comes only once every connection to the database is open. */
export function ready(pool: Pool) {
  return (_request: IncomingMessage, response: ServerResponse): void => {
    const waiting = pool.size - pool.open;
    response.statusCode = waiting === 0 ? 200 : 503;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ready: waiting === 0, waiting }));
  };
}

/** Kubernetes restarts a pod that fails this one: it must not depend on the database. */
export function health(_request: IncomingMessage, response: ServerResponse): void {
  response.statusCode = 200;
  response.end("ok");
}
