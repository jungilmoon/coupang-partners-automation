// One measure per chart (small multiples, never a dual axis). Single series → no legend; the title
// names it. Thin bars with a rounded top anchored to the baseline, recessive axes, and a full-height
// hover target per day with a native tooltip. Server-rendered SVG, no chart library.
type Point = { date: string; value: number };

const W = 640;
const H = 140;
const PAD = { top: 12, right: 8, bottom: 22, left: 44 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

export function BarSeries({ title, points, format }: { title: string; points: Point[]; format: (n: number) => string }) {
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / Math.max(1, points.length);
  const barW = Math.min(24, Math.max(4, slot - 2)); // ≤24px, 2px gap between adjacent bars
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const total = points.reduce((s, p) => s + p.value, 0);

  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{title}</span>
        <span className="text-xs text-neutral-500">기간 합계 {format(total)}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full text-neutral-500" role="img" aria-label={`${title} 일별 막대그래프`}>
        {/* recessive gridlines: 0, half, max */}
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(max * t)} y2={y(max * t)} stroke="currentColor" strokeOpacity={t === 0 ? 0.5 : 0.15} />
            <text x={PAD.left - 6} y={y(max * t) + 4} textAnchor="end" fontSize="10" fill="currentColor">
              {format(max * t)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          const top = y(p.value);
          const h = PAD.top + innerH - top;
          const r = Math.min(4, barW / 2, h);
          return (
            <g key={p.date} className="group">
              {h > 0 && (
                <path
                  d={`M${cx - barW / 2},${PAD.top + innerH} V${top + r} Q${cx - barW / 2},${top} ${cx - barW / 2 + r},${top} H${cx + barW / 2 - r} Q${cx + barW / 2},${top} ${cx + barW / 2},${top + r} V${PAD.top + innerH} Z`}
                  className="fill-[#257de0] group-hover:fill-[#1b64be] dark:fill-[#338ced]"
                />
              )}
              {/* hit target bigger than the mark */}
              <rect x={cx - slot / 2} y={PAD.top} width={slot} height={innerH} fill="transparent">
                <title>{`${p.date} · ${title} ${format(p.value)}`}</title>
              </rect>
              {(i === 0 || i === points.length - 1 || i === Math.floor(points.length / 2)) && (
                <text x={cx} y={H - 6} textAnchor="middle" fontSize="10" fill="currentColor">
                  {p.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
