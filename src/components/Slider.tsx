import { useState } from "react";

interface Props {
  label: string;
  value: number;
  max: number;
  step?: number;
  disabled?: boolean;
  valueText?: string;
  /** Called continuously while dragging. */
  onInput?(value: number): void;
  /** Called once, when the handle is let go. */
  onCommit?(value: number): void;
}

export function Slider({ label, value, max, step = 1, disabled, valueText, onInput, onCommit }: Props) {
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? value;
  const commit = () => {
    if (drag === null) return;
    onCommit?.(drag);
    setDrag(null);
  };
  return (
    <input
      type="range" className="slider" aria-label={label} aria-valuetext={valueText}
      min={0} max={max} step={step} value={shown} disabled={disabled}
      style={{ "--fill": `${max ? (shown / max) * 100 : 0}%` } as React.CSSProperties}
      onChange={(e) => {
        const next = Number(e.target.value);
        onInput?.(next);
        if (onCommit) setDrag(next);
      }}
      onPointerUp={commit} onKeyUp={commit} onBlur={commit}
    />
  );
}
