// The opening cover (operator request 2026-12-18: "the start should look like a thumbnail"): the
// first COVER_MS of the video and cover.jpg. A huge hook with a marker highlight over the scene-1
// mood background, a big presenter pointing up at it, the scene icon and the code badge. The
// narration already runs underneath; the disclosure band is drawn above this by the template.
import { Fragment } from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { AdProduct } from "./AdScenes";
import { coverTitle } from "./ad-text";
import { IconBadge, fontFamily, type ShortProps } from "./CashPickShort";
import { PRESENTER, PresenterSilent } from "./Presenter";
import { COLORS, SAFE_AREA, coverExit } from "./timing";

/** Presenter drawn 1.7× and placed bottom-left (its own layout is in 1080×1920 coordinates). */
const BIG = { scale: 1.7, left: 40, top: 1150 };

export function ShortCover({ props, coverFrames }: { props: ShortProps; coverFrames: number }) {
  const frame = useCurrentFrame();
  const { opacity, scale } = coverExit(frame, coverFrames);
  const ad = props.ad ? props.adFiles : undefined;
  const backdrop = ad ? ad.cover?.src : props.backdrops?.[0];
  // The first product with a clean cut-out, else the first product photo.
  const cutout = ad?.cutouts.find(Boolean);
  const photo = props.productImages?.find(Boolean);
  const title = ad ? coverTitle(props.hook, 1080 - SAFE_AREA.left * 2 - 12, 118) : undefined;
  return (
    <AbsoluteFill style={{ opacity, transform: `scale(${scale})`, fontFamily, background: `linear-gradient(170deg, ${COLORS.bgTop}, ${COLORS.bgBottom})` }}>
      {backdrop ? (
        <Img
          src={staticFile(backdrop)}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", filter: ad ? "brightness(0.95) saturate(1.12)" : "brightness(0.62) saturate(1.15)", transform: "scale(1.06)" }}
        />
      ) : null}
      <AbsoluteFill
        style={{
          background: ad
            ? "linear-gradient(180deg, rgba(8,12,24,0.25) 0%, rgba(8,12,24,0) 25%, rgba(8,12,24,0) 38%, rgba(8,12,24,0.6) 58%, rgba(8,12,24,0.7) 100%)"
            : "linear-gradient(180deg, rgba(8,12,24,0.35) 0%, rgba(8,12,24,0.1) 45%, rgba(8,12,24,0.75) 100%)",
        }}
      />
      <div style={{ position: "absolute", top: ad ? 850 : 330, left: SAFE_AREA.left, display: "flex", gap: 14 }}>
        <span style={{ padding: "10px 26px", borderRadius: 999, background: COLORS.accent, color: "#1a0d00", fontSize: 40, fontWeight: 900 }}>
          {props.siteName} 구매 가이드
        </span>
      </div>
      <div
        style={{
          position: "absolute",
          // An ad keeps the face clear: the hook sits below it.
          top: ad ? 935 : 430,
          left: SAFE_AREA.left,
          right: SAFE_AREA.left,
          color: "#ffffff",
          fontSize: title?.font ?? 118,
          fontWeight: 900,
          lineHeight: 1.18,
          wordBreak: "keep-all",
          textShadow: "0 8px 0 rgba(0,0,0,0.35), 0 18px 40px rgba(0,0,0,0.55)",
        }}
      >
        <span
          style={{
            background: `linear-gradient(180deg, transparent 62%, rgba(255,122,26,0.9) 62%)`,
            boxDecorationBreak: "clone",
            WebkitBoxDecorationBreak: "clone",
            padding: "0 6px",
          }}
        >
          {title ? title.lines.map((line, i) => <Fragment key={i}>{i > 0 ? <br /> : null}{line}</Fragment>) : props.hook}
        </span>
      </div>
      {ad ? (
        <div style={{ position: "absolute", top: 1370, left: 70 }}>
          <AdProduct cutout={cutout} photo={photo} size={400} tilt={-6} />
        </div>
      ) : (
        <div style={{ position: "absolute", top: 1130, right: 90 }}>
          <IconBadge icon={props.scenes[0]!.icon} size={230} instant />
        </div>
      )}
      <div style={{ position: "absolute", top: ad ? 1460 : 1430, right: 70, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 12 }}>
        <span style={{ color: "#ffffff", fontSize: 38, fontWeight: 700, textShadow: "0 4px 16px rgba(0,0,0,0.6)" }}>영상 속 상품 코드</span>
        <span style={{ padding: "8px 34px", borderRadius: 24, background: "#ffffff", color: "#1a0d00", fontSize: 96, fontWeight: 900, letterSpacing: 10 }}>
          {props.code}
        </span>
      </div>
      {ad ? null : <div
        style={{
          position: "absolute",
          left: BIG.left - PRESENTER.left * BIG.scale,
          top: BIG.top - PRESENTER.top * BIG.scale,
          transform: `scale(${BIG.scale})`,
          transformOrigin: "0 0",
        }}
      >
        <PresenterSilent pose="point-up" poseFrame={30} bubble={null} speaking={false} />
      </div>}
    </AbsoluteFill>
  );
}
