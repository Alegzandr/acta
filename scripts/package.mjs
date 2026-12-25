/**
 * Builds the Velopack packages of one channel, into `releases/<channel>`:
 *
 *   npm run package -- [--channel win-x64|osx-arm64|osx-x64|linux-x64]
 *                      [--version x.y.z] [--out releases]
 *                      [--fetch-previous] [--stage-only]
 *
 * `--fetch-previous` downloads the latest release first, so that vpk also makes a
 * delta package. `--stage-only` stops at the unpacked app. Each system packages its
 * own channels; needs vpk (`dotnet tool install -g vpk`, at the version of the
 * velopack package), and squashfs-tools on Linux.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { FuseV1Options, FuseVersion, flipFuses } from "@electron/fuses";
import { packager } from "@electron/packager";
import * as esbuild from "esbuild";
import { build, nodeOptions, root } from "./build.mjs";
import { buildCli } from "./cli.mjs";
import { writeLicenses } from "./licenses.mjs";
import { currentChannel, layOutNative, TARGETS } from "./native.mjs";
import { layOutWhisper } from "./whisper.mjs";

const PACK_ID = "Acta";
const BUNDLE_ID = "io.github.alegzandr.acta";
const REPO_URL = "https://github.com/Alegzandr/acta";
const LANGUAGES = ["en-US", "en", "fr"];

const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const { values: options } = parseArgs({
  options: {
    channel: { type: "string", default: currentChannel() },
    version: { type: "string", default: manifest.version },
    "fetch-previous": { type: "boolean" },
    "stage-only": { type: "boolean" },
    out: { type: "string", default: "releases" },
  },
});
const { channel, version } = options;
process.env.ACTA_VERSION = version;
const target = TARGETS[channel];
if (target?.platform !== process.platform) throw new Error(`${channel} is packaged on its own system`);
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });

/** What goes into app.asar: our three bundles and a manifest that names them. */
function layOutApp(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  for (const part of ["main", "preload", "renderer"]) {
    fs.cpSync(path.join(root, "dist", part), path.join(dir, "dist", part), { recursive: true });
  }
  const { name, productName, main, license, author, description } = manifest;
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name, productName, version, main, license, author, description }),
  );
}

const FUSES = {
  version: FuseVersion.V1,
  strictlyRequireAllFuses: false,
  resetAdHocDarwinSignature: false,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  // Its key sits in the macOS Keychain, which asks for the user's password whenever an
  // unsigned app changes, so at every update: there, cookies are kept as the system's web view does.
  [FuseV1Options.EnableCookieEncryption]: target.platform !== "darwin",
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
};

/** Starts a terminal with the modules as they are packed: a file left out shows here, not at the user's. */
function checkTerminal(resources) {
  const script = `
    const pty = require(process.argv[1]);
    const [file, args] = process.platform === "win32" ? ["cmd.exe", ["/c", "echo packed"]] : ["/bin/echo", ["packed"]];
    let said = "";
    const options = process.platform === "win32" ? { useConptyDll: true } : {};
    const terminal = pty.spawn(file, args, options);
    terminal.onData((text) => { said += text; });
    terminal.onExit(() => setTimeout(() => process.exit(said.includes("packed") ? 0 : 1), 200));
    setTimeout(() => process.exit(2), 20_000);`;
  execFileSync(process.execPath, ["-e", script, path.join(resources, "native/node_modules/node-pty")], {
    stdio: "inherit",
  });
}

/** The same for dictation: its library loads with what is beside it, and hears that a silence is one. */
async function checkDictation(resources) {
  const bundle = path.join(resources, "..", "check-voice.cjs");
  await esbuild.build({
    ...nodeOptions(false),
    stdin: {
      contents: `
        import path from "node:path";
        import { setNativeDir } from "./src/core/native.ts";
        import { Whisper } from "./src/main/voice/whisper.ts";
        setNativeDir(process.argv[2]);
        const dir = path.join(process.argv[2], "whisper");
        const whisper = new Whisper({ dir, model: process.argv[3], threads: 1, gpu: false });
        whisper.start("en");
        if (whisper.hear(new Float32Array(16_000)) !== "") throw new Error("heard words in a silence");
        whisper.close();`,
      resolveDir: root,
      loader: "ts",
    },
    outfile: bundle,
  });
  execFileSync(process.execPath, [bundle, resources, path.join(root, ".cache/whisper", channel, "test-model.bin")], {
    stdio: "inherit",
  });
}

/** Returns the directory (macOS: the bundle) that vpk packs. */
async function stage() {
  const work = path.join(root, "dist", "stage", channel);
  fs.rmSync(work, { recursive: true, force: true });
  const app = path.join(work, "app");
  const resources = path.join(work, "resources");
  await build();
  layOutApp(app);
  layOutNative(channel, resources, { app: true });
  await layOutWhisper(channel, resources);
  if (channel === currentChannel()) {
    checkTerminal(resources);
    await checkDictation(resources);
  }
  await buildCli(channel, path.join(resources, "cli"));
  writeLicenses(path.join(resources, "licenses"));

  const mac = target.platform === "darwin";
  const icon = path.join(
    root,
    "assets/icons",
    { win32: "acta.ico", darwin: "acta.icns", linux: "acta.png" }[target.platform],
  );
  const usage = Object.fromEntries(
    [
      ...fs
        .readFileSync(path.join(root, "assets/macos/en.lproj/InfoPlist.strings"), "utf8")
        .matchAll(/^"(\w+)" = "(.*)";$/gm),
    ].map(([, key, text]) => [key, text]),
  );
  const [packed] = await packager({
    dir: app,
    out: path.join(work, "out"),
    name: PACK_ID,
    executableName: target.platform === "linux" ? "acta-app" : PACK_ID,
    platform: target.platform,
    arch: target.arch,
    electronVersion: manifest.devDependencies.electron,
    download: { cacheRoot: path.join(root, ".cache", "electron") },
    appBundleId: BUNDLE_ID,
    appCategoryType: "public.app-category.productivity",
    appVersion: version,
    buildVersion: version,
    icon,
    asar: true,
    prune: false,
    quiet: true,
    extraResource: [
      ...["native", "whisper", "cli", "licenses"].map((name) => path.join(resources, name)),
      icon,
      ...(mac ? ["en.lproj", "fr.lproj"].map((name) => path.join(root, "assets/macos", name)) : []),
    ],
    extendInfo: { ...usage, CFBundleLocalizations: ["en", "fr"], NSSupportsAutomaticGraphicsSwitching: true },
    win32metadata: { CompanyName: "Acta", FileDescription: "Acta", InternalName: "Acta" },
  });
  const dir = mac ? path.join(packed, `${PACK_ID}.app`) : packed;
  trim(dir);
  await flipFuses(mac ? dir : path.join(packed, target.platform === "win32" ? "Acta.exe" : "acta-app"), FUSES);
  if (mac) run("codesign", "--force", "--deep", "--sign", "-", dir);
  return dir;
}

/** Chromium's own languages, and what Acta never uses. */
function trim(dir) {
  if (target.platform === "darwin") {
    // Shared by its versions: the framework's folder holds one folder a language.
    const framework = path.join(dir, "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources");
    for (const parent of [framework, path.join(dir, "Contents/Resources")]) {
      for (const name of fs.readdirSync(parent)) {
        if (name.endsWith(".lproj") && !["en.lproj", "fr.lproj"].includes(name)) {
          fs.rmSync(path.join(parent, name), { recursive: true });
        }
      }
    }
    return;
  }
  for (const name of fs.readdirSync(path.join(dir, "locales"))) {
    if (!LANGUAGES.includes(path.basename(name, ".pak"))) fs.rmSync(path.join(dir, "locales", name));
  }
  if (target.platform === "linux") {
    // Only works when owned by root, which nothing in an AppImage is; and Chromium
    // refuses to start when it finds one that does not.
    fs.rmSync(path.join(dir, "chrome-sandbox"), { force: true });
    fs.copyFileSync(path.join(root, "scripts/linux-launcher.sh"), path.join(dir, PACK_ID));
    fs.chmodSync(path.join(dir, PACK_ID), 0o755);
  }
}

function pack(dir) {
  const out = path.join(root, options.out, channel);
  fs.mkdirSync(out, { recursive: true });
  // One that cannot start must stop here, not be taken below for "no earlier release".
  execFileSync("vpk", ["--help"], { stdio: "ignore" });
  if (options["fetch-previous"]) {
    try {
      run("vpk", "download", "github", "--repoUrl", REPO_URL, "--channel", channel, "--outputDir", out);
    } catch {
      console.warn(`no earlier ${channel} release downloaded: no delta package`);
    }
  }
  const mine = (file) => file.startsWith(`${PACK_ID}-${version}-${channel}-`);
  for (const file of fs.readdirSync(out).filter(mine)) fs.rmSync(path.join(out, file));

  const icons = path.join(root, "assets/icons");
  const own = {
    win32: ["--mainExe", "Acta.exe", "--icon", path.join(icons, "acta.ico")],
    darwin: ["--mainExe", "Acta", "--icon", path.join(icons, "acta.icns"), "--noInst", "--signAppIdentity", "-"],
    linux: ["--mainExe", "Acta", "--icon", path.join(icons, "acta.png"), "--categories", "Office;ProjectManagement"],
  }[target.platform];
  run(
    "vpk",
    "pack",
    ...["--packId", PACK_ID, "--packTitle", PACK_ID, "--packAuthors", PACK_ID, "--packVersion", version],
    ...["--packDir", dir, "--runtime", channel, "--channel", channel, "--outputDir", out],
    ...own,
  );
  if (options["fetch-previous"]) {
    // The earlier packages are already published.
    for (const file of fs.readdirSync(out)) {
      if (file.endsWith(".nupkg") && !mine(file)) fs.rmSync(path.join(out, file));
    }
  }
  const expected = {
    win32: `${PACK_ID}-${channel}-Setup.exe`,
    darwin: `${PACK_ID}-${channel}-Portable.zip`,
    linux: `${PACK_ID}-${channel}.AppImage`,
  }[target.platform];
  for (const file of [expected, `${PACK_ID}-${version}-${channel}-full.nupkg`, `assets.${channel}.json`]) {
    if (!fs.existsSync(path.join(out, file))) throw new Error(`vpk did not produce ${file}`);
  }
  for (const file of fs.readdirSync(out)) {
    console.log(`${file}  ${(fs.statSync(path.join(out, file)).size / 1e6).toFixed(1)} MB`);
  }
}

const staged = await stage();
if (options["stage-only"]) console.log(staged);
else pack(staged);
