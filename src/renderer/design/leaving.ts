/** What floats fades as it goes (DESIGN.md, motion): menus, pickers and tooltips. */
import { type RefObject, useLayoutEffect } from "react";

/** Over the longest fade: a hidden window ends no animation. */
const GONE_MS = 500;

/**
 * The element itself is gone at once, with its keys and its focus. A copy that
 * nothing can press, read or find fades in its place. `name` is its class: the
 * copy has `<name>-gone`, so that it does not count as open. No fade when
 * another one of that name takes over, nor for one that opens beside another.
 */
export function useFadeOut(box: RefObject<HTMLElement | null>, name: string): void {
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    if (taken.has(name) || others(element, name)) element.style.animation = "none";
    return () => {
      const copy = element.cloneNode(true) as HTMLElement;
      const focused = [...element.querySelectorAll("*")].indexOf(document.activeElement as Element);
      const { scrollTop } = element;
      taken.add(name);
      queueMicrotask(() => {
        taken.delete(name);
        if (document.querySelector(`.${name}`)) return;
        copy.classList.replace(name, `${name}-gone`);
        copy.style.animation = "";
        copy.inert = true;
        copy.ariaHidden = "true";
        copy.removeAttribute("role");
        copy.querySelectorAll("*")[focused]?.setAttribute("data-lit", "");
        document.body.append(copy);
        copy.scrollTop = scrollTop;
        const remove = () => copy.remove();
        copy.addEventListener("animationend", remove);
        setTimeout(remove, GONE_MS);
      });
    };
  }, [box, name]);
}

/** Those whose one has just gone: what comes in the same draw takes over. */
const taken = new Set<string>();
const others = (element: Element, name: string) =>
  [...document.querySelectorAll(`.${name}`)].some((one) => one !== element);
