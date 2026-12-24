interface Props {
  text: string;
  /** Only where nothing around it says so already (`.a-prose` of the design). */
  role?: "lead" | "document";
  /** Opens a file of the folder; without it, paths are not links. */
  onOpenPath?(path: string): void;
}

/** What people and agents wrote. Paragraphs only until the Markdown part lands: this is its one door. */
export function Markdown({ text }: Props) {
  return text
    .split(/\n{2,}/)
    .filter((block) => block.trim())
    .map((block, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: blocks of one immutable text
      <p key={i} style={{ whiteSpace: "pre-wrap" }}>
        {block}
      </p>
    ));
}
