/** Opens one PKCS#12 bundle in a process of its own, which its parent ends when that takes too long. */
import { type BundleRequest, openBundle } from "../../core/vault/file.ts";

process.parentPort.once("message", ({ data }) => {
  const { bytes, password } = data as BundleRequest;
  process.parentPort.postMessage(openBundle(Buffer.from(bytes), Buffer.from(password)));
});
