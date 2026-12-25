/** Dictation in a plain field, which the browser edits: its own undo stays whole. */
import { moved, type Place, wordsAfter } from "./insert.ts";

/** `late`: the text once the field is gone. */
export function placeInField(field: HTMLTextAreaElement, late: (text: string) => void): Place {
  let at = field.selectionEnd;
  let text = field.value;
  const follow = () => {
    at = moved(at, text, field.value);
    text = field.value;
  };
  field.addEventListener("input", follow);
  return {
    write(phrase) {
      const words = wordsAfter(text.slice(0, at), phrase);
      if (!words) return;
      if (!field.isConnected) {
        text = text.slice(0, at) + words + text.slice(at);
        at += words.length;
        return late(text);
      }
      const { selectionStart, selectionEnd, value } = field;
      const active = document.activeElement;
      const follows = selectionStart === selectionEnd && selectionEnd === at;
      const from = at;
      field.focus({ preventScroll: true });
      field.setSelectionRange(at, at);
      // Of all ways to write in a field, the one that can be undone.
      document.execCommand("insertText", false, words);
      if (!follows) {
        // The field may have taken less than it was given: it has a longest length.
        const added = field.value.length - value.length;
        const after = (place: number) => (place >= from ? place + added : place);
        field.setSelectionRange(after(selectionStart), after(selectionEnd));
      }
      if (active instanceof HTMLElement && active !== field) active.focus({ preventScroll: true });
    },
    end: () => field.removeEventListener("input", follow),
  };
}
