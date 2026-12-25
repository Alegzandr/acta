/**
 * The last gate of the browser: the sites that it never opens (ADR 0010),
 * whatever leads there. Without extensions, a listener of Electron's on every
 * request of a page or a frame. With one, Chromium no longer applies the rules
 * that extensions put on requests, such as the header with which Level up works
 * as another user. The gate is then an extension of Acta's own: a site that one
 * extension refuses is refused, whatever the others allow.
 */
import fs from "node:fs";
import path from "node:path";
import type { Session } from "electron";
import { NEVER_OPENED } from "../../../core/browser/policy.ts";
import { gateRequests } from "../electron-view.ts";

const READY = "acta: closed";
const READY_MS = 5_000;
const FILES = {
  "manifest.json": JSON.stringify({
    ...{ manifest_version: 3, name: "Acta", version: "1", permissions: ["declarativeNetRequest"] },
    background: { service_worker: "worker.js" },
  }),
  "worker.js": `chrome.declarativeNetRequest.updateSessionRules(${JSON.stringify({
    removeRuleIds: [1],
    addRules: [
      {
        ...{ id: 1, priority: 1, action: { type: "block" } },
        condition: { requestDomains: NEVER_OPENED, resourceTypes: ["main_frame", "sub_frame"] },
      },
    ],
  })}).then(() => console.log(${JSON.stringify(READY)}));\n`,
};

export class Gate {
  readonly #session: Session;
  readonly #dir: string;
  #id: string | null = null;

  constructor(session: Session, dir: string) {
    this.#session = session;
    this.#dir = dir;
  }

  /** Before the first extension runs. Throws when it could not: the listener is still there. */
  async toRules(): Promise<void> {
    if (this.#id) return;
    fs.mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    for (const [name, content] of Object.entries(FILES)) fs.writeFileSync(path.join(this.#dir, name), content);
    const { serviceWorkers, extensions } = this.#session;
    const heard = Promise.withResolvers<void>();
    const scopes = new Set<string>();
    const listen = (_event: unknown, { message, versionId }: { message: string; versionId: number }) => {
      if (message !== READY) return;
      scopes.add(serviceWorkers.getInfoFromVersionID(versionId).scope);
      check();
    };
    // Its own words, and not those of a site's worker.
    const check = () => {
      if (this.#id && scopes.has(`chrome-extension://${this.#id}/`)) heard.resolve();
    };
    const late = setTimeout(() => heard.reject(new Error("the gate did not close")), READY_MS);
    serviceWorkers.on("console-message", listen);
    try {
      this.#id = (await extensions.loadExtension(this.#dir)).id;
      check();
      await heard.promise;
      gateRequests(this.#session, false);
    } catch (error) {
      if (this.#id) extensions.removeExtension(this.#id);
      this.#id = null;
      throw error;
    } finally {
      clearTimeout(late);
      serviceWorkers.off("console-message", listen);
    }
  }

  /** Once none runs any more. */
  toRequests(): void {
    if (!this.#id) return;
    gateRequests(this.#session, true);
    this.#session.extensions.removeExtension(this.#id);
    this.#id = null;
  }
}
