// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { CrashScreen } from "../src/renderer/crash.tsx";

function Broken(): never {
  throw new Error("broken");
}

test("a page that cannot be drawn leaves words and a way back, not a blank window", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const host = document.createElement("div");
  act(() =>
    createRoot(host).render(
      <CrashScreen language="fr">
        <Broken />
      </CrashScreen>,
    ),
  );
  expect(host.querySelector("h2")?.textContent).toBe("Acta n’a pas pu afficher cette fenêtre");
  expect(host.querySelector("button")?.textContent).toBe("Réessayer");
});
