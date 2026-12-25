import { expect, it } from "vitest";
import { ActaError, toWire } from "../src/core/error.ts";
import { diskReason, readReason, saveError } from "../src/renderer/disk-reason.ts";
import { translator } from "../src/shared/i18n/index.ts";

const fr = translator("fr", ["claude"]);

it("a refusal of the disk is said in the user's language, one without words by its name", () => {
  expect(diskReason(fr, "ENOSPC")).toBe("Le disque est plein.");
  expect(diskReason(fr, "EIO")).toBe("EIO");
  const missing = new ActaError("disk", "it does not exist", { problem: "ENOENT" });
  expect(readReason(fr, toWire(missing))).toBe("Il n’est plus là.");
});

it("git's words are kept, those meant for an agent are not", () => {
  expect(readReason(fr, toWire(new ActaError("git", "bad object")))).toBe("bad object");
  expect(readReason(fr, toWire(new ActaError("invalid", "not a relative path")))).toBe("");
});

it("a change lost to a full disk says so", () => {
  const full = Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });
  expect(saveError(fr, toWire(full))).toContain("le disque est plein");
  expect(saveError(fr, toWire(new ActaError("invalid", "no")))).toBe(fr("error.save"));
});
