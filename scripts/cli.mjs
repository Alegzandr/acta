/**
 * Builds `acta`, a single executable: Node's official binary with our
 * bundle inside, and the native modules beside it. Node and not Electron: the
 * command line outlives the app and its updates (ADR 0004).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";
import { nodeOptions, root } from "./build.mjs";
import { currentChannel, layOutNative, TARGETS } from "./native.mjs";

/** The current LTS. Hashes from https://nodejs.org/dist/<version>/SHASUMS256.txt. */
const NODE = "v26.15.1";
const RUNTIMES = {
  "win-x64": ["win-x64/node.exe", "b1ace379282a421fdd144e7b4b6870bec23daba268f8919e3405b307d7c5500e"],
  "osx-arm64": [`node-${NODE}-darwin-arm64.tar.gz`, "61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515"],
  "osx-x64": [`node-${NODE}-darwin-x64.tar.gz`, "e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32"],
  "linux-x64": [`node-${NODE}-linux-x64.tar.xz`, "382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae"],
};

/** The pinned Node of a channel, downloaded once. */
async function runtime(channel) {
  const [file, sha256] = RUNTIMES[channel];
  const cache = path.join(root, ".cache", "node", NODE, channel);
  const node = path.join(cache, channel === "win-x64" ? "node.exe" : "node");
  if (fs.existsSync(node)) return node;
  const response = await fetch(`https://nodejs.org/dist/${NODE}/${file}`);
  if (!response.ok) throw new Error(`${response.url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`${file}: wrong SHA-256`);
  fs.mkdirSync(cache, { recursive: true });
  if (file.endsWith(".exe")) fs.writeFileSync(node, bytes);
  else {
    const archive = path.join(cache, path.basename(file));
    fs.writeFileSync(archive, bytes);
    execFileSync("tar", [
      "-xf",
      archive,
      "-C",
      cache,
      "--strip-components=2",
      `${file.replace(/\.tar\..z$/, "")}/bin/node`,
    ]);
    fs.rmSync(archive);
  }
  return node;
}

/** Into `dir`: `acta` and `native/`. A `dev` build may use development data (src/core/open.ts). */
export async function buildCli(channel, dir, { dev = false } = {}) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const work = path.join(root, "dist", "sea");
  fs.mkdirSync(work, { recursive: true });
  const main = path.join(work, "acta.cjs");
  const options = nodeOptions(dev);
  await esbuild.build({
    ...options,
    define: { ...options.define, __ACTA_DEV__: String(dev) },
    entryPoints: ["src/cli/main.ts"],
    outfile: main,
  });
  // What parses attached files runs in a thread of its own, from its own bundle (src/cli/readers.ts).
  const reader = path.join(work, "reader-worker.cjs");
  await esbuild.build({ ...options, entryPoints: ["src/cli/reader-worker.ts"], outfile: reader });

  const windows = channel === "win-x64";
  const output = path.join(dir, windows ? "acta.exe" : "acta");
  const config = path.join(work, "sea.json");
  fs.writeFileSync(
    config,
    JSON.stringify({
      main,
      output,
      assets: { [path.basename(reader)]: reader },
      executable: await runtime(channel),
      disableExperimentalSEAWarning: true,
      // Both would tie the build to the machine that makes it.
      useSnapshot: false,
      useCodeCache: false,
      // A session keeps an `acta mcp` running: small young generation, few threads.
      execArgv: ["--max-semi-space-size=1", "--v8-pool-size=1"],
      execArgvExtension: "none",
    }),
  );
  // Built by the Node of this machine, for the target's: the same version.
  execFileSync(await runtime(currentChannel()), ["--build-sea", config], { stdio: ["ignore", "ignore", "inherit"] });
  if (!windows) fs.chmodSync(output, 0o755);
  if (TARGETS[channel].platform === "darwin") execFileSync("codesign", ["--force", "--sign", "-", output]);
  layOutNative(channel, dir, { app: false });
  return output;
}

if (process.argv[1] === import.meta.filename) {
  const dev = process.argv.includes("--dev");
  console.log(await buildCli(currentChannel(), path.join(root, "dist", dev ? "cli-dev" : "cli"), { dev }));
}
