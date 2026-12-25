/** Where dictated words go in a text (docs/design/components-voice.md 5). */

/** The words as they are written after `before`: a space parts them from what is not one. */
export function wordsAfter(before: string, phrase: string): string {
  const words = phrase.trim();
  return words && /\S$/.test(before) ? ` ${words}` : words;
}

/** Where a place of `was` is in `is`, after one edit. Typed at that place, it goes before it. */
export function moved(at: number, was: string, is: string): number {
  const most = Math.min(was.length, is.length);
  let start = 0;
  while (start < most && was[start] === is[start]) start++;
  // Among equal letters, the edit may as well be the one that touches the place.
  start = Math.min(start, at);
  let end = 0;
  while (end < most - start && was[was.length - 1 - end] === is[is.length - 1 - end]) end++;
  const from = start;
  const to = was.length - end;
  if (at < from || (at === from && to > from)) return at;
  return at >= to ? at + is.length - was.length : is.length - end;
}

/** What takes the words of one take, where its caret was when it began. */
export interface Place {
  write(phrase: string): void;
  end(): void;
}
