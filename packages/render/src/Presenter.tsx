// The CashPick presenter: a character we draw ourselves (no third-party art). It talks (mouth
// follows the narration's loudness), blinks, sways, nods, waves on the intro and points at the
// card on product/compare scenes and at the code on the end card. A speech bubble adds short
// fixed interjections (no numbers, no claims).
import { useAudioData, visualizeAudio } from "@remotion/media-utils";
import { interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, isBlinking, mouthOpen } from "./timing";

export type Pose = "wave" | "point" | "nod" | "point-up";

export const PRESENTER = { left: 40, top: 1000, width: 300, height: 380 } as const;
const POINT_ANGLE = -125;
const SHOULDER = { x: 208, y: 228 };
const ARM = 120;
/** Where the pointing hand ends up on the page (arrows start here). */
export const HAND = {
  x: Math.round(PRESENTER.left + SHOULDER.x - ARM * Math.sin((POINT_ANGLE * Math.PI) / 180)),
  y: Math.round(PRESENTER.top + SHOULDER.y + ARM * Math.cos((POINT_ANGLE * Math.PI) / 180)),
} as const;

/** Big glossy eye: white, an orange-ringed iris that follows `gaze`, two highlights; blinks. */
function BigEye({ cx, cy, gaze, blink }: { cx: number; cy: number; gaze: { x: number; y: number }; blink: number }) {
  const ix = cx + gaze.x;
  const iy = cy + gaze.y;
  return (
    <g transform={`translate(0 ${cy}) scale(1 ${blink}) translate(0 ${-cy})`}>
      <ellipse cx={cx} cy={cy} rx={36} ry={44} fill="#ffffff" stroke="#3b2516" strokeWidth={4} />
      <circle cx={ix} cy={iy + 4} r={26} fill={COLORS.accent} />
      <circle cx={ix} cy={iy + 4} r={20} fill="#3a1d0b" />
      <circle cx={ix} cy={iy + 4} r={10} fill="#0d0603" />
      <circle cx={ix + 9} cy={iy - 6} r={8} fill="#ffffff" />
      <circle cx={ix - 8} cy={iy + 13} r={4} fill="#ffffff" opacity={0.85} />
    </g>
  );
}

function Character({ mouth, pose, poseFrame }: { mouth: number; pose: Pose; poseFrame: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const bob = Math.sin(frame / 10) * 6;
  const blink = isBlinking(frame) ? 0.1 : 1;
  const nod = pose === "nod" ? Math.sin(poseFrame / 5) * 6 : Math.sin(frame / 14) * 3 + mouth * 3;
  const raise = spring({ frame: poseFrame, fps, config: { damping: 11, stiffness: 140 } });
  // Right arm (viewer's right), drawn hanging down and rotated about the shoulder:
  // rest -15° (down, a little out), points up-right at the card (-125°), up at the code (-150°),
  // waves overhead (-160° ± 20°).
  const REST = -15;
  const target = pose === "point" ? POINT_ANGLE : pose === "point-up" ? -150 : pose === "wave" ? -160 : REST;
  const wave = pose === "wave" ? Math.sin(poseFrame / 3) * 20 : pose === "point" || pose === "point-up" ? Math.sin(poseFrame / 6) * 3 : 0;
  const armAngle = REST + (target - REST) * raise + wave;
  const leftArm = 20 + Math.sin(frame / 12) * 6;
  // The eyes follow what the character is showing: the card, the code, or the viewer.
  const look = pose === "point" ? { x: 9, y: -6 } : pose === "point-up" ? { x: 5, y: -10 } : { x: Math.sin(frame / 40) * 4, y: 2 };
  const gaze = { x: look.x * raise, y: look.y * raise };
  return (
    <svg width={PRESENTER.width} height={PRESENTER.height} viewBox="0 0 300 380" style={{ overflow: "visible", transform: `translateY(${bob}px)` }}>
      {/* shadow */}
      <ellipse cx={150} cy={372} rx={95} ry={12} fill="rgba(0,0,0,0.35)" />
      {/* left arm (resting, swaying) */}
      <g transform={`rotate(${leftArm} 92 228)`}>
        <rect x={80} y={222} width={26} height={104} rx={13} fill="#ff8f3d" />
        <circle cx={93} cy={330} r={18} fill="#ffe1c7" />
      </g>
      {/* body */}
      <path d="M70 230 Q70 200 100 196 L200 196 Q230 200 230 230 L238 360 Q150 378 62 360 Z" fill={COLORS.accent} />
      <path d="M128 196 L150 232 L172 196" fill="#fff" />
      <circle cx={150} cy={262} r={7} fill="#1a0d00" opacity={0.6} />
      <circle cx={150} cy={296} r={7} fill="#1a0d00" opacity={0.6} />
      {/* right arm (pointing / waving) */}
      <g transform={`rotate(${armAngle} 208 228)`}>
        <rect x={195} y={222} width={26} height={110} rx={13} fill="#ff8f3d" />
        <circle cx={208} cy={336} r={19} fill="#ffe1c7" />
        <rect x={203} y={340} width={10} height={26} rx={5} fill="#ffe1c7" />
      </g>
      {/* head: the big eyes are the character's signature (about half the face) */}
      <g transform={`rotate(${nod} 150 190)`}>
        <circle cx={150} cy={112} r={92} fill="#ffe9d6" />
        <path d="M60 84 Q78 14 150 14 Q224 14 240 84 Q214 46 150 44 Q90 46 60 84 Z" fill="#3b2516" />
        <BigEye cx={110} cy={110} gaze={gaze} blink={blink} />
        <BigEye cx={190} cy={110} gaze={gaze} blink={blink} />
        {/* brows lift when talking */}
        <path d={`M86 ${58 - mouth * 5} Q110 ${48 - mouth * 5} 132 ${58 - mouth * 5}`} stroke="#3b2516" strokeWidth={6} fill="none" strokeLinecap="round" />
        <path d={`M168 ${58 - mouth * 5} Q190 ${48 - mouth * 5} 214 ${58 - mouth * 5}`} stroke="#3b2516" strokeWidth={6} fill="none" strokeLinecap="round" />
        {/* cheeks */}
        <ellipse cx={80} cy={160} rx={14} ry={9} fill="#ff9e9e" opacity={0.6} />
        <ellipse cx={220} cy={160} rx={14} ry={9} fill="#ff9e9e" opacity={0.6} />
        {/* mouth: a small smile when quiet, opens with the voice */}
        <path d="M136 172 Q150 184 164 172" stroke="#7a2e12" strokeWidth={5} fill="none" strokeLinecap="round" opacity={1 - mouth} />
        <ellipse cx={150} cy={178} rx={12 + mouth * 4} ry={2 + mouth * 11} fill="#7a2e12" opacity={Math.min(1, mouth * 3)} />
      </g>
    </svg>
  );
}

function Bubble({ text, poseFrame }: { text: string; poseFrame: number }) {
  const { fps } = useVideoConfig();
  const inS = spring({ frame: poseFrame - 8, fps, config: { damping: 9, stiffness: 160 } });
  const out = interpolate(poseFrame, [62, 72], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const s = inS * out;
  if (s <= 0.01) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: PRESENTER.left + 10,
        top: PRESENTER.top - 110,
        padding: "18px 30px",
        borderRadius: 30,
        background: "#ffffff",
        color: "#1a0d00",
        fontSize: 44,
        fontWeight: 900,
        whiteSpace: "nowrap",
        transform: `scale(${s}) rotate(${(1 - s) * -8}deg)`,
        transformOrigin: "30% 100%",
        boxShadow: "0 16px 40px rgba(0,0,0,0.35)",
      }}
    >
      {text}
      <div
        style={{
          position: "absolute",
          left: 70,
          bottom: -20,
          width: 0,
          height: 0,
          borderLeft: "14px solid transparent",
          borderRight: "14px solid transparent",
          borderTop: "22px solid #ffffff",
        }}
      />
    </div>
  );
}

type Props = { pose: Pose; poseFrame: number; bubble: string | null; speaking: boolean };

function Layout({ mouth, pose, poseFrame, bubble }: Omit<Props, "speaking"> & { mouth: number }) {
  return (
    <>
      <div style={{ position: "absolute", left: PRESENTER.left, top: PRESENTER.top }}>
        <Character mouth={mouth} pose={pose} poseFrame={poseFrame} />
      </div>
      {bubble ? <Bubble text={bubble} poseFrame={poseFrame} /> : null}
    </>
  );
}

/** Mouth driven by the real narration audio. */
export function PresenterWithAudio({ audioSrc, ...p }: Props & { audioSrc: string }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const audioData = useAudioData(staticFile(audioSrc));
  let amplitude = 0;
  if (audioData) {
    const bins = visualizeAudio({ fps, frame, audioData, numberOfSamples: 16 });
    amplitude = bins.reduce((a, b) => a + b, 0) / bins.length;
  }
  return <Layout {...p} mouth={mouthOpen(amplitude * 2)} />;
}

/** Studio preview without audio: the mouth flaps while a subtitle is on screen. */
export function PresenterSilent(p: Props) {
  const frame = useCurrentFrame();
  const mouth = p.speaking ? 0.35 + 0.35 * Math.sin(frame / 2.2) : 0;
  return <Layout {...p} mouth={Math.max(0, mouth)} />;
}
