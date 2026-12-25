import { expect, test } from "vitest";
import type { Os } from "../src/core/paths.ts";
import { findVsCode } from "../src/core/vscode.ts";

const find = (os: Os, there: string[], env: NodeJS.ProcessEnv, dirs: string[] = []) => {
  const exists = async (at: string) => there.includes(at);
  return findVsCode(os, env, dirs, exists, exists);
};

test("Windows starts the program, never its cmd shim", async () => {
  const root = "D:\\Apps\\VS Code";
  const there = [`${root}\\bin\\code.cmd`, `${root}\\Code.exe`];
  expect(await find("windows", there, {}, [`${root}\\bin`])).toEqual([`${root}\\Code.exe`]);
  const own = "C:\\Users\\Alexandre\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe";
  expect(await find("windows", [own], { LocalAppData: "C:\\Users\\Alexandre\\AppData\\Local" })).toEqual([own]);
  expect(await find("windows", [`${root}\\bin\\code.cmd`], {}, [`${root}\\bin`])).toBeNull();
});

test("macOS opens the app, or the command where there is none", async () => {
  const app = "/Users/alexandre/Applications/Visual Studio Code.app";
  expect(await find("macos", [app], { HOME: "/Users/alexandre" })).toEqual(["/usr/bin/open", "-a", app]);
  expect(await find("macos", ["/opt/bin/code"], {}, ["/opt/bin"])).toEqual(["/opt/bin/code"]);
});

test("Linux takes the command, the snap, then the flatpak", async () => {
  const env = { HOME: "/home/alexandre" };
  expect(await find("linux", ["/usr/bin/code", "/snap/bin/code"], env, ["/usr/bin"])).toEqual(["/usr/bin/code"]);
  expect(await find("linux", ["/snap/bin/code"], env, ["/usr/bin"])).toEqual(["/snap/bin/code"]);
  const flatpak = ["/usr/bin/flatpak", "/home/alexandre/.local/share/flatpak/app/com.visualstudio.code"];
  expect(await find("linux", flatpak, env, ["/usr/bin"])).toEqual(["/usr/bin/flatpak", "run", "com.visualstudio.code"]);
  expect(await find("linux", ["/usr/bin/flatpak"], env, ["/usr/bin"])).toBeNull();
});
