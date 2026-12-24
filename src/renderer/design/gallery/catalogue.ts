import source from "../../../../docs/design/catalogue.md?raw";
import { NEW_STRINGS, type Translate } from "../strings";

/** A stand-in for the app's own lookup: the catalogue's tables, as they are. */
export function translator(lang: "en" | "fr"): Translate {
  const at = lang === "en" ? 0 : 1;
  const strings = new Map<string, string>();
  for (const line of source.split("\n")) {
    const row = /^\| `([\w.]+)` \| (.*?) \| (.*?) \|$/.exec(line);
    if (row && !strings.has(row[1])) strings.set(row[1], row[2 + at]);
  }
  for (const [key, texts] of Object.entries(NEW_STRINGS)) strings.set(key, texts[at]);

  return (key, values = {}) => {
    const found = strings.get(key);
    if (found === undefined) {
      console.warn(`no string for ${key}`);
      return key;
    }
    const forms = found.split(" · ");
    const n = Number(values.n ?? values.total);
    const plural = "n" in values || "total" in values;
    const text = plural && forms.length === 2 ? forms[n > 1 || (n === 0 && lang === "en") ? 1 : 0] : found;
    return text.replace(/ \(form chosen by.*\)$/, "").replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ""));
  };
}
