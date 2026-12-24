/** What people and agents wrote. Paragraphs only until the Markdown part lands: this is its one door. */
export function Markdown({ text }: { text: string }) {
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
