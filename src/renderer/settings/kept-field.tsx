/** A setting that is typed: kept on Enter or when it is left, Esc brings back what is stored. There is no Save. */
import { useEffect, useRef, useState } from "react";
import { FieldNote, TextField } from "../design/index.ts";

interface Props {
  id?: string;
  label: string;
  value: string;
  placeholder?: string;
  max?: number;
  /** Resolves to what is wrong with it, if anything; false when it is what was stored, said otherwise. */
  save(text: string): Promise<string | null | false>;
}

export function KeptField({ id, label, value, placeholder, max, save }: Props) {
  /** Null: what is stored is shown. */
  const [typed, setTyped] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  /** What was last sent: typing may have gone on since. */
  const sent = useRef<string | null>(null);
  const settle = () => {
    setTyped((now) => (now === sent.current ? null : now));
    setWrong(null);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was sent is stored now, and shown as it was stored
  useEffect(settle, [value]);

  const keep = async () => {
    if (typed === null) return;
    if (typed.trim() === value) return restore();
    sent.current = typed;
    const said = await save(typed.trim());
    if (!mounted.current) return;
    if (said === false) settle();
    else setWrong(said);
  };
  const restore = () => {
    setTyped(null);
    setWrong(null);
  };

  // A tab changed by its key takes the field away without a blur, and so does the end of Acta.
  const latest = useRef(keep);
  latest.current = keep;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const leaving = () => void latest.current();
    window.addEventListener("beforeunload", leaving);
    return () => {
      mounted.current = false;
      window.removeEventListener("beforeunload", leaving);
      leaving();
    };
  }, []);

  return (
    <div className="a-setting-field">
      <TextField
        id={id}
        aria-label={label}
        value={typed ?? value}
        placeholder={placeholder}
        maxLength={max}
        invalid={wrong !== null}
        onChange={(e) => {
          setTyped(e.target.value);
          setWrong(null);
        }}
        onBlur={() => void keep()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") void keep();
          else if (e.key === "Escape" && typed !== null) {
            e.stopPropagation();
            restore();
          }
        }}
      />
      {wrong && <FieldNote tone="danger">{wrong}</FieldNote>}
    </div>
  );
}
