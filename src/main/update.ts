/**
 * Update at launch (ADR 0004): never prompts. The feed gets 2 s and the
 * download 5 s; within them the update is applied and Acta restarts before its
 * window opens. Past them the window opens, the download goes on, and the
 * package is applied at the next launch.
 *
 * The feed and the package come through Chromium's network stack (`fetch` of
 * the `net` module), which knows the system's proxy and certificates
 * (ADR 0019), into a directory that Velopack then reads as its source. Only the
 * full package is offered: Velopack applies a delta without checking what it
 * is applied to.
 *
 * A launch the updater itself started never applies, or a failed apply would
 * loop without a window.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CHECK_BUDGET_MS = 2_000;
export const DOWNLOAD_BUDGET_MS = 5_000;
const FEED_TIMEOUT_MS = 10_000;
const PACKAGE_TIMEOUT_MS = 15 * 60_000;

export const RELEASES_URL = "https://github.com/Alegzandr/acta/releases/latest/download/";

interface Asset {
  PackageId: string;
  Version: string;
  Type: string;
  FileName: string;
  SHA256: string;
  Size: number;
}

type Fetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

/** What the launch needs of an installed app; Velopack's, or a test's. */
export interface Installed {
  version: string;
  /** Applies the newest package in `dir` and restarts. Exits the process. */
  apply(dir: string): Promise<void>;
}

const isAsset = (value: unknown): value is Asset => {
  const a = value as Asset;
  return (
    typeof a?.Version === "string" &&
    /^\d+\.\d+\.\d+$/.test(a.Version) &&
    // Joined to a URL and to a path: a bare name only.
    /^[\w.-]+\.nupkg$/.test(a.FileName) &&
    /^[0-9a-f]{64}$/i.test(a.SHA256) &&
    Number.isSafeInteger(a.Size)
  );
};

export function isNewer(candidate: string, current: string): boolean {
  const parts = (v: string) => (v.split(/[-+]/)[0] ?? "").split(".").map(Number);
  const [a, b] = [parts(candidate), parts(current)];
  for (let i = 0; i < 3; i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  // 0.8.0 is newer than 0.8.0-rc.1.
  return current.includes("-") && !candidate.includes("-");
}

/** In pieces: the package must not sit in memory whole. */
function sha256(file: string): string {
  const hash = createHash("sha256");
  const piece = Buffer.alloc(1024 * 1024);
  const fd = fs.openSync(file, "r");
  try {
    for (let n = fs.readSync(fd, piece); n > 0; n = fs.readSync(fd, piece)) hash.update(piece.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

const feedName = (channel: string) => `releases.${channel}.json`;

/** What a launch waits for, or that it will not get. */
export type UpdateStep = { step: "checking" | "restarting" | "failed" } | { step: "downloading"; done: number };

export interface UpdaterOptions {
  installed: Installed;
  dir: string;
  channel: string;
  base: string;
  fetch: Fetch;
  log(line: string): void;
  /** Only of a launch that may be held up. */
  tell(step: UpdateStep): void;
  /** A package is on the disk that this launch does not apply. */
  ready(): void;
}

export class Updater {
  readonly #options: UpdaterOptions;

  constructor(options: UpdaterOptions) {
    this.#options = options;
  }

  /** The newest full package a feed offers over the installed version. */
  #choose(feed: unknown): Asset | null {
    const assets = (feed as { Assets?: unknown[] })?.Assets;
    const full = (Array.isArray(assets) ? assets : []).filter(isAsset).filter((a) => a.Type.toLowerCase() === "full");
    return full.reduce<Asset | null>(
      (best, a) => (isNewer(a.Version, best?.Version ?? this.#options.installed.version) ? a : best),
      null,
    );
  }

  /** A package that an earlier launch finished downloading. */
  #pending(): Asset | null {
    const { dir, channel } = this.#options;
    try {
      const asset = this.#choose(JSON.parse(fs.readFileSync(path.join(dir, feedName(channel)), "utf8")));
      if (!asset || !this.#intact(asset)) return null;
      return asset;
    } catch {
      return null;
    }
  }

  #intact(asset: Asset): boolean {
    const file = path.join(this.#options.dir, asset.FileName);
    return (
      fs.statSync(file, { throwIfNoEntry: false })?.size === asset.Size && sha256(file) === asset.SHA256.toLowerCase()
    );
  }

  async #fetch(name: string, timeout: number): Promise<Response> {
    const { base, fetch } = this.#options;
    const response = await fetch(base + name, { signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw Object.assign(new Error("refused"), { code: `HTTP ${response.status}` });
    return response;
  }

  async #download(asset: Asset, tell: (done: number) => void): Promise<void> {
    const { dir, channel } = this.#options;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const response = await this.#fetch(asset.FileName, PACKAGE_TIMEOUT_MS);
    const partial = path.join(dir, `${asset.FileName}.part`);
    const fd = fs.openSync(partial, "w");
    let [written, said] = [0, 0];
    try {
      // To the disk as it arrives: the package is over 100 MB.
      for await (const chunk of response.body ?? []) {
        written += fs.writeSync(fd, chunk);
        // It would be refused below, once it had filled the disk.
        if (written > asset.Size) throw Object.assign(new Error("damaged"), { code: "too large" });
        const percent = Math.floor((written / asset.Size) * 100);
        if (percent > said) tell(Math.min(percent, 100) / 100);
        said = percent;
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(partial, path.join(dir, asset.FileName));
    if (!this.#intact(asset)) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw Object.assign(new Error("damaged"), { code: "checksum mismatch" });
    }
    // Last: the feed marks the package as complete.
    fs.writeFileSync(path.join(dir, feedName(channel)), JSON.stringify({ Assets: [asset] }));
  }

  /**
   * Resolves when the launch is decided: `true` when Acta is about to be
   * replaced and restarted, `false` when the window may open.
   */
  async atLaunch(startedByUpdater: boolean): Promise<boolean> {
    const { installed, dir, channel, log } = this.#options;
    let mayApply = !startedByUpdater;
    const tell = (step: UpdateStep) => {
      if (mayApply) this.#options.tell(step);
    };
    if (startedByUpdater) log("update: started by the updater, opening without applying");

    const apply = async (version: string): Promise<boolean> => {
      log(`update: ${version} on disk, applying`);
      tell({ step: "restarting" });
      try {
        await installed.apply(dir);
        return true;
      } catch (error) {
        log(`update: apply failed (${String((error as { code?: unknown }).code ?? "error")})`);
        tell({ step: "failed" });
        return false;
      }
    };
    const pending = mayApply ? this.#pending() : null;
    if (pending) {
      if (await apply(pending.Version)) return true;
      // Kept, it would fail at each launch, and hide every later version.
      mayApply = false;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (error) {
        log(`update: package not deleted (${String((error as { code?: unknown }).code ?? "error")})`);
      }
    }

    let downloading: () => void = () => {};
    const startedDownload = new Promise<"downloading">((resolve) => {
      downloading = () => resolve("downloading");
    });
    const work = (async (): Promise<Asset | null> => {
      try {
        const asset = this.#choose(await (await this.#fetch(feedName(channel), FEED_TIMEOUT_MS)).json());
        if (!asset) {
          log("update: up to date");
          fs.rmSync(dir, { recursive: true, force: true });
          return null;
        }
        log(`update: ${asset.Version} available, downloading`);
        downloading();
        tell({ step: "downloading", done: 0 });
        await this.#download(asset, (done) => tell({ step: "downloading", done }));
        log(`update: ${asset.Version} downloaded`);
        if (!mayApply) this.#options.ready();
        return asset;
      } catch (error) {
        const { code, name } = error as { code?: unknown; name?: string };
        log(`update: failed (${String(code ?? name ?? "error")}); retrying at next launch`);
        tell({ step: "failed" });
        return null;
      }
    })();
    if (!mayApply) return false;

    const within = (ms: number) =>
      new Promise<"late">((resolve) => {
        setTimeout(() => resolve("late"), ms).unref();
      });
    let outcome = await Promise.race([work, startedDownload, within(CHECK_BUDGET_MS)]);
    if (outcome === "downloading") outcome = await Promise.race([work, within(DOWNLOAD_BUDGET_MS)]);
    if (outcome === "late") {
      mayApply = false;
      log("update: budget spent, opening; it continues in the background");
      return false;
    }
    return outcome ? apply(outcome.Version) : false;
  }
}
