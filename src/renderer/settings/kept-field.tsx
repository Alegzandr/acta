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
  // biome-ignore lint/correctness/useExhaustiveDependencies: another stored value takes the place of what was typed
  useEffect(() => {
    setTyped(null);
    setWrong(null);
  }, [value]);

  const keep = async () => {
    if (typed === null) return;
    if (typed.trim() === value) return restore();
    const said = await save(typed.trim());
    if (!mounted.current) return;
    if (said === false) restore();
    else setWrong(said);
  };
  const restore = () => {
    setTyped(null);
    setWrong(null);
  };

  // A tab changed by its key takes the field away without a blur.
  const latest = useRef(keep);
  latest.current = keep;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void latest.current();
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
