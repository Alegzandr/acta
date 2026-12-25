/** The third-party notices every package carries. A package without them must not exist. */
import fs from "node:fs";
import path from "node:path";
import { root } from "./build.mjs";

const NOTICE = /^(licen[cs]e|copying|notice|ofl)/i;

/** Every npm package whose code ships: what `package.json` depends on, and what the page bundles. */
function shipped() {
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")).packages;
  const own = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const queue = [...Object.keys(own.dependencies), ...own.bundled];
  const seen = new Set();
  for (const name of queue) {
    if (seen.has(name)) continue;
    const entry = lock[`node_modules/${name}`];
    if (!entry) throw new Error(`${name} is not in package-lock.json`);
    seen.add(name);
    queue.push(...Object.keys(entry.dependencies ?? {}));
  }
  return [...seen].sort();
}

export function writeLicenses(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(root, "LICENSE"), path.join(dir, "Acta-LICENSE.txt"));
  const parts = shipped().map((name) => {
    const from = path.join(root, "node_modules", name);
    const about = JSON.parse(fs.readFileSync(path.join(from, "package.json"), "utf8"));
    const { version, repository, author } = about;
    // Old packages list theirs.
    const license = about.license ?? about.licenses?.map(({ type }) => type).join(" or ");
    const texts = fs.readdirSync(from).filter((file) => NOTICE.test(file));
    if (!license) throw new Error(`${name} states no licence`);
    const by = texts.length === 0 && author ? `\nCopyright ${author.name ?? author}` : "";
    const head = `${name} ${version}\n${license}${by}\n${repository?.url ?? repository ?? ""}`;
    return [head, ...texts.map((file) => fs.readFileSync(path.join(from, file), "utf8").trim())].join("\n\n");
  });
  fs.writeFileSync(path.join(dir, "THIRD-PARTY-NPM.txt"), parts.join(`\n\n${"=".repeat(80)}\n\n`));
  fs.cpSync(path.join(root, "scripts/licenses/third-party"), dir, { recursive: true });
  const fonts = path.join(root, "assets/fonts");
  for (const font of fs.readdirSync(fonts)) {
    const notice = fs.readdirSync(path.join(fonts, font)).find((file) => NOTICE.test(file));
    if (!notice) throw new Error(`assets/fonts/${font} has no licence file`);
    fs.copyFileSync(path.join(fonts, font, notice), path.join(dir, `${font}-${notice}`));
  }
}
