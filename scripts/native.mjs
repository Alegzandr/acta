/**
 * Lays out the native modules for one platform, without their sources and the
 * builds of the others: `<dir>/native/node_modules` (core/native.ts).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { root } from "./build.mjs";

/** By channel: the name each package gives its build, and Node's own. */
export const TARGETS = {
  "win-x64": { platform: "win32", arch: "x64", keyring: "win32-x64-msvc", velopack: "win_x64_msvc" },
  "osx-arm64": { platform: "darwin", arch: "arm64", keyring: "darwin-arm64", velopack: "osx" },
  "osx-x64": { platform: "darwin", arch: "x64", keyring: "darwin-x64", velopack: "osx" },
  "linux-x64": { platform: "linux", arch: "x64", keyring: "linux-x64-gnu", velopack: "linux_x64_gnu" },
};

export function currentChannel() {
  const found = Object.entries(TARGETS).find(([, t]) => t.platform === process.platform && t.arch === process.arch);
  if (!found) throw new Error(`Acta is not built for ${process.platform} ${process.arch}`);
  return found[0];
}

const from = path.join(root, "node_modules");

/** Copies a package; `keep` says which of its files. */
function copy(name, to, keep) {
  const source = path.join(from, name);
  fs.cpSync(source, path.join(to, name), {
    recursive: true,
    filter(file) {
      const inside = path.relative(source, file).replaceAll("\\", "/");
      return (
        inside === "" ||
        fs.statSync(file).isDirectory() ||
        /^(package\.json|licen[cs]e.*)$/i.test(inside) ||
        keep(inside)
      );
    },
  });
}

/** npm installs the build of this machine only: for another one, its published package. */
function copyBuild(name, to) {
  // Koffi's comes with the file that picks it, and with a build for musl.
  const isBuild = (file) => (file.endsWith(".node") && !file.startsWith("musl")) || file === "index.js";
  if (fs.existsSync(path.join(from, name))) return copy(name, to, isBuild);
  const { version, integrity } = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")).packages[
    `node_modules/${name}`
  ];
  const [packed] = JSON.parse(
    execFileSync("npm", ["pack", "--json", `${name}@${version}`], { cwd: to, shell: process.platform === "win32" }),
  );
  if (packed.integrity !== integrity) throw new Error(`${name} is not the package of package-lock.json`);
  fs.mkdirSync(path.join(to, name), { recursive: true });
  execFileSync("tar", ["-xzf", packed.filename, "-C", name, "--strip-components=1"], { cwd: to });
  fs.rmSync(path.join(to, packed.filename));
}

/** `app`: also what only the app uses, and not the CLI. */
export function layOutNative(channel, dir, { app }) {
  const target = TARGETS[channel];
  const to = path.join(dir, "native", "node_modules");
  fs.rmSync(path.join(dir, "native"), { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  const prebuild = `prebuilds/${target.platform}-${target.arch}.node`;
  copy("better-sqlite3-multiple-ciphers", to, (file) => file.startsWith("lib/") || file === prebuild);
  copy("@napi-rs/keyring", to, (file) => file.endsWith(".js"));
  copyBuild(`@napi-rs/keyring-${target.keyring}`, to);
  if (app) {
    const build = `lib/native/velopack_nodeffi_${target.velopack}.node`;
    copy("velopack", to, (file) => (file.endsWith(".js") && !file.includes("test")) || file === build);
    copy("@neon-rs/load", to, (file) => file.endsWith(".js"));
    // Calls Windows itself, for the vault (main/vault), and whisper.cpp for dictation (main/voice).
    copy("koffi", to, (file) => file === "index.cjs" || (file.startsWith("src/koffi/") && file.endsWith(".cjs")));
    copyBuild(`@koromix/koffi-${target.platform}-${target.arch}`, to);
    // The terminal: on Windows with its own console host, on macOS with its helper.
    const pty = `prebuilds/${target.platform}-${target.arch}/`;
    copy(
      "node-pty",
      to,
      (file) =>
        (/^lib\/.*\.js$/.test(file) && !file.includes("test")) || (file.startsWith(pty) && !file.endsWith(".pdb")),
    );
  }
  removeEmpty(to);
}

function removeEmpty(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) removeEmpty(path.join(dir, entry.name));
  }
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}
