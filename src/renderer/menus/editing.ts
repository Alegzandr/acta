/**
 * The Edit menu's own part: what fields, the terminal and the selected text do
 * by themselves with a key, done from a menu for what had the focus.
 */
import { type CommandHandlers, isTyping } from "../commands/use-commands.ts";

/** Told as a key: the editor and the terminal keep their own text and history. */
function press(target: Element, key: string, held: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): void {
  const upper = key.toUpperCase();
  const own = { key: held.shiftKey ? upper : key, code: `Key${upper}`, keyCode: upper.charCodeAt(0) };
  target.dispatchEvent(new KeyboardEvent("keydown", { ...own, ...held, bubbles: true, cancelable: true }));
}

function hasSelection(target: Element | null): boolean {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    return target.selectionStart !== null && target.selectionStart !== target.selectionEnd;
  }
  return !(document.getSelection()?.isCollapsed ?? true);
}

/** For the element that has, or had, the focus. Undo and Redo are here only in a field: elsewhere they are Acta's. */
export function editingHandlers(target: Element | null, mac: boolean): CommandHandlers {
  const command = mac ? { metaKey: true } : { ctrlKey: true };
  if (target?.closest(".t-view")) {
    return {
      // Claude Code's there.
      undo: { run() {}, disabled: true },
      redo: { run() {}, disabled: true },
      "edit.cut": { run() {}, disabled: true },
      "edit.copy": {
        run: () => press(target, "c", mac ? command : { ...command, shiftKey: true }),
        ...(!mac && { keys: "Mod+Shift+C" }),
      },
      "edit.paste": { run: () => void window.acta.paste(false), ...(!mac && { keys: "Mod+Shift+V" }) },
    };
  }
  const typing = isTyping(target);
  const selected = hasSelection(target);
  const editor = target?.closest(".cm-editor") ? target : null;
  const step = (redo: boolean) => () =>
    editor ? press(editor, "z", { ...command, shiftKey: redo }) : void window.acta.edit(redo ? "redo" : "undo");
  return {
    ...(typing && { undo: { run: step(false) }, redo: { run: step(true) } }),
    "edit.cut": { run: () => void window.acta.edit("cut"), disabled: !typing || !selected },
    "edit.copy": { run: () => void window.acta.edit("copy"), disabled: !selected },
    "edit.paste": { run: () => void window.acta.paste(false), disabled: !typing },
    "edit.paste_plain": {
      run() {
        // The editor learns from the key that the next paste is plain.
        if (editor) press(editor, "v", { ...command, shiftKey: true });
        void window.acta.paste(true);
      },
      disabled: !editor,
    },
    "edit.select_all": { run: () => void window.acta.edit("selectAll"), disabled: !typing },
  };
}
