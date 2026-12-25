/** The buttons of the extensions beside the address, and the question that one of them asks. */
import { Puzzle } from "lucide-react";
import { useState } from "react";
import type { ExtensionButton, ExtensionAsk as Question } from "../../shared/browser-setup.ts";
import type { WebInstance } from "../../shared/web.ts";
import { useApp } from "../context.ts";
import { Button, Dialog, DialogForm, ExtensionIcon, IconButton, TextArea, ToolExtension } from "../design/index.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { asks, setup } from "./setup.ts";

/** The others are in a menu: the address needs the room. */
const BESIDE_MAX = 3;

export function ExtensionButtons({ browser: { key, buttons, panel } }: { browser: WebInstance }) {
  const { t } = useApp();
  const { extensions } = setup.use();
  const [menu, openMenu] = useMenu();
  const iconOf = ({ id }: ExtensionButton) => extensions.find((one) => one.id === id)?.icon ?? null;
  const press = ({ id }: ExtensionButton) => void window.acta.browser.press(key, id);
  const beside = buttons.length > BESIDE_MAX ? buttons.slice(0, BESIDE_MAX - 1) : buttons;
  const others = buttons.slice(beside.length);
  const label = t("browser.extensions");
  return (
    <>
      {beside.map((one) => (
        <ToolExtension
          key={one.id}
          icon={iconOf(one)}
          title={one.title}
          badge={one.badge}
          enabled={one.enabled}
          pressed={panel?.id === one.id}
          onPress={() => press(one)}
        />
      ))}
      {others.length > 0 && (
        <IconButton
          compact
          icon={Puzzle}
          label={label}
          aria-haspopup="menu"
          onClick={(e) =>
            openMenu(
              e.currentTarget,
              label,
              others.map((one) => ({
                ...{ label: one.title, lead: <ExtensionIcon icon={iconOf(one)} />, disabled: !one.enabled },
                run: () => press(one),
              })),
            )
          }
        />
      )}
      {menu}
    </>
  );
}

/** Mounted once, in the app: a page of an extension waits for the answer, whatever is on screen. */
export function ExtensionAsk() {
  const [first] = asks.use();
  return first ? <Ask key={first.id} ask={first} /> : null;
}

function Ask({ ask: { id, extension, message, value } }: { ask: Question }) {
  const { t } = useApp();
  const [text, setText] = useState(value);
  const answer = (given: string | null) => {
    asks.set(asks.get().filter((one) => one.id !== id));
    void window.acta.browser.answer(id, given);
  };
  return (
    <Dialog label={extension} onClose={() => answer(null)}>
      <DialogForm
        title={extension}
        text={message}
        onSubmit={() => answer(text)}
        actions={
          <>
            <Button onClick={() => answer(null)}>{t("common.cancel")}</Button>
            <Button type="submit" variant="primary">
              {t("browser.ask.ok")}
            </Button>
          </>
        }
      >
        <TextArea
          data-autofocus
          aria-label={message}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            answer(text);
          }}
        />
      </DialogForm>
    </Dialog>
  );
}
