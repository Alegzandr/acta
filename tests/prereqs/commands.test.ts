import { expect, test } from "vitest";
import {
  type Choice,
  CLAUDE_INSTALL_PS1,
  CLAUDE_INSTALL_SH,
  commandText,
  INSTALLERS,
  installChoice,
  PAGES,
  type Plan,
  powershell,
  updateChoice,
  WINGET_FLAGS,
  WINGET_IDS,
  wingetInstead,
} from "../../src/core/prereqs/commands.ts";
import { distroOf } from "../../src/core/prereqs/detect.ts";
import {
  atLeast,
  DISTROS,
  type Kind,
  MINIMUM,
  type Platform,
  parseVersion,
  TOOLS,
} from "../../src/core/prereqs/tools.ts";

const NOTHING = { distro: null, winget: false, brew: false, distroManager: false };
const WINDOWS: Platform = { ...NOTHING, os: "windows", winget: true };
const MACOS: Platform = { ...NOTHING, os: "macos", brew: true };
const linux = (distro: Platform["distro"], distroManager = true): Platform => ({
  ...{ ...NOTHING, os: "linux", distro, distroManager },
});

const KINDS: Kind[] = ["native", "winget", "homebrew", "homebrew_latest", "npm", "system", "unknown"];
const PLATFORMS: Platform[] = [
  ...[WINDOWS, { ...WINDOWS, winget: false }, MACOS, { ...MACOS, brew: false }, linux(null)],
  ...DISTROS.flatMap((distro) => [linux(distro), linux(distro, false)]),
];
const planOf = (choice: Choice | undefined): Plan => {
  if (!choice || !("plan" in choice)) throw new Error("a page");
  return choice.plan;
};
const EVERY = PLATFORMS.flatMap((platform) =>
  TOOLS.flatMap((tool) => [
    installChoice(tool, platform),
    ...KINDS.map((kind) => updateChoice(tool, kind, platform)),
    ...[wingetInstead(tool, platform)].flatMap((plan) => (plan ? [{ plan }] : [])),
  ]).map((choice) => ({ platform, choice })),
);

test("versions are read from each tool's first line, and compared as numbers", () => {
  const read = [
    ["2.1.330 (Claude Code)", "2.1.330"],
    ["git version 2.56.1.windows.1", "2.56.1"],
    ["git version 2.39.5 (Apple Git-154)", "2.39.5"],
    ["gh version 2.105.0 (2026-11-18)\nhttps://github.com/cli/cli/releases/tag/v2.105.0", "2.105.0"],
    ["Alexandre's garbage 12 and 3.4", null],
    ["", null],
    ["\n2.1.330 (Claude Code)", null],
    ["version 99999999999.1.1", null],
  ] as const;
  for (const [text, version] of read) expect(parseVersion(text), text).toBe(version);

  expect(MINIMUM).toEqual({ claude: "2.1.329", codex: "0.180.0", gemini: "1.6.4", git: "2.31.0", gh: "2.47.0" });
  const enough = ["2.1.330", "2.1.329", "2.1.100", "2.0.999", "3.0.0"].map((one) => atLeast(one, MINIMUM.claude));
  expect(enough).toEqual([true, true, false, false, true]);
  expect([atLeast("2.105.0", MINIMUM.gh), atLeast("2.46.0", MINIMUM.gh)]).toEqual([true, false]);
});

test("every command is made of these words only", () => {
  const words = new Set([
    ...["winget", "install", "upgrade", "--id", ...WINGET_FLAGS, ...Object.values(WINGET_IDS)],
    ...["-NoProfile", "-NonInteractive", "-Command", CLAUDE_INSTALL_PS1, "bash", "-c", CLAUDE_INSTALL_SH],
    ...["xcode-select", "--install", "brew", "gh", "git", "claude-code", "claude-code@latest", "claude", "update"],
    ...["codex", "agy", ...Object.values(INSTALLERS).flatMap(({ sh, ps1 }) => [sh, ps1]), "@openai/codex@latest"],
    ...["npm", "-g", "@anthropic-ai/claude-code@latest", "sudo", "apt-get", "--only-upgrade", "dnf"],
    ...["pacman", "-S", "github-cli", "zypper", "apk", "add"],
  ]);
  // The one that is not a constant, and only as the program.
  expect(powershell({ SystemRoot: "D:\\Win" })).toBe("D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  for (const { choice } of EVERY) {
    if (!("plan" in choice)) continue;
    const [program, ...args] = choice.plan.argv;
    expect(program === powershell() || words.has(program ?? "")).toBe(true);
    expect(args.filter((word) => !words.has(word))).toEqual([]);
  }
});

test("winget installs one exact package, for this user, and never skips its checks", () => {
  expect(WINGET_FLAGS.join(" ")).toBe(
    "-e --source winget --scope user --accept-package-agreements --accept-source-agreements --disable-interactivity",
  );
  let seen = 0;
  for (const { choice } of EVERY) {
    if (!("plan" in choice)) continue;
    const { argv, scope, mayElevate } = choice.plan;
    expect(argv.filter((word) => ["--ignore-security-hash", "--silent", "-h"].includes(word))).toEqual([]);
    if (argv[0] !== "winget") continue;
    seen++;
    expect(argv.slice(4)).toEqual(WINGET_FLAGS);
    expect({ scope, mayElevate }).toEqual({ scope: "user", mayElevate: argv[3] === WINGET_IDS.git });
  }
  expect(seen).toBeGreaterThan(0);
});

test("Claude Code's installer is the documented one", () => {
  // code.claude.com/docs/en/setup: `scripts/ci/check-prereqs.mjs` compares them every week.
  expect(CLAUDE_INSTALL_SH).toBe("curl -fsSL https://claude.ai/install.sh | bash");
  expect(CLAUDE_INSTALL_PS1).toBe("irm https://claude.ai/install.ps1 | iex");
  const windows = planOf(installChoice("claude", WINDOWS));
  expect(windows).toMatchObject({ source: "vendor", scope: "user", runsIn: "child" });
  expect(windows.argv.slice(-2)).toEqual(["-Command", CLAUDE_INSTALL_PS1]);
  for (const platform of [MACOS, linux("arch")]) {
    expect(planOf(installChoice("claude", platform)).argv).toEqual(["bash", "-c", CLAUDE_INSTALL_SH]);
  }
});

test("what needs an administrator on Linux runs in the terminal", () => {
  for (const { platform, choice } of EVERY) {
    if (!("plan" in choice)) continue;
    const { argv, runsIn, scope, source } = choice.plan;
    expect(argv[0] === "sudo").toBe(platform.os === "linux" && source === "system");
    if (argv[0] === "sudo") expect({ runsIn, scope }).toEqual({ runsIn: "terminal", scope: "machine" });
  }
  expect(commandText(planOf(installChoice("git", linux("debian"))))).toBe("sudo apt-get install git");
});

test("without a package manager Acta uses, the answer is the download page", () => {
  const page = (choice: Choice) => ("page" in choice ? choice.page : null);
  expect(page(installChoice("gh", linux("debian")))).toBe(PAGES.gh.linux);
  expect(page(installChoice("gh", linux("rhel")))).toBe(PAGES.gh.linux);
  expect(page(installChoice("git", linux(null)))).toBe(PAGES.git.linux);
  expect(page(installChoice("git", linux("arch", false)))).toBe(PAGES.git.linux);
  const windows = { ...WINDOWS, winget: false };
  expect(page(installChoice("git", windows))).toBe(PAGES.git.windows);
  expect(wingetInstead("claude", windows)).toBeNull();
  const mac = { ...MACOS, brew: false };
  expect(page(installChoice("gh", mac))).toBe(PAGES.gh.macos);
  expect(planOf(installChoice("git", mac)).runsIn).toBe("apple");
});

test("an update follows how the tool was installed", () => {
  const said = (...args: Parameters<typeof updateChoice>) => {
    const choice = updateChoice(...args);
    return "plan" in choice ? `${choice.plan.runsIn}: ${commandText(choice.plan)}` : choice.page;
  };
  expect(said("claude", "native", WINDOWS)).toBe("child: claude update");
  expect(said("claude", "winget", WINDOWS)).toMatch(/^child: winget upgrade --id Anthropic\.ClaudeCode -e /);
  expect(said("claude", "homebrew", MACOS)).toBe("child: brew upgrade claude-code");
  expect(said("claude", "homebrew_latest", MACOS)).toBe("child: brew upgrade claude-code@latest");
  expect(said("gh", "homebrew", MACOS)).toBe("child: brew upgrade gh");
  expect(said("claude", "npm", WINDOWS)).toBe("copy: npm install -g @anthropic-ai/claude-code@latest");
  expect(said("git", "system", linux("fedora"))).toBe("terminal: sudo dnf upgrade git");
  expect(said("git", "unknown", WINDOWS)).toBe(PAGES.git.windows);
  expect(said("gh", "unknown", linux("fedora"))).toBe(PAGES.gh.linux);
  expect(said("git", "system", MACOS)).toBe(PAGES.git.macos);
});

test("distributions are read from os-release", () => {
  const read = [
    ["ID=ubuntu\nID_LIKE=debian\n", "debian"],
    ["ID=debian\n", "debian"],
    ['ID=linuxmint\nID_LIKE="ubuntu debian"\n', "debian"],
    ["ID=fedora\n", "fedora"],
    ['ID="rocky"\nID_LIKE="rhel centos fedora"\n', "rhel"],
    ["ID=arch\n", "arch"],
    ["ID=manjaro\nID_LIKE=arch\n", "arch"],
    ['ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n', "opensuse"],
    ["ID=alpine\n", "alpine"],
    ["ID=nixos\n", null],
    ["", null],
  ] as const;
  for (const [text, distro] of read) expect(distroOf(text), text).toBe(distro);
});
