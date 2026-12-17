// Emphasis motion: an arrow that grows from the presenter's hand to its target, a highlighter
// sweeping under a name, a circle drawn around a graphic, and a checklist that ticks itself.
import { Check } from "lucide-react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS } from "./timing";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** A curved arrow drawn from (x1,y1) to (x2,y2) over ~14 frames, then its head pops and pulses. */
export function GrowArrow({ x1, y1, x2, y2, delay = 0 }: { x1: number; y1: number; x2: number; y2: number; delay?: number }) {
  const frame = useCurrentFrame() - delay;
  const { fps } = useVideoConfig();
  const p = interpolate(frame, [0, 14], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  if (p <= 0) return null;
  const cx = (x1 + x2) / 2 - 90;
  const cy = (y1 + y2) / 2 + 20;
  const L = 1000;
  const head = spring({ frame: frame - 12, fps, config: { damping: 7, stiffness: 200 } });
  const pulse = 1 + Math.max(0, Math.sin((frame - 20) / 4)) * 0.18 * (frame > 20 ? 1 : 0);
  const angle = (Math.atan2(y2 - cy, x2 - cx) * 180) / Math.PI;
  return (
    <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
      <path
        d={`M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`}
        stroke={COLORS.accent}
        strokeWidth={14}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={L}
        strokeDashoffset={L * (1 - p)}
      />
      <g transform={`translate(${x2} ${y2}) rotate(${angle}) scale(${head * pulse})`}>
        <path d="M 0 0 L -42 -26 L -32 0 L -42 26 Z" fill={COLORS.accent} />
      </g>
    </svg>
  );
}

/** Wraps text with a marker stroke that sweeps in behind it. */
export function Highlight({ children, delay = 0 }: { children: React.ReactNode; delay?: number }) {
  const frame = useCurrentFrame() - delay;
  const w = interpolate(frame, [0, 12], [0, 100], { ...clamp, easing: Easing.out(Easing.quad) });
  return (
    <span style={{ position: "relative", display: "inline-block" }}>
      <span
        style={{
          position: "absolute",
          left: -10,
          bottom: 4,
          height: "42%",
          width: `calc(${w}% + 20px)`,
          borderRadius: 10,
          background: "rgba(255,122,26,0.55)",
          transform: "skewX(-8deg)",
        }}
      />
      <span style={{ position: "relative" }}>{children}</span>
    </span>
  );
}

/** A hand-drawn-looking circle around a centered square of `size`. */
export function DrawCircle({ size, delay = 0 }: { size: number; delay?: number }) {
  const frame = useCurrentFrame() - delay;
  const p = interpolate(frame, [0, 16], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const r = size / 2 + 34;
  const c = 2 * Math.PI * r;
  return (
    <svg width={r * 2 + 20} height={r * 2 + 20} style={{ position: "absolute", left: size / 2 - r - 10, top: size / 2 - r - 10, overflow: "visible" }}>
      <circle
        cx={r + 10}
        cy={r + 10}
        r={r}
        stroke="#ffffff"
        strokeWidth={8}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - p)}
        transform={`rotate(-110 ${r + 10} ${r + 10})`}
        opacity={0.9}
      />
    </svg>
  );
}

/** Items appear one by one, each with a check that pops. */
export function Checklist({ items, delay = 0 }: { items: string[]; delay?: number }) {
  const frame = useCurrentFrame() - delay;
  const { fps } = useVideoConfig();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      {items.map((item, i) => {
        const s = spring({ frame: frame - i * 10, fps, config: { damping: 12, stiffness: 150 } });
        const tick = spring({ frame: frame - i * 10 - 6, fps, config: { damping: 6, stiffness: 220 } });
        return (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 22, opacity: s, transform: `translateX(${(1 - s) * 80}px)` }}>
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: 32,
                background: COLORS.accent,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transform: `scale(${tick})`,
              }}
            >
              <Check size={42} color="#1a0d00" strokeWidth={3.5} />
            </div>
            <span style={{ color: COLORS.text, fontSize: 62, fontWeight: 900, wordBreak: "keep-all" }}>{item}</span>
          </div>
        );
      })}
    </div>
  );
}
