/** On Acta's button in the taskbar or the dock, while an agent waits for the vault. */
import { app, type BrowserWindow, type NativeImage, nativeImage } from "electron";
import at100 from "../../../assets/badge/vault-16.png";
import at125 from "../../../assets/badge/vault-20.png";
import at150 from "../../../assets/badge/vault-24.png";
import at200 from "../../../assets/badge/vault-32.png";
import type { Translate } from "../../shared/i18n/index.ts";

let image: NativeImage | null = null;
/** Drawn for each scale of the screen. */
function icon(): NativeImage {
  if (image) return image;
  image = nativeImage.createEmpty();
  for (const [scaleFactor, dataURL] of [
    [1, at100] as const,
    [1.25, at125] as const,
    [1.5, at150] as const,
    [2, at200] as const,
  ]) {
    image.addRepresentation({ scaleFactor, dataURL });
  }
  return image;
}

export function showBadge(window: BrowserWindow, waiting: number, t: () => Translate): void {
  if (window.isDestroyed()) return;
  if (process.platform === "win32") {
    window.setOverlayIcon(waiting > 0 ? icon() : null, waiting > 0 ? t()("vault.badge") : "");
  }
  if (process.platform === "darwin") app.dock?.setBadge(waiting === 0 ? "" : waiting > 99 ? "99+" : String(waiting));
}
