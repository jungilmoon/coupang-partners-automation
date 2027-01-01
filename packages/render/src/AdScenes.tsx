// Ad-style scenes: one product, one story, told over licensed footage and drawn pictures of things (2026-12-31). The product,
// its own Coupang photo with the background removed, is set down on the clean place at the end and moves
// on to a plain background for its feature. A scene with neither shows the product instead. Footage
// carries STOCK_SCENE_LABEL, a drawn scene and the plan B clip AD_SCENE_LABEL; plain screens need no label.
import { AD_SCENE_LABEL, STOCK_SCENE_LABEL } from "@repo/content/browser";
import { AbsoluteFill, Easing, Img, OffthreadVideo, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { AdFiles, AdStill } from "./ad-files";
import { fitFont, splitAdText, splitNumbers } from "./ad-text";
import { COLORS, SAFE_AREA } from "./timing";

/** Length of the plan B clip; a longer scene plays it slower instead of freezing on the last frame. */
const CLIP_SEC = 5;

const PICTURE = { width: "100%", height: "100%", objectFit: "cover", transformOrigin: "50% 40%" } as const;
/** Footage stays bright; only the text's place is darkened. */
const SHADE = "linear-gradient(180deg, rgba(8,12,24,0.3) 0%, rgba(8,12,24,0) 16%, rgba(8,12,24,0) 54%, rgba(8,12,24,0.42) 72%, rgba(8,12,24,0.3) 100%)";
export const PLAIN = "radial-gradient(circle at 50% 62%, #1d4f97 0%, #0d2c5e 55%, #081c40 100%)";

export type AdView = "clip" | "footage" | "drawn" | "product";
/** What a single frame of a scene (cover, last screen) shows. */
export const stillView = (still: AdStill | null): AdView => (still ? (still.drawn ? "drawn" : "footage") : "product");
/** What a staged scene shows. */
export const adView = (files: AdFiles, index: number, clipScene: number | null): AdView =>
  files.clip && clipScene === index ? "clip" : (files.scenes[index]?.frames ?? 0) > 0 ? (files.scenes[index]!.drawn ? "drawn" : "footage") : "product";

/** The scene's picture: the clip, the footage, or a plain background. */
export function AdShot({ files, index, durationInFrames, view }: { files: AdFiles; index: number; durationInFrames: number; view: AdView }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (view === "product") return <AbsoluteFill style={{ background: PLAIN }} />;
  // Footage has its own camera: only a slight push within the shot.
  const style = { ...PICTURE, transform: `scale(${1.02 + 0.03 * (frame / Math.max(1, durationInFrames))})` };
  const rate = Math.min(1, (CLIP_SEC * fps - 2) / Math.max(1, durationInFrames));
  return (
    <AbsoluteFill style={{ overflow: "hidden", background: COLORS.bgTop }}>
      {view === "clip" ? (
        <OffthreadVideo muted src={staticFile(files.clip!)} playbackRate={rate} style={style} />
      ) : (
        <Img src={staticFile(`ad-${index}/${String(Math.min(frame, files.scenes[index]!.frames - 1)).padStart(3, "0")}.jpg`)} style={style} />
      )}
      <AbsoluteFill style={{ background: SHADE }} />
    </AbsoluteFill>
  );
}

/** A scene without any picture: the product on its own, never still. */
export function AdStandIn({ cutout, photo, durationInFrames }: { cutout: string | null | undefined; photo: string | undefined; durationInFrames: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame, fps, config: { damping: 14, stiffness: 130 } });
  const push = frame / Math.max(1, durationInFrames);
  return (
    <div style={{ position: "absolute", left: 190, top: 480, transform: `translateY(${(1 - s) * 90 + Math.sin(frame / 14) * 8}px) scale(${0.9 + 0.1 * s + 0.06 * push}) rotate(${-3 + 5 * push}deg)` }}>
      <AdProduct cutout={cutout} photo={photo} size={700} />
    </div>
  );
}

/** No photo of the product could be had: a card with its name, or a "?" before the reveal (the name is the answer). */
const NAME_LINE = 9;
function nameLines(name: string): string[] {
  const lines: string[] = [];
  for (const word of name.split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && [...last, ...word].length < NAME_LINE) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** The product without its background, outlined in white like a sticker; or the photo in a white card; or its name. */
export function AdProduct({ cutout, photo, name = "?", size, tilt = 0, standing = false }: { name?: string; cutout: string | null | undefined; photo: string | undefined; size: number; tilt?: number; standing?: boolean }) {
  if (cutout && standing) {
    // As if it stood in the footage: no sticker outline, and a shadow where it touches the table.
    return (
      <div style={{ position: "relative", width: size, height: size }}>
        <div style={{ position: "absolute", left: "4%", right: "4%", bottom: -size * 0.035, height: size * 0.1, borderRadius: "50%", background: "radial-gradient(closest-side, rgba(20,12,4,0.75), rgba(20,12,4,0.35) 55%, rgba(20,12,4,0))", filter: "blur(9px)" }} />
        <Img src={staticFile(cutout)} style={{ position: "relative", width: "100%", height: "100%", objectFit: "contain", objectPosition: "50% 100%", filter: "drop-shadow(0 8px 14px rgba(20,12,4,0.35))" }} />
      </div>
    );
  }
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
  if (!photo) {
    const lines = nameLines(name);
    const font = Math.min(...lines.map((l) => fitFont(l, size * 0.84, size * 0.5)), (size * 0.8) / lines.length / 1.2);
    return (
      <div style={{ width: size, height: size, borderRadius: 36, background: "#ffffff", color: "#0d2c5e", boxShadow: "0 26px 60px rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", whiteSpace: "nowrap", lineHeight: 1.2, fontWeight: 900, fontSize: font, transform: `rotate(${tilt}deg)` }}>
        <div>
          {lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      </div>
    );
  }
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

/** Where the product stands at the reveal, and where it goes for its feature. */
const REVEAL = { left: 225, top: 690, size: 630 };
const FEATURE = { left: 90, top: 680, size: 900 };
/** The feature's background covers the footage within this many frames. */
export const AD_FEATURE_FADE = 10;

/** Product reveal: set down on the clean place of the footage; on a plain background it pops up in a burst of light. */
export function AdReveal({ lead, name, cutout, photo, stock = false }: { lead: string; name: string; cutout: string | null | undefined; photo: string | undefined; stock?: boolean }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - 5, fps, config: { damping: 12, stiffness: 130 } });
  const standing = stock && Boolean(cutout);
  const glow = standing ? 0 : interpolate(frame, [5, 16], [0, 0.85], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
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
      <div style={{ position: "absolute", left: REVEAL.left, top: REVEAL.top, opacity: Math.min(1, s * 2), transform: standing ? `translateY(${(1 - s) * -160}px)` : `translateY(${(1 - s) * 420}px) scale(${0.5 + 0.5 * s})` }}>
        <AdProduct cutout={cutout} photo={photo} size={REVEAL.size} tilt={(1 - s) * -10} standing={standing} name={name} />
      </div>
      <AdText text={{ small: lead, big: name }} top={1345} />
    </AbsoluteFill>
  );
}

/** One feature in huge type over navy; the product comes from where the reveal left it, up to the camera. */
export function AdFeature({ text, name, cutout, photo, durationInFrames }: { text: string; name: string; cutout: string | null | undefined; photo: string | undefined; durationInFrames: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - 6, fps, config: pop });
  const go = interpolate(frame, [0, 16], [0, 1], { easing: Easing.inOut(Easing.cubic), extrapolateRight: "clamp" });
  const push = interpolate(frame, [16, Math.max(17, durationInFrames)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const at = (k: keyof typeof REVEAL) => REVEAL[k] + (FEATURE[k] - REVEAL[k]) * go;
  const numbers = /\d/.test(text);
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <AbsoluteFill style={{ opacity: Math.min(1, frame / AD_FEATURE_FADE), background: PLAIN }} />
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
        <AdProduct cutout={cutout} photo={photo} size={at("size")} name={name} />
      </div>
    </AbsoluteFill>
  );
}

/** Where the products stand on the last screen, by how many there are. */
const OTHER_SIZE: Record<number, number> = { 1: 500, 2: 430, 3: 310 };
const OTHERS_BOTTOM = 1530;

/** Last screen of an ad: the clean place again, with other products of the same guide set down one by one. No prices, no names. */
export function AdOthers({ files }: { files: AdFiles }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const size = OTHER_SIZE[files.others.length] ?? 310;
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      {files.last ? <Img src={staticFile(files.last.src)} style={{ ...PICTURE, transform: "scale(1.05)" }} /> : <AbsoluteFill style={{ background: PLAIN }} />}
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgba(8,12,24,0.72) 0%, rgba(8,12,24,0.66) 44%, rgba(8,12,24,0.12) 58%, rgba(8,12,24,0) 100%)" }} />
      <div style={{ position: "absolute", left: 40, right: 40, top: OTHERS_BOTTOM - size, display: "flex", justifyContent: "space-evenly" }}>
        {files.others.map((src, i) => {
          const s = spring({ frame: frame - 14 - i * 9, fps, config: { damping: 13, stiffness: 150 } });
          return (
            <div key={src} style={{ opacity: Math.min(1, s * 2), transform: `translateY(${(1 - s) * -150}px)` }}>
              <AdProduct cutout={src.endsWith(".png") ? src : undefined} photo={src} size={size} standing={files.last !== null} />
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

export function AdLabel({ view }: { view: AdView }) {
  if (view === "product") return null;
  return (
    <div style={{ position: "absolute", top: 76, left: SAFE_AREA.left, padding: "3px 12px", borderRadius: 8, background: COLORS.band, color: COLORS.text, fontSize: 25, fontWeight: 700 }}>
      {view === "footage" ? STOCK_SCENE_LABEL : AD_SCENE_LABEL}
    </div>
  );
}
