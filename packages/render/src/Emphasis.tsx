// Emphasis motion: an arrow that grows from the presenter's hand to its target, a highlighter
// sweeping under a name, a circle drawn around a graphic, and a checklist that ticks itself.
import { Check } from "lucide-react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, type ArrowHead, type ArrowMotion } from "./timing";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

type Pt = { x: number; y: number };

/** The arrow's route as points, so every motion is revealed the same way. */
function route(motion: ArrowMotion, a: Pt, b: Pt): Pt[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const dir = { x: dx / len, y: dy / len };
  const perp = { x: -dir.y, y: dir.x };
  const at = (t: number, off = 0, back = 0) => ({
    x: a.x + dx * t + perp.x * off + dir.x * back,
    y: a.y + dy * t + perp.y * off + dir.y * back,
  });
  const pts: Pt[] = [];
  const N = 60;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    if (motion === "draw") pts.push(at(t, Math.sin(Math.PI * t) * -90));
    else if (motion === "zigzag") pts.push(at(t, t > 0.08 && t < 0.88 ? Math.sin(t * Math.PI * 7) * 26 : 0));
    else if (motion === "loop") {
      const u = (t - 0.35) / 0.3;
      if (u > 0 && u < 1) pts.push(at(t, 70 * (1 - Math.cos(2 * Math.PI * u)), -70 * Math.sin(2 * Math.PI * u)));
      else pts.push(at(t));
    } else pts.push(at(t));
  }
  return pts;
}

const toD = (pts: Pt[]) => pts.map((p, i) => `${i ? "L" : "M"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");

function Head({ kind, angle, scale }: { kind: ArrowHead; angle: number; scale: number }) {
  const frame = useCurrentFrame();
  const stroke = { stroke: COLORS.accent, strokeWidth: 7, fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <g transform={`rotate(${angle}) scale(${scale})`}>
      {kind === "triangle" ? <path d="M 0 0 L -30 -18 L -23 0 L -30 18 Z" fill={COLORS.accent} /> : null}
      {kind === "open" ? <path d="M -26 -20 L 0 0 L -26 20" {...stroke} /> : null}
      {kind === "double" ? (
        <>
          <path d="M -26 -20 L 0 0 L -26 20" {...stroke} />
          <path d="M -44 -20 L -18 0 L -44 20" {...stroke} opacity={0.6} />
        </>
      ) : null}
      {kind === "dot" ? (
        <>
          <circle r={13} fill={COLORS.accent} />
          <circle r={13 + ((frame % 24) / 24) * 22} fill="none" stroke={COLORS.accent} strokeWidth={4} opacity={1 - (frame % 24) / 24} />
        </>
      ) : null}
    </g>
  );
}

/**
 * An arrow from (x1,y1) to (x2,y2) that moves differently per style: drawn along a curve, shot and
 * bouncing, zigzagging, looping, marching dashes or chevrons; heads vary too (see arrowFor).
 */
export function Arrow({
  x1,
  y1,
  x2,
  y2,
  motion,
  head,
  delay = 0,
}: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  motion: ArrowMotion;
  head: ArrowHead;
  delay?: number;
}) {
  const frame = useCurrentFrame() - delay;
  const { fps } = useVideoConfig();
  if (frame < 0) return null;
  const a = { x: x1, y: y1 };
  const b = { x: x2, y: y2 };
  const pts = route(motion, a, b);
  // "shoot" overshoots and springs back; the others ease in over ~16 frames.
  const p =
    motion === "shoot"
      ? spring({ frame, fps, config: { damping: 7, stiffness: 170 } })
      : interpolate(frame, [0, 16], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const shown = Math.min(1, p);
  const last = pts[pts.length - 1]!;
  const prev = pts[pts.length - 3]!;
  const angle = (Math.atan2(last.y - prev.y, last.x - prev.x) * 180) / Math.PI;
  const tip = motion === "shoot" ? { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p } : last;
  const headIn = spring({ frame: frame - (motion === "shoot" ? 0 : 12), fps, config: { damping: 8, stiffness: 200 } });
  const settle = frame > 22 ? 1 + Math.max(0, Math.sin((frame - 22) / 4)) * 0.15 : 1;
  const line = { stroke: COLORS.accent, strokeWidth: 7, fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const };

  let body: React.ReactNode = null;
  if (motion === "chevrons") {
    body = [0.15, 0.35, 0.55, 0.75].map((t, i) => {
      const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const appear = interpolate(frame - i * 4, [0, 6], [0, 1], clamp);
      const wave = 0.45 + 0.55 * Math.max(0, Math.sin((frame - i * 5) / 5));
      return (
        <g key={i} transform={`translate(${at.x} ${at.y}) rotate(${angle})`} opacity={appear * wave}>
          <path d="M -16 -18 L 4 0 L -16 18" {...line} strokeWidth={9} />
        </g>
      );
    });
  } else if (motion === "dashed") {
    const end = { x: a.x + (b.x - a.x) * shown, y: a.y + (b.y - a.y) * shown };
    body = <path d={`M ${a.x} ${a.y} L ${end.x} ${end.y}`} {...line} strokeDasharray="22 16" strokeDashoffset={-frame * 3} />;
  } else {
    body = <path d={toD(pts)} {...line} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - shown} />;
  }

  return (
    <svg width={1080} height={1920} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
      {body}
      {shown > 0.8 || motion === "shoot" ? (
        <g transform={`translate(${tip.x} ${tip.y})`}>
          <Head kind={head} angle={angle} scale={headIn * settle} />
        </g>
      ) : null}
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
