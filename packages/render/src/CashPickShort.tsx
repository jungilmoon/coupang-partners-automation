// The short-form template (1080×1920, 30fps) with graphics and motion (2026-12-18 operator
// requests): a graphic per scene (lucide icons picked from the scene's words, no product photos),
// a presenter character that talks, points and reacts, arrows that grow toward what is being
// explained, highlighter/circle/checklist emphasis, rotating scene entrances, letter-by-letter
// names, karaoke subtitles, a progress bar, a moving background and a pulsing end card.
// Layout keeps text out of the platform button zones.
// The disclosure is the DISCLOSURE_TEXT constant, on top from the first frame for at least
// DISCLOSURE_MIN_MS: it is not taken from the script, so no edit can remove or reword it.
import { COVER_MS, DISCLOSURE_TEXT, type RenderProps, type SceneIcon } from "@repo/content/browser";
import { loadFont } from "@remotion/google-fonts/NotoSansKR";
import {
  ArrowRight,
  Boxes,
  Coffee,
  CookingPot,
  Droplets,
  Gauge,
  Hand,
  Heart,
  House,
  Layers,
  ListChecks,
  Package,
  Palette,
  Ruler,
  Search,
  ShoppingBag,
  Sparkles,
  Truck,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import { AbsoluteFill, Audio, Easing, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { AdFiles } from "./ad-files";
import { AD_FEATURE_FADE, AdFeature, AdLabel, AdOthers, AdReveal, AdShot, AdStandIn, AdText, adView, stillView } from "./AdScenes";
import { revealLead } from "./ad-text";
import { Backdrop, CameraMove, FilmGrain, LightLeak, Vignette } from "./Cinematic";
import { ShortCover } from "./Cover";
import { Arrow, Checklist, DrawCircle, Highlight } from "./Emphasis";
import { HAND, PresenterSilent, PresenterWithAudio, type Pose } from "./Presenter";
import {
  COLORS,
  SAFE_AREA,
  SCENE_LABELS,
  activeWordIndex,
  arrowFor,
  bubbleFor,
  enterStyleFor,
  msToFrames,
  sceneWindows,
  summaryPoints,
  type EnterStyle,
} from "./timing";

export const { fontFamily } = loadFont("normal", { weights: ["700", "900"], subsets: ["korean", "latin"], ignoreTooManyRequestsWarning: true });

/**
 * audioSrc is a file name in the bundle's public dir (empty = silent preview); sfx turns on the
 * synthesized effects (whoosh.wav, pop.wav, ding.wav written next to it by render.ts); backdrops
 * are AI mood images per scene in the same dir (optional); productImages are the Coupang API
 * product images per scene (step 11-3d, optional; the icon is used when missing); adFiles are the
 * prepared pictures of an ad-style video (undefined = the classic look).
 */
export type ShortProps = RenderProps & { audioSrc: string; sfx?: boolean; backdrops?: string[]; productImages?: string[]; adFiles?: AdFiles };

const ICONS: Record<SceneIcon, LucideIcon> = {
  search: Search,
  "list-checks": ListChecks,
  "shopping-bag": ShoppingBag,
  hand: Hand,
  droplets: Droplets,
  palette: Palette,
  "cooking-pot": CookingPot,
  coffee: Coffee,
  layers: Layers,
  package: Package,
  truck: Truck,
  boxes: Boxes,
  gauge: Gauge,
  sparkles: Sparkles,
  volume: Volume2,
  home: House,
  ruler: Ruler,
  heart: Heart,
};

const box = { left: SAFE_AREA.left, right: SAFE_AREA.right } as const;

// --- Background: slowly moving light blobs and rising particles ---

function Background() {
  const frame = useCurrentFrame();
  const blobs = [
    { x: 160, y: 520, r: 460, c: "rgba(255,122,26,0.28)", sp: 70 },
    { x: 820, y: 1180, r: 520, c: "rgba(64,140,255,0.22)", sp: 95 },
    { x: 420, y: 1600, r: 380, c: "rgba(255,200,80,0.16)", sp: 120 },
  ];
  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(${160 + Math.sin(frame / 150) * 12}deg, ${COLORS.bgTop} 0%, ${COLORS.bgBottom} 100%)`,
        // Parallax: the far layer moves slower than the cards, and is slightly out of focus.
        transform: `scale(${1.05 + Math.sin(frame / 200) * 0.02})`,
        filter: "blur(2px)",
      }}
    >
      {blobs.map((b, i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            width: b.r * 2,
            height: b.r * 2,
            borderRadius: b.r,
            left: b.x - b.r + Math.sin(frame / b.sp + i) * 70,
            top: b.y - b.r + Math.cos(frame / b.sp + i * 2) * 60,
            background: `radial-gradient(circle, ${b.c} 0%, rgba(0,0,0,0) 70%)`,
          }}
        />
      ))}
      {Array.from({ length: 18 }, (_, i) => {
        const speed = 0.6 + (i % 5) * 0.25;
        const y = 1920 - ((frame * speed * 3 + i * 137) % 2100);
        return (
          <div
            key={`p${i}`}
            style={{
              position: "absolute",
              left: (i * 211) % 1000 + 40,
              top: y,
              width: 6 + (i % 3) * 4,
              height: 6 + (i % 3) * 4,
              borderRadius: 999,
              background: "rgba(255,255,255,0.12)",
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
}

function ProgressBar({ total }: { total: number }) {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: "absolute", top: 56, left: SAFE_AREA.left, right: SAFE_AREA.left, height: 10, borderRadius: 5, background: "rgba(255,255,255,0.16)" }}>
      <div style={{ width: `${Math.min(100, (frame / total) * 100)}%`, height: "100%", borderRadius: 5, background: COLORS.accent }} />
    </div>
  );
}

function Disclosure() {
  return (
    <div
      style={{
        position: "absolute",
        top: SAFE_AREA.top,
        ...box,
        padding: "22px 28px",
        borderRadius: 18,
        background: COLORS.band,
        color: COLORS.text,
        fontSize: 34,
        lineHeight: 1.45,
        fontWeight: 700,
      }}
    >
      <span style={{ color: COLORS.accent, marginRight: 12 }}>광고</span>
      {DISCLOSURE_TEXT}
    </div>
  );
}

// --- Graphic: icon in a glowing circle that pops in, bobs and pulses ---

export function IconBadge({ icon, size = 300, instant = false }: { icon: SceneIcon; size?: number; instant?: boolean }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = instant ? 1 : spring({ frame, fps, config: { damping: 9, stiffness: 120 } });
  const bob = Math.sin(frame / 12) * 10;
  const ring = (frame % 45) / 45;
  const Icon = ICONS[icon];
  return (
    <div style={{ position: "relative", width: size, height: size, transform: `translateY(${bob}px) scale(${pop})` }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: size,
          border: `6px solid ${COLORS.accent}`,
          opacity: 1 - ring,
          transform: `scale(${1 + ring * 0.35})`,
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: size,
          background: "linear-gradient(145deg, rgba(255,122,26,0.95), rgba(255,170,60,0.9))",
          boxShadow: "0 30px 80px rgba(255,122,26,0.35)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon size={size * 0.5} color="#1a0d00" strokeWidth={2.2} style={{ transform: `rotate(${Math.sin(frame / 18) * 6}deg)` }} />
      </div>
    </div>
  );
}

// --- Text motion ---

/**
 * Each character jumps up into place, one after another. Characters are grouped per word so a
 * line only breaks between words (Korean words must not split).
 */
function PopText({ text, fontSize, delay = 0, instant = false }: { text: string; fontSize: number; delay?: number; instant?: boolean }) {
  const frame = useCurrentFrame() + (instant ? 1000 : 0);
  const { fps } = useVideoConfig();
  let n = 0;
  return (
    <div style={{ color: COLORS.text, fontSize, fontWeight: 900, lineHeight: 1.2 }}>
      {text.split(/\s+/).map((word, w) => (
        <span key={w} style={{ display: "inline-block", whiteSpace: "nowrap", marginRight: "0.28em" }}>
          {[...word].map((ch, i) => {
            const s = spring({ frame: frame - delay - n++ * 1.5, fps, config: { damping: 12, stiffness: 160 } });
            return (
              <span key={i} style={{ display: "inline-block", opacity: s, transform: `translateY(${(1 - s) * 50}px) scale(${0.7 + 0.3 * s})` }}>
                {ch}
              </span>
            );
          })}
        </span>
      ))}
    </div>
  );
}

function Underline({ delay, instant = false }: { delay: number; instant?: boolean }) {
  const frame = useCurrentFrame() + (instant ? 1000 : 0);
  const w = interpolate(frame - delay, [0, 14], [0, 100], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  return <div style={{ marginTop: 18, height: 12, width: `${w * 0.6}%`, borderRadius: 6, background: COLORS.accent }} />;
}

function enterTransform(style: EnterStyle, s: number) {
  switch (style) {
    case "slide-left":
      return { transform: `translateX(${(1 - s) * 700}px)` };
    case "zoom":
      return { transform: `scale(${0.55 + 0.45 * s})`, opacity: s };
    case "wipe":
      return { clipPath: `inset(0 ${(1 - s) * 100}% 0 0)` };
    case "slide-up":
      return { transform: `translateY(${(1 - s) * 420}px)`, opacity: s };
  }
}

// --- Scenes ---

/**
 * The first scene is also the cover: hook, icon and background are complete from frame 0 (players
 * show frame 0 before and after playback, platforms may use it as the thumbnail, and a Shorts hook
 * must be readable in the first second). It breathes instead of popping in.
 */
function IntroScene({ hook, icon }: { hook: string; icon: SceneIcon }) {
  const frame = useCurrentFrame();
  const breathe = 1 + Math.sin(frame / 18) * 0.012;
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", top: 380, ...box, transform: `scale(${breathe})`, transformOrigin: "left center" }}>
        <PopText text={hook} fontSize={80} instant />
        <Underline delay={0} instant />
      </div>
      <div style={{ position: "absolute", top: 700, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
        <IconBadge icon={icon} size={250} instant />
      </div>
    </AbsoluteFill>
  );
}

/** Ad scenes: the big text sits under the face, above the platform buttons. */
const AD_TEXT_TOP = 1240;

/** Card position; the presenter's arrow points at its lower edge. */
const CARD = { top: 520, arrowX: 700, arrowY: 900 } as const;
/** Product scenes with a photo: a bigger photo on top, the name card lower and tighter. */
const PHOTO = { top: 84, size: 520, cardTop: 622, arrowY: 860 } as const;

/**
 * Step 11-3d: the product's own Coupang image in a white frame (products usually sit on white),
 * popping in and bobbing like the icon did; the scene icon stays as a small corner badge. Nothing
 * is drawn over the photo (no price, review or rating).
 */
function ProductPhoto({ src, icon }: { src: string; icon: SceneIcon }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 11, stiffness: 120 } });
  const bob = Math.sin(frame / 14) * 6;
  const tilt = (1 - pop) * -8 + Math.sin(frame / 30) * 1.2;
  const SIZE = PHOTO.size;
  return (
    <div style={{ position: "relative", width: SIZE, height: SIZE, transform: `translateY(${bob}px) scale(${pop}) rotate(${tilt}deg)` }}>
      <div
        style={{
          width: SIZE,
          height: SIZE,
          borderRadius: 40,
          background: "#ffffff",
          boxShadow: "0 30px 80px rgba(0,0,0,0.45), 0 0 0 6px rgba(255,122,26,0.9)",
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Img src={staticFile(src)} style={{ width: "88%", height: "88%", objectFit: "contain" }} />
      </div>
      <div style={{ position: "absolute", right: -36, top: -6 }}>
        <IconBadge icon={icon} size={130} instant />
      </div>
    </div>
  );
}

function SceneCard({
  index,
  kind,
  label,
  caption,
  icon,
  durationInFrames,
  dots,
  photo,
}: {
  index: number;
  kind: "product" | "compare" | "summary";
  label: string;
  caption: string;
  icon: SceneIcon;
  durationInFrames: number;
  dots: { count: number; active: number } | null;
  photo?: string;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame, fps, config: { damping: 16, stiffness: 110 } });
  const out = interpolate(frame, [durationInFrames - 8, durationInFrames], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const chip = spring({ frame: frame - 6, fps, config: { damping: 7, stiffness: 180 } });
  const iconSize = kind === "summary" ? 190 : 220;
  return (
    <AbsoluteFill style={{ opacity: out }}>
      <AbsoluteFill style={enterTransform(enterStyleFor(index), s)}>
        {photo ? (
          <div style={{ position: "absolute", top: PHOTO.top, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
            <ProductPhoto src={photo} icon={icon} />
          </div>
        ) : (
          <div style={{ position: "absolute", top: 270, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
            <div style={{ position: "relative", width: iconSize, height: iconSize }}>
              <IconBadge icon={icon} size={iconSize} />
              {kind === "compare" ? <DrawCircle size={iconSize} delay={12} /> : null}
            </div>
          </div>
        )}
        <div
          style={{
            position: "absolute",
            top: photo ? PHOTO.cardTop : CARD.top - (kind === "summary" ? 30 : 0),
            ...box,
            padding: photo ? "24px 44px 22px" : "40px 44px",
            borderRadius: 36,
            background: "rgba(255,255,255,0.07)",
            border: "2px solid rgba(255,255,255,0.12)",
          }}
        >
          <div
            style={{
              display: "inline-block",
              padding: "10px 26px",
              borderRadius: 999,
              background: COLORS.accent,
              color: "#1a0d00",
              fontSize: 36,
              fontWeight: 900,
              marginBottom: photo ? 16 : 24,
              transform: `scale(${chip})`,
              transformOrigin: "left center",
            }}
          >
            {label}
          </div>
          {kind === "summary" ? (
            <Checklist items={summaryPoints(caption)} delay={10} />
          ) : kind === "product" ? (
            <div>
              <Highlight delay={18}>
                <PopText text={caption} fontSize={84} delay={8} />
              </Highlight>
            </div>
          ) : (
            <>
              <PopText text={caption} fontSize={84} delay={8} />
              <Underline delay={22} />
            </>
          )}
          {dots && (
            <div style={{ display: "flex", gap: 14, marginTop: photo ? 18 : 30 }}>
              {Array.from({ length: dots.count }, (_, i) => (
                <div
                  key={i}
                  style={{
                    width: i === dots.active ? 46 : 16,
                    height: 16,
                    borderRadius: 8,
                    background: i <= dots.active ? COLORS.accent : "rgba(255,255,255,0.25)",
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </AbsoluteFill>
      {kind !== "summary" ? <Arrow x1={HAND.x} y1={HAND.y} x2={CARD.arrowX} y2={photo ? PHOTO.arrowY : CARD.arrowY} delay={10} {...arrowFor(index)} /> : null}
    </AbsoluteFill>
  );
}

/** Subtitle box; the word being read turns orange and grows a little. */
function Subtitle({ text, durationInFrames }: { text: string; durationInFrames: number }) {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 4], [0, 1], { extrapolateRight: "clamp" });
  const active = activeWordIndex(text, frame, durationInFrames);
  return (
    <div style={{ position: "absolute", bottom: SAFE_AREA.bottom, ...box, display: "flex", justifyContent: "center", opacity }}>
      <div
        style={{
          padding: "16px 28px",
          borderRadius: 16,
          background: COLORS.band,
          fontSize: 56,
          fontWeight: 700,
          lineHeight: 1.3,
          textAlign: "center",
          wordBreak: "keep-all",
        }}
      >
        {text.split(/\s+/).map((w, i) => (
          <span
            key={i}
            style={{
              display: "inline-block",
              margin: "0 0.16em",
              color: i === active ? COLORS.accent : i < active ? COLORS.text : "rgba(255,255,255,0.7)",
              transform: i === active ? "scale(1.08)" : undefined,
            }}
          >
            {w}
          </span>
        ))}
      </div>
    </div>
  );
}

function EndCard({ code, siteHost, note, presenter = true }: { code: string; siteHost: string; note?: string; presenter?: boolean }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame, fps, config: { damping: 10, stiffness: 120 } });
  const step2 = spring({ frame: frame - 8, fps, config: { damping: 12, stiffness: 140 } });
  const pulse = 1 + Math.sin(frame / 5) * 0.04;
  const nudge = Math.sin(frame / 4) * 10;
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", paddingBottom: note ? 880 : 760 }}>
      {note ? (
        <div style={{ color: COLORS.text, fontSize: 62, fontWeight: 900, lineHeight: 1.3, textAlign: "center", opacity: s }}>
          {note.replace(" 프로필", "\n프로필").split("\n").map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      ) : (
        <div style={{ color: COLORS.muted, fontSize: 50, fontWeight: 700, opacity: s }}>영상 속 상품 보러 가기</div>
      )}
      {/* How to use the code: tap the profile link, then type it in. */}
      <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 22, opacity: step2, transform: `translateY(${(1 - step2) * 30}px)` }}>
        <span style={{ color: COLORS.text, fontSize: 66, fontWeight: 900 }}>프로필 링크</span>
        <span style={{ color: COLORS.muted, fontSize: 50, fontWeight: 700 }}>누르고</span>
        <ArrowRight size={64} color={COLORS.accent} strokeWidth={3} style={{ transform: `translateX(${nudge}px)` }} />
        <span style={{ color: COLORS.text, fontSize: 66, fontWeight: 900 }}>코드 입력</span>
      </div>
      <div
        style={{
          marginTop: 30,
          padding: "16px 56px",
          borderRadius: 28,
          background: COLORS.accent,
          color: "#1a0d00",
          fontSize: 150,
          fontWeight: 900,
          letterSpacing: 12,
          boxShadow: `0 0 ${40 + Math.sin(frame / 5) * 20}px rgba(255,122,26,0.6)`,
          transform: `scale(${(0.85 + 0.15 * s) * pulse})`,
        }}
      >
        {code}
      </div>
      {/* Direct address for viewers who type it in. */}
      <div style={{ color: COLORS.muted, fontSize: 44, fontWeight: 700, marginTop: 30, letterSpacing: 1 }}>
        {siteHost}/v/{code}
      </div>
      {presenter ? <Arrow x1={HAND.x} y1={HAND.y} x2={420} y2={900} delay={8} motion="shoot" head="double" /> : null}
    </AbsoluteFill>
  );
}

const Still = ({ children }: { index: number; durationInFrames: number; children: React.ReactNode }) => <>{children}</>;

/** Which way the presenter moves for each scene kind. */
const POSES: Record<"intro" | "product" | "compare" | "summary", Pose> = { intro: "wave", product: "point", compare: "point", summary: "nod" };

export function CashPickShort(props: ShortProps) {
  const { fps } = props;
  const frame = useCurrentFrame();
  const windows = sceneWindows(props.scenes, props.voiceMs, fps);
  const voiceFrames = msToFrames(props.voiceMs, fps);
  const ad = props.ad ? props.adFiles : undefined;
  const endBackdrop = props.backdrops?.at(-1);
  /** The scenes played over footage (or the product, where none was found). */
  const staged = props.ad?.staged ?? 0;
  const stagedFrames = staged ? windows[staged]?.from ?? voiceFrames : 0;
  /** What is behind everything at this frame: the label says what kind of picture it is. */
  const viewOf = (i: number) => (ad ? adView(ad, i, props.ad!.clipScene) : ("product" as const));
  /** What is behind everything at this frame: the label says what kind of picture it is. */
  const labelView = () => {
    if (!ad) return "product" as const;
    if (frame < msToFrames(COVER_MS, fps) && ad.cover) return stillView(ad.cover);
    if (frame < stagedFrames) return viewOf(Math.max(0, windows.findIndex((w) => frame >= w.from && frame < w.from + w.durationInFrames)));
    return ad.last && (frame >= voiceFrames || frame < stagedFrames + AD_FEATURE_FADE) ? stillView(ad.last) : ("product" as const);
  };
  // An ad is about one product: both product scenes use its picture.
  const adCutout = ad?.cutouts.find(Boolean);
  const adPhoto = props.productImages?.find(Boolean);
  const productIdx = props.scenes.flatMap((s, i) => (s.kind === "product" ? [i] : []));

  // Presenter state at this frame: the current scene drives its pose and speech bubble.
  const current = Math.max(0, windows.findIndex((w) => frame >= w.from && frame < w.from + w.durationInFrames));
  const onEndCard = frame >= voiceFrames;
  const scene = props.scenes[current]!;
  const kindIndex = props.scenes.slice(0, current).filter((s) => s.kind === scene.kind).length;
  const presenter = {
    pose: onEndCard ? ("point-up" as const) : POSES[scene.kind],
    poseFrame: onEndCard ? frame - voiceFrames : frame - windows[current]!.from,
    bubble: onEndCard ? "프로필에서 만나요!" : bubbleFor(scene.kind, kindIndex),
    speaking: (onEndCard && !!props.outro && frame >= msToFrames(props.outro.startMs, fps) && frame < msToFrames(props.outro.startMs + props.outro.durationMs, fps)) || props.scenes.some((s) => s.subtitles.some((x) => frame >= msToFrames(x.startMs, fps) && frame < msToFrames(x.startMs + x.durationMs, fps))),
  };

  // The ad's own text and product keep still; only its pictures move.
  const Moving = ad ? Still : CameraMove;

  return (
    <AbsoluteFill style={{ fontFamily, filter: "contrast(1.06) saturate(1.12)" }}>
      <Background />
      {props.audioSrc ? <Audio src={staticFile(props.audioSrc)} /> : null}
      {props.scenes.map((s, i) => (
        <Sequence key={i} from={windows[i]!.from} durationInFrames={windows[i]!.durationInFrames} name={`Scene ${i + 1}`}>
          {props.backdrops?.[i] ? <Backdrop src={props.backdrops[i]!} index={i} durationInFrames={windows[i]!.durationInFrames} /> : null}
          {ad ? (
            // The feature scene fades in over the reveal's picture.
            i < staged ? (
              <AdShot files={ad} index={i} durationInFrames={windows[i]!.durationInFrames} view={viewOf(i)} />
            ) : ad.last ? (
              <Img src={staticFile(ad.last.src)} style={{ position: "absolute", width: "100%", height: "100%", objectFit: "cover" }} />
            ) : null
          ) : null}
          <Moving index={i} durationInFrames={windows[i]!.durationInFrames}>
            {ad ? (
              s.kind === "product" ? (
                <AdReveal lead={revealLead(s.narration, s.caption)} name={s.caption} cutout={adCutout} photo={adPhoto} stock={viewOf(i) === "footage" || viewOf(i) === "drawn"} />
              ) : s.kind === "summary" ? (
                <AdFeature text={s.caption} name={props.scenes.find((x) => x.kind === "product")?.caption ?? "?"} cutout={adCutout} photo={adPhoto} durationInFrames={windows[i]!.durationInFrames} />
              ) : (
                <>
                  {viewOf(i) === "product" ? <AdStandIn cutout={adCutout} photo={adPhoto} durationInFrames={windows[i]!.durationInFrames} /> : null}
                  <AdText text={s.caption} top={AD_TEXT_TOP} />
                </>
              )
            ) : i === 0 || s.kind === "intro" ? (
              <IntroScene hook={props.hook} icon={s.icon} />
            ) : (
              <SceneCard
                index={i}
                kind={s.kind}
                label={SCENE_LABELS[s.kind]}
                caption={s.caption}
                icon={s.icon}
                durationInFrames={windows[i]!.durationInFrames}
                dots={s.kind === "product" && productIdx.length > 1 ? { count: productIdx.length, active: productIdx.indexOf(i) } : null}
                photo={s.kind === "product" ? props.productImages?.[i] : undefined}
              />
            )}
          </Moving>
          {/* An ad runs through: no flash between its scenes, and a whoosh only when the product comes. */}
          {i > 0 && !ad ? <LightLeak /> : null}
          {props.sfx && (ad ? s.kind === "product" || s.kind === "summary" : i > 0) ? <Audio src={staticFile("whoosh.wav")} volume={0.35} /> : null}
          {props.sfx && (ad ? i > 0 : s.kind === "product" || s.kind === "compare") ? (
            <Sequence from={ad ? 6 : 24} durationInFrames={10}>
              <Audio src={staticFile("pop.wav")} volume={0.5} />
            </Sequence>
          ) : null}
          {props.sfx && s.kind === "summary"
            ? (ad ? [] : summaryPoints(s.caption)).map((_, k) => (
                <Sequence key={k} from={16 + k * 10} durationInFrames={10}>
                  <Audio src={staticFile("pop.wav")} volume={0.45} />
                </Sequence>
              ))
            : null}
        </Sequence>
      ))}
      <Sequence from={voiceFrames} durationInFrames={msToFrames(props.endCardMs, fps)} name="End card">
        {ad ? <AdOthers files={ad} /> : endBackdrop ? <Backdrop src={endBackdrop} index={props.scenes.length} durationInFrames={msToFrames(props.endCardMs, fps)} /> : null}
        <CameraMove index={props.scenes.length} durationInFrames={msToFrames(props.endCardMs, fps)}>
          <EndCard code={props.code} siteHost={props.siteHost} note={props.outro?.text} presenter={!ad} />
        </CameraMove>
        <LightLeak />
        {props.sfx ? <Audio src={staticFile("ding.wav")} volume={0.45} /> : null}
      </Sequence>
      {/* The character belongs to the classic look only. */}
      {ad ? null : props.audioSrc ? <PresenterWithAudio audioSrc={props.audioSrc} {...presenter} /> : <PresenterSilent {...presenter} />}
      {/* The big text of an ad scene takes the place of the running subtitles. */}
      {(ad ? [] : props.scenes).flatMap((s, i) =>
        s.subtitles.map((sub, j) => {
          const d = Math.max(1, msToFrames(sub.durationMs, fps));
          return (
            <Sequence key={`${i}-${j}`} from={msToFrames(sub.startMs, fps)} durationInFrames={d} name="Subtitle">
              <Subtitle text={sub.text} durationInFrames={d} />
            </Sequence>
          );
        }),
      )}
      {/* Thumbnail-style cover over the opening (the narration already plays under it). */}
      <Sequence from={0} durationInFrames={msToFrames(COVER_MS, fps)} name="Cover">
        <ShortCover props={props} coverFrames={msToFrames(COVER_MS, fps)} />
      </Sequence>
      {props.sfx ? (
        <Sequence from={msToFrames(COVER_MS, fps) - 8} durationInFrames={20}>
          <Audio src={staticFile("whoosh.wav")} volume={0.35} />
        </Sequence>
      ) : null}
      <AbsoluteFill style={{ opacity: ad ? 0.4 : 1 }}>
        <Vignette />
      </AbsoluteFill>
      <FilmGrain />
{/* On the cover, over footage and the clip, and on the last screen when the footage is behind it. */}
      {ad ? <AdLabel view={labelView()} /> : null}
      <ProgressBar total={props.durationInFrames} />
      {/* Last, so it sits above everything else: the mandatory disclosure. */}
      <Sequence from={0} durationInFrames={msToFrames(props.disclosureMs, fps)} name="Disclosure">
        <Disclosure />
      </Sequence>
    </AbsoluteFill>
  );
}
