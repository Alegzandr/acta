/**
 * What a film or a capture is made in: a home, a data directory and a working folder, all made up, and the real app
 * opened on them. Nothing of the person who runs it is read or written.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import electron from "electron";
import * as esbuild from "esbuild";
import { nodeOptions, root } from "../../scripts/build.mjs";

export const { _electron, chromium } = createRequire(import.meta.url)("playwright");

// Elsewhere, the app finds its data by other names than HOME and XDG_*: it would open the real ones.
if (process.platform !== "linux") throw new Error("films and captures are made on Linux only");
export const cache = path.join(root, ".cache", "film");
fs.mkdirSync(cache, { recursive: true });
const demo = path.join(cache, `demo-${process.pid}.cjs`);
await esbuild.build({ ...nodeOptions(true), sourcemap: false, entryPoints: ["site/film/demo.ts"], outfile: demo });
process.once("exit", () => fs.rmSync(demo, { force: true }));

/** The app's own texts. */
export const strings = (language) =>
  JSON.parse(fs.readFileSync(path.join(root, "src", "shared", "i18n", `${language}.json`), "utf8"));

/** A home, a data directory and a working folder for one film, all made up. */
function stage(language, { empty, theme, width, height }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "acta-film-"));
  const dir = path.join(home, "data", "acta", "store");
  const folder = path.join(home, "orders-platform");
  fs.cpSync(path.join(root, "site", "film", "orders"), folder, { recursive: true });
  const git = (when, ...args) =>
    execFileSync("git", ["-c", "user.name=Alexandre", "-c", "user.email=alexandre@example.com", ...args], {
      cwd: folder,
      env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when, GIT_CONFIG_GLOBAL: os.devNull },
    });
  const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  git(ago(200), "init", "-q", "-b", "main");
  const commits = [
    [["README.md", "package.json"], "Start the orders platform", 700],
    [["infra/network.tf"], "Reach S3 without the NAT gateway", 98],
    [["src/ready.ts"], "Answer /ready once the database is reachable", 49],
    [["deploy/api.yaml"], "Send traffic to the pods that are ready", 28],
    [["test/ready.test.ts"], "Test a pod with half of its connections", 25],
  ];
  for (const [files, message, hours] of commits) {
    git(ago(hours), "add", ...files);
    git(ago(hours), "commit", "-q", "-m", message);
  }
  // Work in progress, not committed yet.
  fs.appendFileSync(
    path.join(folder, "src", "ready.ts"),
    `
/** Before it stops, a pod finishes its requests: no new ones, then ten seconds at most. */
export async function drain(server: Server, pool: Pool): Promise<void> {
  const late = setTimeout(() => server.closeAllConnections(), 10_000);
  await new Promise((done) => server.close(done));
  clearTimeout(late);
  pool.open = 0;
}
`,
  );
  if (!empty) {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync(process.execPath, [demo, "seed", dir, language, folder], { stdio: "inherit" });
  } else fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "preferences.json"),
    JSON.stringify({ version: 1, theme, language, window: { width, height, maximized: false } }),
  );
  // Where a login shell finds Claude Code: the stand-in.
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  const steps = path.join(home, "steps.json");
  fs.writeFileSync(steps, "[]");
  const say =
    '[ "$1" = "--version" ] && { echo "2.1.358 (Claude Code)"; exit 0; }\n[ "$1" = "auth" ] && { echo \'{"loggedIn":true,"authMethod":"claude.ai"}\'; exit 0; }';
  fs.writeFileSync(
    path.join(bin, "claude"),
    `#!/bin/sh\n${say}\nexec "${process.execPath}" "${demo}" claude "${dir}" "${steps}"\n`,
    { mode: 0o755 },
  );
  for (const file of [".bash_profile", ".profile", ".zprofile"])
    fs.writeFileSync(path.join(home, file), `export PATH="${bin}:$PATH"\n`);
  return { home, dir, folder, steps };
}

/** Opens the app: `use` gets it, and it is closed and erased after. */
export async function onStage(options, use) {
  const { language, empty = false, theme = "light", width, height, scale, env = {} } = options;
  const { home, steps, folder } = stage(language, { empty, theme, width, height });
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ACTA|ANTHROPIC)/.test(key)),
  );
  const tools = [path.join(home, "bin"), "/usr/local/bin", "/usr/bin", "/bin"].join(path.delimiter);
  const app = await _electron.launch({
    executablePath: electron,
    args: ["--no-sandbox", `--force-device-scale-factor=${scale}`, root],
    colorScheme: theme,
    env: {
      ...inherited,
      HOME: home,
      XDG_DATA_HOME: path.join(home, "data"),
      XDG_STATE_HOME: path.join(home, "state"),
      XDG_CONFIG_HOME: path.join(home, "config"),
      ACTA_DEV_KEY_FILE: "1",
      // The tools of this computer are not those of the film.
      PATH: tools,
      ACTA_DEV_PREREQS_PATH: tools,
      LANG: "C.UTF-8",
      SHELL: "/bin/bash",
      TZ: "Europe/Paris",
      ...env,
    },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8_000);
    await app.evaluate(
      ({ BrowserWindow }, { width, height }) => BrowserWindow.getAllWindows()[0].setContentSize(width, height),
      { width, height },
    );
    await page.waitForSelector(empty ? "h1" : ".a-tree-row");
    await page.mouse.move(900, height - 1);
    await sleep(700);
    // The stand-in has no plugins to list: the app is told that Acta is set up in it.
    const check = { files: true, plugin: true, rule: true };
    const claude = { check, checked: true, busy: false, cli: null };
    if (!empty) {
      await app.evaluate(
        ({ BrowserWindow }, states) => {
          const { webContents } = BrowserWindow.getAllWindows()[0];
          const send = webContents.send.bind(webContents);
          webContents.send = (name, ...values) => send(name, ...(name === "agents.setups" ? [states] : values));
          webContents.send("agents.setups", states);
        },
        { claude },
      );
    }
    return await use({ app, page, steps, folder });
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(home, { recursive: true, force: true });
  }
}
