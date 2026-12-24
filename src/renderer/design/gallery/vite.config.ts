import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** `npx vite --config src/renderer/design/gallery/vite.config.ts`. Never part of the app's build. */
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  server: { port: 5199, fs: { strict: false } },
  build: { outDir: "../../../../target/design-gallery", emptyOutDir: true },
});
