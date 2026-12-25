import type { store } from "../store.ts";

/** How loud the microphone is. It follows the sound as it comes, with no easing. */
export function Level({ of }: { of: ReturnType<typeof store<number>> }) {
  const level = of.use();
  return (
    <span className="a-voice-level" aria-hidden>
      <span style={{ width: `${level * 100}%` }} />
    </span>
  );
}
