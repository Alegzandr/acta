/** The updater window (docs/design/components-app.md 5): no React, it has to be there at once. */

import mark from "../../../assets/icons/acta.png";
import type { UpdaterBridge } from "../../shared/updater.ts";
import "../design/fonts.css";
import "../design/tokens.css";
import "../design/base.css";
import "./updater.css";

const { updater } = window as unknown as { updater: UpdaterBridge };
const find = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;
const [box, line, bar, percent] = [
  find("main"),
  find("p > span"),
  find<HTMLProgressElement>("progress"),
  find<HTMLOutputElement>("output"),
];
find<HTMLImageElement>("img").src = mark;

updater.onView((view) => {
  const root = document.documentElement;
  root.dataset.theme = view.theme;
  root.lang = view.language;
  box.hidden = false;
  box.toggleAttribute("data-failed", view.failed);
  if (line.textContent !== view.line) line.textContent = view.line;
  bar.hidden = view.done === null;
  bar.value = view.done ?? 0;
  percent.value = view.percent;
});
