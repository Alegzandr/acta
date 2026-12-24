import { useEffect, useMemo, useRef, useState } from "react";
import { type TranscriptLine, TranscriptRow } from "../design/index.ts";

const BLOCK = 50;
/** Two lines each, about what a sentence takes. */
const GUESSED = BLOCK * 56;
/** How far from view a block is drawn. */
const NEAR = "1500px";

/** Up to 20,000 lines, drawn by blocks as the reader comes near them. A block drawn once stays: a selection may hold it. */
export function Lines({ lines, timed }: { lines: TranscriptLine[]; timed: boolean }) {
  const blocks = useMemo(
    () => Array.from({ length: Math.ceil(lines.length / BLOCK) }, (_, i) => lines.slice(i * BLOCK, (i + 1) * BLOCK)),
    [lines],
  );
  return blocks.map((block, i) => <Block key={block[0]?.id} first={i === 0} lines={block} timed={timed} />);
}

function Block({ lines, timed, first }: { lines: TranscriptLine[]; timed: boolean; first: boolean }) {
  const [near, setNear] = useState(first);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (near || !box.current) return;
    // `scrollMargin`: the text scrolls in its own region on a wide page.
    const options: IntersectionObserverInit & { scrollMargin: string } = { rootMargin: NEAR, scrollMargin: NEAR };
    const observer = new IntersectionObserver((seen) => {
      if (seen.some(({ isIntersecting }) => isIntersecting)) setNear(true);
    }, options);
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [near]);
  return (
    <div ref={box} className="r-block" style={near ? undefined : { height: GUESSED }}>
      {near && lines.map((line) => <TranscriptRow key={line.id} line={line} timed={timed} />)}
    </div>
  );
}
