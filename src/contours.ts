import { random } from "./random";

/** Smooth 2D gradient noise, repeatable per seed. */
function noise(seed: number) {
  const next = random(seed);
  const angle = Float32Array.from({ length: 256 }, () => next() * Math.PI * 2);
  const perm = Uint8Array.from({ length: 256 }, () => Math.floor(next() * 256));
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const corner = (ix: number, iy: number, dx: number, dy: number) => {
    const a = angle[perm[(perm[ix & 255] + iy) & 255]];
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };
  return (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const u = fade(fx), v = fade(fy);
    const top = corner(ix, iy, fx, fy) * (1 - u) + corner(ix + 1, iy, fx - 1, fy) * u;
    const low = corner(ix, iy + 1, fx, fy - 1) * (1 - u) + corner(ix + 1, iy + 1, fx - 1, fy - 1) * u;
    return top * (1 - v) + low * v;
  };
}

export interface Terrain {
  /** Ordinary contour lines, and the heavier line drawn every fourth level. */
  minor: Path2D;
  major: Path2D;
}

/**
 * Builds topographic contour lines with marching squares.
 * `feature` is the rough width in pixels of a hill.
 */
export function terrain(seed: number, width: number, height: number, feature: number): Terrain {
  const cell = 5;
  const cols = Math.ceil(width / cell) + 1;
  const rows = Math.ceil(height / cell) + 1;
  const n = noise(seed);
  const field = new Float32Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const px = (x * cell) / feature, py = (y * cell) / feature;
      field[y * cols + x] = n(px, py) + 0.35 * n(px * 2.1 + 40, py * 2.1 + 40);
    }
  }

  const minor = new Path2D();
  const major = new Path2D();
  const step = 0.075;
  for (let level = -12; level <= 12; level++) {
    // The offset keeps lines off the noise's own zero crossings, which are grid-shaped.
    const h = level * step + 0.013;
    const path = level % 4 === 0 ? major : minor;
    for (let y = 0; y < rows - 1; y++) {
      for (let x = 0; x < cols - 1; x++) {
        const i = y * cols + x;
        const a = field[i], b = field[i + 1], c = field[i + cols + 1], d = field[i + cols];
        const key = (a > h ? 8 : 0) | (b > h ? 4 : 0) | (c > h ? 2 : 0) | (d > h ? 1 : 0);
        if (key === 0 || key === 15) continue;
        const top = [(x + (h - a) / (b - a)) * cell, y * cell];
        const right = [(x + 1) * cell, (y + (h - b) / (c - b)) * cell];
        const bottom = [(x + (h - d) / (c - d)) * cell, (y + 1) * cell];
        const left = [x * cell, (y + (h - a) / (d - a)) * cell];
        const line = (p: number[], q: number[]) => {
          path.moveTo(p[0], p[1]);
          path.lineTo(q[0], q[1]);
        };
        switch (key) {
          case 1: case 14: line(left, bottom); break;
          case 2: case 13: line(bottom, right); break;
          case 3: case 12: line(left, right); break;
          case 4: case 11: line(top, right); break;
          case 6: case 9: line(top, bottom); break;
          case 7: case 8: line(left, top); break;
          case 5: line(left, top); line(bottom, right); break;
          case 10: line(left, bottom); line(top, right); break;
        }
      }
    }
  }
  return { minor, major };
}
