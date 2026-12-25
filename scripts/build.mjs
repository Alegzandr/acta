/**
 * Builds the app into `dist/`: the main process and its preload with esbuild,
 * the page with Vite. `--dev` keeps names readable and adds source maps.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import * as esbuild from "esbuild";
import * as vite from "vite";

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

/** `import text from "./file.sql?raw"`, as Vite reads it. */
const raw = {
  name: "raw",
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, ({ path: file, resolveDir }) => ({
      path: path.join(resolveDir, file.slice(0, -"?raw".length)),
      namespace: "raw",
    }));
    build.onLoad({ filter: /.*/, namespace: "raw" }, ({ path: file }) => ({
      contents: fs.readFileSync(file, "utf8"),
      loader: "text",
      watchFiles: [file],
    }));
  },
};

/** For everything that runs in Node: native modules stay out, loaded by core/native.ts. */
export const nodeOptions = (dev) => ({
  absWorkingDir: root,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  // Overridden by package.mjs --version.
  define: { __ACTA_VERSION__: JSON.stringify(process.env.ACTA_VERSION ?? version) },
  plugins: [raw],
  loader: { ".png": "dataurl" },
  minify: !dev,
  sourcemap: dev ? "inline" : false,
  legalComments: "none",
  logLevel: "warning",
});

export const mainBuilds = (dev) => [
  { ...nodeOptions(dev), entryPoints: ["src/main/main.ts"], outfile: "dist/main/main.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/maintenance.ts"], outfile: "dist/main/maintenance.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/reader-thread.ts"], outfile: "dist/main/reader.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/voice/worker.ts"], outfile: "dist/main/voice.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/vault/bundle-reader.ts"], outfile: "dist/main/bundle.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/certs.ts"], outfile: "dist/main/certs.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/preload/preload.ts"], outfile: "dist/preload/preload.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/preload/updater.ts"], outfile: "dist/preload/updater.cjs" },
];

export const pageConfig = (dev) => ({
  configFile: false,
  root: path.join(root, "src/renderer"),
  base: "/",
  logLevel: "warn",
  plugins: [react()],
  build: {
    outDir: path.join(root, "dist/renderer"),
    emptyOutDir: true,
    rolldownOptions: {
      input: ["index.html", "updater.html"].map((page) => path.join(root, "src/renderer", page)),
    },
    target: "chrome146",
    // Every file is served by our own scheme: nothing is inlined. What a file imports is
    // named beside it, and asked for with it rather than once it is read.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    minify: !dev,
    sourcemap: dev ? "inline" : false,
  },
});

export async function build({ dev = false } = {}) {
  await Promise.all([...mainBuilds(dev).map((options) => esbuild.build(options)), vite.build(pageConfig(dev))]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.rmSync(path.join(root, "dist"), { recursive: true, force: true });
  await build({ dev: process.argv.includes("--dev") });
}
