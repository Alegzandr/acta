/** The Keyboard shortcuts page: every key, found by what it does. */
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { ViewId } from "../../shared/layout.ts";
import { useKeyNames } from "../commands/hints.ts";
import { useApp } from "../context.ts";
import { Column, Kbd, Page, PageHead, TextField } from "../design/index.ts";
import { hasView } from "../workbench/views.ts";
import { matching, shortcutGroups } from "./shortcut-groups.ts";
import "./shortcuts.css";

const TOGGLE = "view.toggle.";
const isDrawn = (id: string) => !id.startsWith(TOGGLE) || hasView(id.slice(TOGGLE.length) as ViewId);

export function ShortcutsPage() {
  const { t, info } = useApp();
  const keyName = useKeyNames();
  const [query, setQuery] = useState("");
  const all = useMemo(
    () => shortcutGroups(t, { mac: info.platform === "darwin", linux: info.platform === "linux" }, isDrawn),
    [t, info.platform],
  );
  const shown = matching(all, query);
  return (
    <Page head={<PageHead title={t("cmd.shortcuts")} />}>
      <Column scroll>
        <div className="p-shortcuts-filter">
          <TextField
            icon={Search}
            autoFocus
            aria-label={t("shortcuts.filter")}
            placeholder={t("shortcuts.filter")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {shown.length === 0 && <p className="a-quiet">{t("shortcuts.none", { query: query.trim() })}</p>}
        <div className="p-shortcuts">
          {shown.map(({ label, rows }) => (
            <section key={label} aria-label={label}>
              <h2>{label}</h2>
              <dl>
                {rows.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>
                      {row.keys.map((chord) => (
                        <Kbd key={chord} keys={keyName(chord)} />
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </Column>
    </Page>
  );
}
