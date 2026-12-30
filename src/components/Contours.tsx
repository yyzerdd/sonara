import { useLayoutEffect, useRef } from "react";
import { terrain, type Terrain } from "../contours";

/** The last few, since going back and forth asks for the same ones again. */
const drawn = new Map<string, Terrain>();

function cached(seed: number, width: number, height: number, feature: number): Terrain {
  const key = `${seed} ${width} ${height} ${feature}`;
  const found = drawn.get(key) ?? terrain(seed, width, height, feature);
  drawn.delete(key);
  drawn.set(key, found);
  if (drawn.size > 12) drawn.delete(drawn.keys().next().value!);
  return found;
}

interface Props {
  seed: number;
  /** Rough width of a hill in pixels. */
  feature?: number;
  className?: string;
}

/**
 * Topographic lines behind a surface. Drawn once per seed and size, then left
 * alone, so it costs nothing while music plays.
 */
export function Contours({ seed, feature = 190, className = "" }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const el = box.current!, canvas = sheet.current!;
    let frame = 0;
    const draw = () => {
      const width = el.clientWidth, height = el.clientHeight;
      if (!width || !height) return;
      const { minor, major } = cached(seed, width, height, feature);
      const scale = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      // In pixels, not percent: a box that grows shows less for a moment
      // instead of stretching the old lines.
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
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
    };
    // Now, so it's there the first time anything is.
    draw();
    let first = true;
    const observer = new ResizeObserver(() => {
      if (first) return void (first = false);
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
      <canvas ref={sheet} />
    </div>
  );
}
