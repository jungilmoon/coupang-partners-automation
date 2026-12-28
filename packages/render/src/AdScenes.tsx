// Ad-style scenes (2026-12-29): one product, one story. The AI person fills the screen in one unbroken
// take; then the product, its own Coupang photo with the background removed, appears in front of the
// smiling person and moves on to a plain background for its feature. Cover, disclosure and end card are the same as before. Every staged scene
// carries AD_SCENE_LABEL; the feature scene shows no AI picture.
import { AD_SCENE_LABEL } from "@repo/content/browser";
import { AbsoluteFill, Easing, Img, OffthreadVideo, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { AdFiles } from "./ad-files";
import { fitFont, splitAdText, splitNumbers } from "./ad-text";
import { COLORS, SAFE_AREA } from "./timing";

/** Length of the plan B clip; a longer scene plays it slower instead of freezing on the last frame. */
const CLIP_SEC = 5;

/** The slow camera push runs through the whole take, not scene by scene. */
const cameraAt = (p: number) => `scale(${1.03 + 0.09 * p}) translate(${8 * p}px, ${-10 * p}px)`;
const PICTURE = { width: "100%", height: "100%", objectFit: "cover", transformOrigin: "50% 40%" } as const;
const SHADE = "linear-gradient(180deg, rgba(8,12,24,0.4) 0%, rgba(8,12,24,0.05) 22%, rgba(8,12,24,0) 46%, rgba(8,12,24,0.55) 72%, rgba(8,12,24,0.5) 100%)";

/** The scene's picture: the clip, the moving frames or a still. `take`: where this scene sits in the unbroken take. */
export function AdShot({ files, index, durationInFrames, isClip, take }: { files: AdFiles; index: number; durationInFrames: number; isClip: boolean; take: { from: number; total: number } }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const scene = files.scenes[index]!;
  const style = { ...PICTURE, transform: cameraAt((take.from + frame) / Math.max(1, take.total)) };
  const rate = Math.min(1, (CLIP_SEC * fps - 2) / Math.max(1, durationInFrames));
  const clip = isClip && files.clip;
  // Next to a clip the pictures do not match exactly: dissolve instead of jumping.
  const before = index > 0 ? files.scenes[index - 1]! : null;
  const soft = clip ? interpolate(frame, [0, 8], [0, 1], { extrapolateRight: "clamp" }) : 1;
  return (
    <AbsoluteFill style={{ overflow: "hidden", background: COLORS.bgTop }}>
      {soft < 1 && before ? <Img src={staticFile(before.still)} style={{ ...style, position: "absolute" }} /> : null}
      {clip ? (
        <OffthreadVideo muted src={staticFile(clip)} playbackRate={rate} style={{ ...style, opacity: soft }} />
      ) : (
        <Img src={staticFile(scene.frames > 0 ? `ad-${index}/${String(Math.min(frame, scene.frames - 1)).padStart(3, "0")}.jpg` : scene.still)} style={style} />
      )}
      <AbsoluteFill style={{ background: SHADE }} />
    </AbsoluteFill>
  );
}

/** The product without its background, outlined in white like a sticker; or the photo in a white card. */
export function AdProduct({ cutout, photo, size, tilt = 0 }: { cutout: string | null | undefined; photo: string | undefined; size: number; tilt?: number }) {
  if (cutout) {
    const outline = [
      [5, 0],
      [-5, 0],
      [0, 5],
      [0, -5],
    ].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 #ffffff)`);
    return (
      <div style={{ width: size, height: size, display: "flex", alignItems: "center", justifyContent: "center", transform: `rotate(${tilt}deg)`, filter: `${outline.join(" ")} drop-shadow(0 26px 34px rgba(0,0,0,0.5))` }}>
        <Img src={staticFile(cutout)} style={{ maxWidth: "100%", maxHeight: "100%", width: "100%", height: "100%", objectFit: "contain" }} />
      </div>
    );
  }
  if (!photo) return null;
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 36,
        background: "#ffffff",
        boxShadow: "0 26px 60px rgba(0,0,0,0.5)",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transform: `rotate(${tilt}deg)`,
      }}
    >
      <Img src={staticFile(photo)} style={{ width: "90%", height: "90%", objectFit: "contain" }} />
    </div>
  );
}

const TEXT_WIDTH = 940;
const pop = { damping: 12, stiffness: 170 };

/** The scene's big text: small first line, big second line, each popping in. */
export function AdText({ text, top }: { text: string | { small: string; big: string }; top: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { small, big } = typeof text === "string" ? splitAdText(text) : text;
  const line = (delay: number) => {
    const s = spring({ frame: frame - delay, fps, config: pop });
    return { opacity: Math.min(1, s * 1.4), transform: `translateY(${(1 - s) * 46}px) scale(${0.86 + 0.14 * s})` };
  };
  return (
    <div style={{ position: "absolute", left: 0, right: 0, top, textAlign: "center", color: "#ffffff", lineHeight: 1.18, whiteSpace: "nowrap", textShadow: "0 4px 0 rgba(0,0,0,0.35), 0 10px 34px rgba(0,0,0,0.8)" }}>
      {small ? <div style={{ fontSize: fitFont(small, TEXT_WIDTH, 74), fontWeight: 700, ...line(1) }}>{small}</div> : null}
      <div style={{ fontSize: fitFont(big, TEXT_WIDTH, 118), fontWeight: 900, ...line(small ? 6 : 2) }}>{big}</div>
    </div>
  );
}

/** Where the product stands in front of the person, and where it goes for its feature. */
const REVEAL = { left: 225, top: 690, size: 630 };
const FEATURE = { left: 90, top: 680, size: 900 };
/** The feature's background covers the person within this many frames. */
export const AD_FEATURE_FADE = 10;

/** Product reveal: it pops up in the smiling person's hands' place, with a burst of light behind it. */
export function AdReveal({ lead, name, cutout, photo }: { lead: string; name: string; cutout: string | null | undefined; photo: string | undefined }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - 5, fps, config: { damping: 12, stiffness: 130 } });
  const glow = interpolate(frame, [5, 16], [0, 0.85], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          left: REVEAL.left + REVEAL.size / 2 - 620,
          top: REVEAL.top + REVEAL.size / 2 - 620,
          width: 1240,
          height: 1240,
          opacity: glow,
          background: "repeating-conic-gradient(rgba(255,255,255,0.5) 0deg 9deg, rgba(255,255,255,0.12) 9deg 18deg)",
          maskImage: "radial-gradient(circle, black 30%, transparent 66%)",
          WebkitMaskImage: "radial-gradient(circle, black 30%, transparent 66%)",
          transform: `rotate(${frame * 0.4}deg)`,
        }}
      />
      <div style={{ position: "absolute", left: REVEAL.left, top: REVEAL.top, opacity: Math.min(1, s * 2), transform: `translateY(${(1 - s) * 420}px) scale(${0.5 + 0.5 * s})` }}>
        <AdProduct cutout={cutout} photo={photo} size={REVEAL.size} tilt={(1 - s) * -10} />
      </div>
      <AdText text={{ small: lead, big: name }} top={1345} />
    </AbsoluteFill>
  );
}

/** One feature in huge type over navy; the product comes from where the reveal left it, up to the camera. */
export function AdFeature({ text, cutout, photo, durationInFrames }: { text: string; cutout: string | null | undefined; photo: string | undefined; durationInFrames: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - 6, fps, config: pop });
  const go = interpolate(frame, [0, 16], [0, 1], { easing: Easing.inOut(Easing.cubic), extrapolateRight: "clamp" });
  const push = interpolate(frame, [16, Math.max(17, durationInFrames)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const at = (k: keyof typeof REVEAL) => REVEAL[k] + (FEATURE[k] - REVEAL[k]) * go;
  const numbers = /\d/.test(text);
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: Math.min(1, frame / AD_FEATURE_FADE), background: "radial-gradient(circle at 50% 62%, #1d4f97 0%, #0d2c5e 55%, #081c40 100%)" }} />
      {numbers ? (
        <div style={{ position: "absolute", left: 0, right: 0, top: 380, textAlign: "center", whiteSpace: "nowrap", fontWeight: 900, fontSize: fitFont(text, TEXT_WIDTH, 170), opacity: Math.min(1, s * 1.4), transform: `scale(${1.12 - 0.12 * s})`, textShadow: "0 10px 34px rgba(0,0,0,0.5)" }}>
          {splitNumbers(text).map((t, i) => (
            <span key={i} style={{ color: t.number ? "#ffffff" : "#ffd23f" }}>
              {t.text}
            </span>
          ))}
        </div>
      ) : (
        <AdText text={text} top={340} />
      )}
      <div style={{ position: "absolute", left: at("left"), top: at("top"), transform: `translateY(${Math.sin((frame / 15) * go) * 6}px) scale(${1 + 0.07 * push}) rotate(${-2 * go + 3 * push}deg)` }}>
        <AdProduct cutout={cutout} photo={photo} size={at("size")} />
      </div>
    </AbsoluteFill>
  );
}

export function AdLabel() {
  return (
    <div style={{ position: "absolute", top: 76, left: SAFE_AREA.left, padding: "3px 12px", borderRadius: 8, background: COLORS.band, color: COLORS.text, fontSize: 25, fontWeight: 700 }}>
      {AD_SCENE_LABEL}
    </div>
  );
}
