/**
 * The day's maintenance, and the snapshot before an import, in a thread of its own with its own connection: the
 * snapshot copies the whole database, seconds with many attached files, and
 * the window must keep answering. Runs once, says what it did and ends.
 */
import { parentPort, workerData } from "node:worker_threads";
import { refId } from "../core/model.ts";
import { setNativeDir } from "../core/native.ts";
import { userStore } from "../core/open.ts";
import { dailyMaintenance } from "../core/store/maintenance.ts";
import { Store } from "../core/store/store.ts";
import { errorKind } from "./log.ts";

/** The key is not passed: the thread asks the system for it, as the app did. */
export interface MaintenanceInput {
  job: "daily" | "import";
  released: boolean;
  /** Where a packaged app has its native modules. */
  nativeDir: string | null;
}

export interface MaintenanceDone {
  /** The page has something to read again. */
  changed: boolean;
  /** For the log: never content. */
  log: string[];
  /** Nothing was done, and why. */
  failed: string | null;
}

function run({ job, released, nativeDir }: MaintenanceInput): MaintenanceDone {
  if (nativeDir) setNativeDir(nativeDir);
  let store: Store | null = null;
  try {
    store = Store.open(userStore({ released }));
    if (job === "import") {
      store.snapshot("import");
      return { changed: false, log: [], failed: null };
    }
    const trash = dailyMaintenance(store)?.trash;
    return {
      failed: null,
      changed: Object.keys(trash?.counts ?? {}).length > 0,
      log: (trash?.failed ?? []).map(({ record, why }) => `trash: ${refId(record)} stays (${why})`),
    };
  } catch (error) {
    return { changed: false, log: [`maintenance: ${errorKind(error)}`], failed: errorKind(error) };
  } finally {
    store?.close();
  }
}

parentPort?.postMessage(run(workerData as MaintenanceInput));
