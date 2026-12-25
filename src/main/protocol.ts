/** Serves the page's own files as `acta://app/`, and nothing else. */
import fs from "node:fs/promises";
import path from "node:path";
import { protocol } from "electron";

export const APP_ORIGIN = "acta://app";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
};

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** Before the app is ready. */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: "acta", privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  ]);
}

export function serveApp(root: string): void {
  protocol.handle("acta", async (request) => {
    const url = new URL(request.url);
    const file = path.join(root, path.normalize(decodeURIComponent(url.pathname)));
    const type = TYPES[path.extname(file)];
    if (url.host !== "app" || !file.startsWith(root + path.sep) || !type) return new Response(null, { status: 404 });
    try {
      return new Response(new Uint8Array(await fs.readFile(file)), {
        headers: { "content-type": type, "content-security-policy": CSP, "x-content-type-options": "nosniff" },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
