/** Its own bundle: what parses attached files, in a thread that can be stopped. */
import { parentPort, workerData } from "node:worker_threads";
import { imageForModel } from "../core/readers/image.ts";
import { readPdf } from "../core/readers/pdf.ts";
import type { ReaderJob } from "./readers.ts";

const job = workerData as ReaderJob;
const bytes = Buffer.from(job.bytes);
const read = job.kind === "pdf" ? readPdf(bytes, job.pages) : Promise.resolve(imageForModel(bytes, job.side));
void read.then((answer) => parentPort?.postMessage(answer));
