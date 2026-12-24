/** The export of the system's certificates, in a thread of its own: reading them may take a second. */
import tls from "node:tls";
import { parentPort, workerData } from "node:worker_threads";
import { exportRoots } from "../core/net/certs.ts";

const { dataDir } = workerData as { dataDir: string };
parentPort?.postMessage(exportRoots(dataDir, tls.getCACertificates("system"), tls.getCACertificates("bundled")));
