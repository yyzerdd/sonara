import { useEffect, useRef } from "react";
import { terrain } from "../contours";

interface Props {
  seed: number;
  /** Rough width of a hill in pixels. */
  feature?: number;
  /** 0 to 1. When set, the terrain left of this point is lit in the accent color. */
  progress?: number;
  className?: string;
}

/**
 * Topographic lines behind a surface. Drawn once per seed and size, then left
 * alone, so it costs nothing while music plays.
 */
export function Contours({ seed, feature = 190, progress, className = "" }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const lit = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = box.current!;
    let frame = 0;
    const draw = () => {
      const width = el.clientWidth, height = el.clientHeight;
      if (!width || !height) return;
      const { minor, major } = terrain(seed, width, height, feature);
      const scale = window.devicePixelRatio || 1;
      for (const canvas of [base.current, lit.current]) {
        if (!canvas) continue;
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext("2d")!;
        ctx.scale(scale, scale);
        ctx.strokeStyle = getComputedStyle(canvas).color;
        ctx.lineCap = "round";
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        ctx.stroke(minor);
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1.4;
        ctx.stroke(major);
      }
    };
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [seed, feature]);

  return (
    <div ref={box} className={`contours ${className}`} aria-hidden="true">
      <canvas ref={base} />
      {progress !== undefined && (
        <canvas
          ref={lit}
          className="contours-lit"
          style={{ clipPath: `inset(0 ${(1 - progress) * 100}% 0 0)` }}
        />
      )}
    </div>
  );
}
