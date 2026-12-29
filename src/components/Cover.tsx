import { memo, useState } from "react";
import { provider } from "../media/provider";
import type { Artwork } from "../media/types";
import { hash, random } from "../random";
import { useSession } from "../server/session";
import { imageSrc } from "../server/transport";

/** Ground, main shape, second shape. */
const PALETTES = [
  ["#27305c", "#f2a65a", "#e4e0d4"],
  ["#5b2140", "#f28c8c", "#f6d8ae"],
  ["#0f4c4a", "#8fd3b6", "#f3e9c6"],
  ["#d9cfc0", "#2c2a4a", "#c8553d"],
  ["#3b2a78", "#b79cff", "#f4c4e0"],
  ["#1f3b2c", "#d9e26b", "#7bb08a"],
  ["#c9583f", "#fbe3c0", "#3a1c32"],
  ["#a9c4d9", "#1f3a5f", "#f4f1e8"],
];

function Shapes({ seed }: { seed: number }) {
  const next = random(seed);
  const [ground, a, b] = PALETTES[Math.floor(next() * PALETTES.length)];
  const style = Math.floor(next() * 6);
  const r = next(), q = next();
  let shapes;
  if (style === 0) {
    shapes = (
      <>
        <circle cx={30 + r * 40} cy={42} r={20 + q * 8} fill={a} />
        <path d={`M0 ${66 - q * 8} Q25 ${52 + r * 10} 52 66T100 ${58 + q * 8}V100H0Z`} fill={b} />
        <path d="M0 80Q30 68 60 82T100 76V100H0Z" fill={ground} opacity=".75" />
      </>
    );
  } else if (style === 1) {
    shapes = [46, 36, 26, 16, 7].map((size, i) => (
      <circle key={size} cx={r > 0.5 ? 50 : 100} cy={q > 0.5 ? 50 : 100}
        r={size * (r > 0.5 && q > 0.5 ? 0.9 : 1.7)} fill={[a, ground, b, ground, a][i]} />
    ));
  } else if (style === 2) {
    shapes = Array.from({ length: 9 }, (_, i) => {
      const h = 18 + next() * 62;
      return <rect key={i} x={9 + i * 9.4} y={50 - h / 2} width="5" height={h} rx="2.5" fill={i % 4 === 2 ? b : a} />;
    });
  } else if (style === 3) {
    shapes = (
      <g transform={`rotate(${r > 0.5 ? 45 : -30} 50 50)`}>
        <rect x="-30" y={18 + q * 10} width="160" height="20" fill={a} />
        <rect x="-30" y={46 + q * 10} width="160" height="8" fill={b} />
        <rect x="-30" y={62 + q * 10} width="160" height="3" fill={a} />
      </g>
    );
  } else if (style === 4) {
    shapes = Array.from({ length: 16 }, (_, i) => {
      const x = (i % 4) * 25, y = Math.floor(i / 4) * 25;
      const turn = Math.floor(next() * 4) * 90;
      return (
        <path key={i} d={`M${x} ${y}H${x + 25}A25 25 0 0 1 ${x} ${y + 25}Z`}
          fill={next() > 0.7 ? b : a} transform={`rotate(${turn} ${x + 12.5} ${y + 12.5})`} />
      );
    });
  } else {
    shapes = (
      <>
        <path d={`M${10 + r * 20} 100V44A${24 + q * 6} ${24 + q * 6} 0 0 1 ${58 + r * 20 + q * 12} 44V100Z`} fill={a} />
        <path d={`M${24 + r * 20} 100V50A14 14 0 0 1 ${52 + r * 20} 50V100Z`} fill={b} />
      </>
    );
  }
  return <><rect width="100" height="100" fill={ground} />{shapes}</>;
}

/** A thumbs up, the same one as on the like buttons. */
function Liked() {
  return (
    <>
      <rect width="100" height="100" fill="#a489ff" />
      <g transform="translate(19 18) scale(2.6)" stroke="#a489ff">
        <path fill="#241b45" stroke="none" d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
        <path fill="none" strokeWidth="1.3" d="M7 10v12" />
      </g>
    </>
  );
}

/** An arrow onto a line, the same one as on the download buttons. */
function Downloaded() {
  return (
    <>
      <rect width="100" height="100" fill="#241b45" />
      <g transform="translate(20 20) scale(2.5)" fill="none" stroke="#a489ff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 17V3M6 11l6 6 6-6M19 21H5" />
      </g>
    </>
  );
}

/** Lightens a color that would vanish against the dark background. */
function lift(hex: string): string {
  const parts = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const peak = Math.max(...parts, 1);
  const scale = Math.max(1, 190 / peak);
  return `rgb(${parts.map((p) => Math.round(peak < 24 ? 150 : p * scale)).join(" ")})`;
}

/** The main color of a cover, used to tint page headers. */
export function coverColor(artwork: Artwork): string {
  if (artwork.kind === "remote") return artwork.color ? lift(artwork.color) : "#a489ff";
  if (artwork.kind === "liked" || artwork.kind === "downloads") return "#a489ff";
  return PALETTES[Math.floor(random(artwork.seed)() * PALETTES.length)][1];
}

interface Props {
  artwork: Artwork;
  round?: boolean;
  /** Pixels to ask the server for. Twice the display size looks sharp everywhere. */
  size?: number;
}

export const Cover = memo(function Cover({ artwork, round = false, size = 120 }: Props) {
  // Redraws when the connection moves between addresses, goes away or comes back.
  const via = useSession((s) => `${s.address} ${s.away} ${s.visits}`);
  const url = provider.artworkUrl(artwork, size);
  const [failed, setFailed] = useState<string | null>(null);
  const className = round ? "cover cover-round" : "cover";
  if (url && via + url !== failed) {
    return (
      <img className={className} src={imageSrc(url)} alt="" loading="lazy" decoding="async" draggable={false}
        style={{ backgroundColor: artwork.kind === "remote" ? artwork.color : undefined }} onError={() => setFailed(via + url)} />
    );
  }
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true">
      {artwork.kind === "liked" ? (
        <Liked />
      ) : artwork.kind === "downloads" ? (
        <Downloaded />
      ) : (
        <Shapes seed={artwork.kind === "generated" ? artwork.seed : hash(artwork.id)} />
      )}
    </svg>
  );
});
