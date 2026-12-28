// Ad-style scenes (2026-12-29): the AI person fills the screen and the product is its own Coupang
// photo with the background removed. Title, subtitles, disclosure and end card stay the same as in
// the classic look. Every staged scene carries AD_SCENE_LABEL.
import { AD_SCENE_LABEL } from "@repo/content/browser";
import { AbsoluteFill, Img, OffthreadVideo, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { AdFiles } from "./ad-files";
import { COLORS, SAFE_AREA } from "./timing";

/** Length of the plan B clip; a longer scene plays it slower instead of freezing on the last frame. */
const CLIP_SEC = 5;

/** The scene's picture: the clip, the moving frames or a still, with a slow camera push. */
export function AdShot({ files, index, durationInFrames, isClip }: { files: AdFiles; index: number; durationInFrames: number; isClip: boolean }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const scene = files.scenes[index]!;
  const p = Math.min(1, frame / Math.max(1, durationInFrames));
  const punch = interpolate(frame, [0, 6], [0.05, 0], { extrapolateRight: "clamp" });
  const dir = index % 2 === 0 ? 1 : -1;
  const style = {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    transform: `scale(${1.03 + 0.06 * p + (index > 0 ? punch : 0)}) translate(${dir * 10 * p}px, ${-8 * p}px)`,
    transformOrigin: "50% 40%",
  } as const;
  const rate = Math.min(1, (CLIP_SEC * fps - 2) / Math.max(1, durationInFrames));
  return (
    <AbsoluteFill style={{ overflow: "hidden", background: COLORS.bgTop }}>
      {isClip && files.clip ? (
        <OffthreadVideo muted src={staticFile(files.clip)} playbackRate={rate} style={style} />
      ) : (
        <Img src={staticFile(scene.frames > 0 ? `ad-${index}/${String(Math.min(frame, scene.frames - 1)).padStart(3, "0")}.jpg` : scene.still)} style={style} />
      )}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(8,12,24,0.45) 0%, rgba(8,12,24,0.08) 28%, rgba(8,12,24,0) 50%, rgba(8,12,24,0.35) 100%)" }} />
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

/** The product flies in over the picture's lower right, away from the face and the subtitles. */
export function AdProductPop({ cutout, photo }: { cutout: string | null | undefined; photo: string | undefined }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - 8, fps, config: { damping: 11, stiffness: 130 } });
  return (
    <div style={{ position: "absolute", right: 60, top: 880, transform: `translateX(${(1 - s) * 620}px) translateY(${Math.sin(frame / 13) * 8}px) scale(${0.7 + 0.3 * s})` }}>
      <AdProduct cutout={cutout} photo={photo} size={480} tilt={Math.sin(frame / 26) * 2} />
    </div>
  );
}

export function AdLabel() {
  return (
    <div style={{ position: "absolute", top: 76, left: SAFE_AREA.left, padding: "3px 12px", borderRadius: 8, background: COLORS.band, color: COLORS.text, fontSize: 25, fontWeight: 700 }}>
      {AD_SCENE_LABEL}
    </div>
  );
}
