/**
 * Opening a PKCS#12 bundle runs the work its file asks for, part of which only
 * shows once the rest is open. So it runs apart, for a few seconds at most.
 */
import path from "node:path";
import { utilityProcess } from "electron";
import type { OpenBundle, OpenedBundle } from "../../core/vault/file.ts";

const WAIT_MS = 10_000;

/** What was sent and what comes back stay in memory. A bundle that takes too long reads as one of an unknown form. */
export const openBundleApart: OpenBundle = (bytes, password) =>
  new Promise((resolve) => {
    const child = utilityProcess.fork(path.join(__dirname, "bundle.cjs"), [], {
      serviceName: "Acta Certificate Reader",
      stdio: "ignore",
    });
    const over = (opened: OpenedBundle) => {
      clearTimeout(timer);
      resolve(opened);
      child.kill();
    };
    const timer = setTimeout(() => over({ cert: null }), WAIT_MS);
    child.once("message", over);
    child.once("exit", () => over({ cert: null }));
    child.postMessage({ bytes, password });
  });
