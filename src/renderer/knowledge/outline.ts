/** The headings of a text as it is drawn: what its contents list, and where they lead. */
import { type RefObject, useEffect, useRef, useState } from "react";
import type { OutlineHeading } from "../design/index.ts";

const HEADINGS = ":scope > .a-prose > :is(h1, h2, h3, h4, h5, h6)";
/** A heading this far down the view is the one being read. */
const READ_AT = 96;
const levelOf = (heading: Element) => Number(heading.tagName[1]);

export interface Outline {
  headings: OutlineHeading[];
  current?: string | undefined;
  onGo(id: string): void;
}

/** `body` holds the drawn text, which a long one completes little by little; it is there while `shown`. */
export function useOutline(body: RefObject<HTMLElement | null>, shown: boolean): Outline {
  const [headings, setHeadings] = useState<OutlineHeading[]>([]);
  const [current, setCurrent] = useState<string>();
  const nodes = useRef<HTMLElement[]>([]);

  useEffect(() => {
    const host = shown ? body.current : null;
    const scroller = host?.closest<HTMLElement>(".a-detail, .a-reader-page, .a-guide-text");
    if (!host || !scroller) return;
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = scroller.getBoundingClientRect().top + READ_AT;
        const at = nodes.current.findLastIndex((node) => node.getBoundingClientRect().top <= top);
        setCurrent(String(Math.max(0, at)));
      });
    };
    const read = () => {
      nodes.current = [...host.querySelectorAll<HTMLElement>(HEADINGS)];
      const top = Math.min(...nodes.current.map(levelOf));
      const next = nodes.current.map((node, i) => ({
        id: String(i),
        title: node.textContent ?? "",
        depth: Math.min(2, levelOf(node) - top) as OutlineHeading["depth"],
      }));
      setHeadings((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
      follow();
    };
    read();
    const drawn = new MutationObserver(read);
    drawn.observe(host, { childList: true, subtree: true });
    scroller.addEventListener("scroll", follow, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      drawn.disconnect();
      scroller.removeEventListener("scroll", follow);
    };
  }, [body, shown]);

  return { headings, current, onGo: (id) => nodes.current[Number(id)]?.scrollIntoView({ block: "start" }) };
}
