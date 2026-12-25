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

/** Modules of the main process that are files of their own. `home` and `log` hold a state that the two others share. */
const PARTS = ["main", "start", "home", "log"];
const inParts = (dev) => ({
  ...nodeOptions(dev),
  // `import()` of a part is a `require`.
  supported: { "dynamic-import": false },
  plugins: [
    {
      name: "parts",
      setup(build) {
        build.onResolve({ filter: /[\\/](start|home|log)\.ts$/ }, ({ path: file, resolveDir, kind }) => {
          if (kind === "entry-point") return;
          const { dir, name } = path.parse(path.resolve(resolveDir, file));
          if (dir === path.join(root, "src/main")) return { path: `./${name}.cjs`, external: true };
        });
      },
    },
    raw,
  ],
});

export const mainBuilds = (dev) => [
  // The launch reads as little as it can: `start.cjs` is most of Acta, loaded once the window is on its way.
  ...PARTS.map((name) => ({
    ...inParts(dev),
    entryPoints: [`src/main/${name}.ts`],
    outfile: `dist/main/${name}.cjs`,
  })),
  { ...nodeOptions(dev), entryPoints: ["src/main/maintenance.ts"], outfile: "dist/main/maintenance.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/reader-thread.ts"], outfile: "dist/main/reader.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/exchange-thread.ts"], outfile: "dist/main/exchange.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/voice/worker.ts"], outfile: "dist/main/voice.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/vault/bundle-reader.ts"], outfile: "dist/main/bundle.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/main/certs.ts"], outfile: "dist/main/certs.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/preload/preload.ts"], outfile: "dist/preload/preload.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/preload/updater.ts"], outfile: "dist/preload/updater.cjs" },
  { ...nodeOptions(dev), entryPoints: ["src/preload/extension.ts"], outfile: "dist/preload/extension.cjs" },
];

/** The faces of the first frame, asked for with the code: found in the style sheet, they come a frame late. */
const fontsFirst = {
  name: "fonts-first",
  transformIndexHtml: {
    order: "post",
    handler: (_html, { bundle }) =>
      Object.keys(bundle ?? {})
        .filter((file) => /\/Inter-(Regular|Medium|SemiBold)-/.test(file))
        .map((file) => ({
          ...{ tag: "link", injectTo: "head" },
          attrs: { rel: "preload", as: "font", crossorigin: true, href: `/${file}` },
        })),
  },
};

/**
 * One build for each page, so that neither can hold the other's code. What the
 * first screen needs is one file, read faster than forty.
 */
const pageConfig = (dev, page) => ({
  configFile: false,
  root: path.join(root, "src/renderer"),
  base: "/",
  logLevel: "warn",
  // What a worker loads by itself needs modules.
  worker: { format: "es" },
  plugins: [react(), ...(page === "index.html" ? [fontsFirst] : [])],
  build: {
    outDir: path.join(root, "dist/renderer"),
    // The other page is there too.
    emptyOutDir: false,
    chunkSizeWarningLimit: 2_000,
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "app", tags: ["$initial"] }] } },
      input: path.join(root, "src/renderer", page),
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

export const pageConfigs = (dev) => ["index.html", "updater.html"].map((page) => pageConfig(dev, page));

export async function build({ dev = false } = {}) {
  fs.rmSync(path.join(root, "dist/renderer"), { recursive: true, force: true });
  await Promise.all([
    ...mainBuilds(dev).map((options) => esbuild.build(options)),
    ...pageConfigs(dev).map((config) => vite.build(config)),
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.rmSync(path.join(root, "dist"), { recursive: true, force: true });
  await build({ dev: process.argv.includes("--dev") });
}
