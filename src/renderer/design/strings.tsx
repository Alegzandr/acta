import { createContext, use } from "react";

/**
 * How the design reads its few own labels (section names, tooltips). The app
 * passes its catalogue lookup; keys are those of docs/design/catalogue.md
 * 10.4, plus the new ones listed in NEW_STRINGS until they are in it.
 */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

const StringsContext = createContext<Translate>((key) => key);

export const StringsProvider = StringsContext.Provider;

export function useStrings(): Translate {
  return use(StringsContext);
}

/** Keys the redesign adds: [English, French]. `one · many` is a plural. */
export const NEW_STRINGS: Record<string, [string, string]> = {
  "titlebar.search": ["Search or run a command", "Rechercher ou lancer une commande"],
  "filter.author": ["Author", "Auteur"],
  "author.you_inline": ["you", "vous"],
  "table.none": ["No topic matches this filter.", "Aucun sujet ne correspond à ce filtre."],
  "page.start_claude": ["Start Claude Code", "Lancer Claude Code"],
};
