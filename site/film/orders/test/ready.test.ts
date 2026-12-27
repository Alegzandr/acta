import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { test } from "node:test";
import { ready } from "../src/ready.ts";

const answer = (open: number) => {
  const response = { statusCode: 0, setHeader() {}, end() {} } as unknown as ServerResponse;
  ready({ size: 10, open })({} as IncomingMessage, response);
  return response.statusCode;
};

test("a pod is ready once its connections are open", () => {
  assert.equal(answer(0), 503);
  assert.equal(answer(9), 503);
  assert.equal(answer(10), 200);
});
