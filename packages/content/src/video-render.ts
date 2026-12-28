// Step 11-3: the input of the Remotion template (@repo/render), built from the script and the
// measured voice timing. Pure: no network, no React. The disclosure is the fixed DISCLOSURE_TEXT
// (the schema accepts nothing else), and there is no price or product id in the render input.
import { z } from "zod";
import { hasMoney } from "./checks";
import { isCoupangImageUrl } from "./coupang-image";
import { DISCLOSURE_TEXT } from "./disclosure";
import { backdropPrompt, isKnownBackdrop } from "./video-backdrops";
import { SCENE_ICONS, pickSceneIcon } from "./video-icons";
import { AD_FRAMES, AD_SCENES } from "./video-ad";
import { AD_OUTRO_TEXT, isAdStyle, type VideoStyle } from "./video-style";
import { VIDEO_SCENE_KINDS, VideoStateError, type VideoScript, type VideoVoice } from "./videos";

import {
  DISCLOSURE_MIN_MS,
  END_CARD_MS,
  RENDER_FPS,
  RENDER_HEIGHT,
  RENDER_MAX_MS,
  RENDER_WIDTH,
  SUBTITLE_MAX_CHARS,
} from "./render-constants";

export { isCoupangImageUrl };
export { DISCLOSURE_MIN_MS, END_CARD_MS, RENDER_FPS, RENDER_HEIGHT, RENDER_MAX_MS, RENDER_WIDTH, SUBTITLE_MAX_CHARS };

/** The last screen stays this long after the closing line. */
const OUTRO_TAIL_MS = 700;

const SubtitleSchema = z.strictObject({ text: z.string().min(1), startMs: z.number().int().min(0), durationMs: z.number().int().positive() });

export const RenderPropsSchema = z.strictObject({
  code: z.string().min(1),
  siteName: z.string().min(1),
  /** Bare host shown on the end card ("cashpick.kr/v/코드"): no scheme or path. */
  siteHost: z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/),
  hook: z.string().min(1),
  disclosure: z.literal(DISCLOSURE_TEXT),
  disclosureMs: z.number().int().min(DISCLOSURE_MIN_MS),
  fps: z.literal(RENDER_FPS),
  width: z.literal(RENDER_WIDTH),
  height: z.literal(RENDER_HEIGHT),
  voiceMs: z.number().int().positive(),
  endCardMs: z.number().int().positive(),
  durationInFrames: z.number().int().positive(),
  scenes: z
    .array(
      z.strictObject({
        kind: z.enum(VIDEO_SCENE_KINDS),
        icon: z.enum(SCENE_ICONS),
        /** Prompt for the AI mood background (fixed English text, a space, never the product). */
        backdrop: z.string().refine(isKnownBackdrop, { message: "backdrop must be one of the fixed prompts (no product names or brands)" }),
        caption: z.string().min(1),
        narration: z.string().min(1),
        /** Product scenes only: the Coupang API image of that product (never stored by us). */
        productImage: z.string().refine(isCoupangImageUrl, { message: "product images must be Coupang API image URLs" }).optional(),
        startMs: z.number().int().min(0),
        durationMs: z.number().int().positive(),
        subtitles: z.array(SubtitleSchema).min(1),
      }),
    )
    .min(1),
  /** The closing line over the last screen (one-product scripts); no other text is accepted. */
  outro: z.strictObject({ text: z.literal(AD_OUTRO_TEXT), startMs: z.number().int().positive(), durationMs: z.number().int().positive() }).optional(),
  /** Ad-style videos: the pictures each scene moves through and which scene is a video clip (plan B). */
  ad: z
    .strictObject({
      moves: z.array(z.strictObject({ frames: z.array(z.enum([...AD_FRAMES, "cover"])), loop: z.boolean() })).min(1),
      clipScene: z.number().int().min(0).nullable(),
    })
    .optional(),
})
  // Second net behind validateVideoScript: a hand-made render file must not put a price on screen.
  .superRefine((p, ctx) => {
    if (p.ad && !p.outro) ctx.addIssue({ code: "custom", message: "광고형 영상에는 비교 안내 음성이 필요합니다. 음성을 다시 만드세요." });
    const texts = [p.hook, ...p.scenes.flatMap((s) => [s.caption, s.narration, ...s.subtitles.map((x) => x.text)])];
    if (texts.some(hasMoney)) {
      ctx.addIssue({ code: "custom", message: "영상에는 가격을 넣지 않습니다(가격은 바뀌지만 영상은 남습니다)." });
    }
  });
export type RenderProps = z.infer<typeof RenderPropsSchema>;
export type RenderSubtitle = z.infer<typeof SubtitleSchema>;

const weight = (s: string) => Math.max(1, [...s.replace(/\s+/g, "")].length);

/** Splits narration into short lines (word boundaries, new line after a sentence end) timed by length. */
export function splitSubtitles(narration: string, startMs: number, durationMs: number, maxChars = SUBTITLE_MAX_CHARS): RenderSubtitle[] {
  const lines: string[] = [];
  let line = "";
  for (const word of narration.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ([...next].length > maxChars || /[.?!]$/.test(line))) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);

  const total = lines.reduce((n, l) => n + weight(l), 0);
  const out: RenderSubtitle[] = [];
  let acc = 0;
  let prevEnd = startMs;
  lines.forEach((text, i) => {
    acc += weight(text);
    const end = i === lines.length - 1 ? startMs + durationMs : startMs + Math.round((durationMs * acc) / total);
    out.push({ text, startMs: prevEnd, durationMs: Math.max(1, end - prevEnd) });
    prevEnd = end;
  });
  return out;
}

export function buildRenderProps({
  code,
  script,
  voice,
  siteName = "캐시픽",
  siteHost = "cashpick.kr",
  topic = script.hook,
  productImages = {},
  style = "classic",
  clipScene = null,
}: {
  code: string;
  script: VideoScript;
  voice: VideoVoice;
  siteName?: string;
  siteHost?: string;
  /** What the post is about (its title); picks product icons when a name says nothing. */
  topic?: string;
  /** productId → Coupang image URL, already filtered (opted-out products are left out). */
  productImages?: Record<number, string>;
  /** An ad style needs a script with a shot list; otherwise the classic look is used. */
  style?: VideoStyle;
  clipScene?: number | null;
}): RenderProps {
  if (voice.scenes.length !== script.scenes.length) {
    throw new VideoStateError("음성 장면 수가 대본과 맞지 않습니다. 음성을 다시 만드세요.");
  }
  const outro = script.ad ? voice.outro : undefined;
  if (script.ad && !outro) throw new VideoStateError("마지막 비교 안내 음성이 없습니다. 음성을 다시 만드세요.");
  const endCardMs = Math.max(END_CARD_MS, outro ? outro.startMs + outro.durationMs + OUTRO_TAIL_MS - voice.totalMs : 0);
  const totalMs = voice.totalMs + endCardMs;
  if (totalMs > RENDER_MAX_MS) {
    throw new VideoStateError(`영상이 ${(totalMs / 1000).toFixed(1)}초로 60초를 넘습니다. 대본을 줄이세요.`);
  }
  const icons = script.scenes.map((s) => pickSceneIcon(s.kind, s.caption, topic, s.narration));
  const scenes = script.scenes.map((s, i) => {
    const t = voice.scenes[i]!;
    // Same icon twice in a row gets the next shot, so neighbouring backgrounds differ.
    const shot = icons.slice(0, i + 1).filter((x) => x === icons[i]).length - 1;
    const image = s.kind === "product" && s.productId !== undefined ? productImages[s.productId] : undefined;
    return {
      kind: s.kind,
      icon: icons[i]!,
      backdrop: backdropPrompt(icons[i]!, shot),
      caption: s.caption,
      narration: s.narration,
      startMs: t.startMs,
      durationMs: t.durationMs,
      subtitles: splitSubtitles(s.narration, t.startMs, t.durationMs),
      ...(image && isCoupangImageUrl(image) ? { productImage: image } : {}),
    };
  });
  return RenderPropsSchema.parse({
    code,
    siteName,
    siteHost,
    hook: script.hook,
    disclosure: DISCLOSURE_TEXT,
    disclosureMs: DISCLOSURE_MIN_MS,
    fps: RENDER_FPS,
    width: RENDER_WIDTH,
    height: RENDER_HEIGHT,
    voiceMs: voice.totalMs,
    endCardMs,
    ...(outro ? { outro: { text: AD_OUTRO_TEXT, ...outro } } : {}),
    durationInFrames: Math.ceil((totalMs / 1000) * RENDER_FPS),
    scenes,
    ...(isAdStyle(style) && script.ad ? { ad: { moves: AD_SCENES.map((s) => ({ frames: [...s.frames], loop: s.step === "use" && script.ad!.useLoop })), clipScene } } : {}),
  });
}
