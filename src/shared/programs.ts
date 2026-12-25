/** Files that run, install or mount something when they are opened, by name. */
import type { Os } from "../core/paths.ts";

/** Besides what PATHEXT lists: what installs, mounts, links or runs when it is opened. */
const PROGRAMS: Record<Os, Set<string>> = {
  windows: new Set(
    `msi lnk scr ps1 vbs wsf hta reg url jar cpl pif chm msp appref-ms application settingcontent-ms library-ms
    search-ms scf website xll diagcab appx appxbundle msix msixbundle appinstaller iso img vhd vhdx msu
    py pyw pyz pyzw wsc sct inf rb pl jnlp rdp theme themepack deskthemepack gadget`.split(/\s+/),
  ),
  macos: new Set(
    `app command pkg terminal tool fileloc inetloc webloc ftploc jar mpkg workflow scpt prefpane dmg
    mobileconfig jnlp action saver py pyw`.split(/\s+/),
  ),
  linux: new Set("desktop appimage jar".split(" ")),
};
/** What Windows runs, whatever its own list says: that one is for names typed without their end. */
const PATHEXT = ".COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC";

/** `pathext`: what this Windows runs besides. */
export function isProgramName(
  name: string,
  os: Os,
  { executable = false, pathext }: { executable?: boolean; pathext?: string | undefined } = {},
): boolean {
  if (executable && os !== "windows") return true;
  // Windows drops trailing dots and spaces.
  const clean = os === "windows" ? name.replace(/[. ]+$/, "") : name;
  const dot = clean.lastIndexOf(".");
  if (dot === -1) return false;
  const extension = clean.slice(dot + 1).toLowerCase();
  if (PROGRAMS[os].has(extension)) return true;
  return os === "windows" && `${PATHEXT};${pathext ?? ""}`.toLowerCase().split(";").includes(`.${extension}`);
}
