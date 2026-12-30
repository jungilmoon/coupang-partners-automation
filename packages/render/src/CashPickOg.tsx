// The 1200×630 share image (og:image of /v/[code], step 11-3b), rendered as a still by GitHub
// Actions next to the MP4: the hook, the code to type, the presenter and the scene-1 mood
// background. The disclosure stays on the image too (the share card is an ad for the guide).
import { DISCLOSURE_TEXT, AD_SCENE_LABEL, STOCK_SCENE_LABEL } from "@repo/content/browser";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { IconBadge, fontFamily, type ShortProps } from "./CashPickShort";
import { Backdrop, Vignette } from "./Cinematic";
import { PRESENTER, PresenterSilent } from "./Presenter";
import { COLORS } from "./timing";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

/** Presenter placed at the right edge (its own layout is in 1080×1920 coordinates). */
const PRESENTER_AT = { x: 870, y: 236 };

export function CashPickOg(props: ShortProps) {
  const first = props.scenes[0]!;
  // Without a picture of the opening the classic card is used.
  const cover = props.ad ? props.adFiles?.cover : undefined;
  return (
    <AbsoluteFill style={{ fontFamily, background: `linear-gradient(150deg, ${COLORS.bgTop} 0%, ${COLORS.bgBottom} 100%)` }}>
      {props.backdrops?.[0] ? <Backdrop src={props.backdrops[0]} index={0} durationInFrames={1} /> : null}
      <div style={{ position: "absolute", left: 64, top: 52, display: "flex", alignItems: "center", gap: 14 }}>
        <span style={{ padding: "8px 18px", borderRadius: 999, background: COLORS.accent, color: "#1a0d00", fontSize: 26, fontWeight: 900 }}>
          {props.siteName}
        </span>
        <span style={{ color: "rgba(255,255,255,0.8)", fontSize: 26, fontWeight: 700 }}>구매 가이드 숏폼</span>
      </div>
      <div
        style={{
          position: "absolute",
          left: 64,
          top: 128,
          width: 760,
          color: COLORS.text,
          fontSize: 66,
          fontWeight: 900,
          lineHeight: 1.22,
          wordBreak: "keep-all",
          textShadow: "0 6px 24px rgba(0,0,0,0.45)",
        }}
      >
        {props.hook}
      </div>
      <div style={{ position: "absolute", left: 64, top: 370, display: "flex", alignItems: "center", gap: 22 }}>
        <div style={{ padding: "10px 30px", borderRadius: 22, background: "#ffffff", color: "#1a0d00", fontSize: 72, fontWeight: 900, letterSpacing: 8 }}>
          {props.code}
        </div>
        <div style={{ color: COLORS.text, fontSize: 28, fontWeight: 700, lineHeight: 1.4 }}>
          영상 속 상품 코드
          <br />
          <span style={{ color: COLORS.accent }}>
            {props.siteHost}/v/{props.code}
          </span>
        </div>
      </div>

      {cover ? (
        <Img src={staticFile(cover.src)} style={{ position: "absolute", right: 0, top: 0, width: 324, height: 630, objectFit: "cover", objectPosition: "50% 30%" }} />
      ) : (
        <>
          <div style={{ position: "absolute", left: 930, top: 40 }}>
            <IconBadge icon={first.icon} size={150} instant />
          </div>
          <div style={{ position: "absolute", left: PRESENTER_AT.x - PRESENTER.left, top: PRESENTER_AT.y - PRESENTER.top }}>
            <PresenterSilent pose="nod" poseFrame={0} bubble={null} speaking={false} />
          </div>
        </>
      )}
      <Vignette />
      {cover ? (
        <div style={{ position: "absolute", right: 14, top: 14, padding: "3px 10px", borderRadius: 8, background: COLORS.band, color: COLORS.text, fontSize: 21, fontWeight: 700 }}>
          {cover.drawn ? AD_SCENE_LABEL : STOCK_SCENE_LABEL}
        </div>
      ) : null}
      {/* Above the vignette and on a solid band so it stays readable in a small chat preview. */}
      <div
        style={{
          position: "absolute",
          left: 48,
          top: 540,
          width: 820,
          padding: "10px 16px",
          borderRadius: 12,
          background: COLORS.band,
          color: COLORS.text,
          fontSize: 23,
          fontWeight: 700,
          lineHeight: 1.35,
          wordBreak: "keep-all",
        }}
      >
        <span style={{ color: COLORS.accent, marginRight: 8 }}>광고</span>
        {DISCLOSURE_TEXT}
      </div>
    </AbsoluteFill>
  );
}
