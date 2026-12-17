// Cinematic finishing (2026-12-18): a slow camera push per scene, film grain, vignette, a warm
// colour grade and a light leak on every scene change. All procedural: no footage, no cost.
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";

/** Slowly pushes in and drifts sideways over the scene; the direction alternates per scene. */
export function CameraMove({ index, durationInFrames, children }: { index: number; durationInFrames: number; children: React.ReactNode }) {
  const frame = useCurrentFrame();
  const p = Math.min(1, frame / Math.max(1, durationInFrames));
  const scale = 1 + 0.045 * p;
  const dx = (index % 2 === 0 ? 1 : -1) * 18 * p;
  const dy = -10 * p;
  return <AbsoluteFill style={{ transform: `translate(${dx}px, ${dy}px) scale(${scale})`, transformOrigin: "50% 40%" }}>{children}</AbsoluteFill>;
}

/** Animated film grain (an SVG noise whose seed changes every frame). */
export function FilmGrain({ opacity = 0.09 }: { opacity?: number }) {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ opacity, mixBlendMode: "overlay", pointerEvents: "none" }}>
      <svg width="100%" height="100%">
        <filter id="grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={frame % 12} stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain)" />
      </svg>
    </AbsoluteFill>
  );
}

export function Vignette() {
  return (
    <AbsoluteFill
      style={{ pointerEvents: "none", background: "radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 45%, rgba(0,0,0,0.55) 100%)" }}
    />
  );
}

/** A warm flash of light that sweeps across at a scene change. */
export function LightLeak() {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [0, 5, 16], [0, 0.55, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const x = interpolate(frame, [0, 16], [-500, 900], { extrapolateRight: "clamp" });
  if (o <= 0) return null;
  return (
    <AbsoluteFill style={{ pointerEvents: "none", mixBlendMode: "screen", opacity: o }}>
      <div
        style={{
          position: "absolute",
          left: x,
          top: -200,
          width: 700,
          height: 2400,
          transform: "rotate(18deg)",
          background: "linear-gradient(90deg, rgba(255,140,40,0) 0%, rgba(255,170,80,0.9) 45%, rgba(255,90,120,0.6) 60%, rgba(255,140,40,0) 100%)",
          filter: "blur(40px)",
        }}
      />
    </AbsoluteFill>
  );
}
