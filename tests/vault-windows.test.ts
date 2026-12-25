/** What the vault asks of Windows itself: runs there only, without a prompt. */
import { describe, expect, it, vi } from "vitest";
import { loadNative } from "../src/core/native.ts";
import { secretClipboard } from "../src/main/vault/clipboard.ts";
import { windowsHello } from "../src/main/vault/hello.ts";

vi.mock("electron", () => ({ clipboard: { readText: async () => "" } }));

describe.runIf(process.platform === "win32")("on Windows", () => {
  it("copies a secret out of the history, and takes away its own copy only", async () => {
    const koffi = loadNative<typeof import("koffi")>("koffi");
    const user32 = koffi.load("user32.dll");
    const has = user32.func("bool IsClipboardFormatAvailable(uint32 format)");
    const format = user32.func("uint32 RegisterClipboardFormatW(str16 name)");
    const clipboard = secretClipboard();
    const first = await clipboard.put(Buffer.from("hunter2-Alexandre"));
    expect(await first?.holds()).toBe(true);
    expect(has(13)).toBe(true);
    for (const name of [
      "ExcludeClipboardContentFromMonitorProcessing",
      "CanIncludeInClipboardHistory",
      "CanUploadToCloudClipboard",
    ]) {
      expect(has(format(name)), name).toBe(true);
    }
    const second = await clipboard.put(Buffer.from("another"));
    expect(await first?.holds()).toBe(false);
    expect(await first?.clear()).toBe(true);
    expect(await second?.holds()).toBe(true);
    expect(await second?.clear()).toBe(true);
    expect(has(13)).toBe(false);
  });

  it("asks Windows Hello through its own interface", async () => {
    const hello = windowsHello();
    // A broken call throws here; a runner has no PIN.
    expect(await hello.supported()).toBe(false);
    expect(["no_key", "failed"]).toContain(await hello.sign("00000000-0000-7000-8000-000000000000"));
  });
});
