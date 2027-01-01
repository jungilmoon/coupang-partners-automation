// Step 12: QA for rendered videos (free: measurements on GitHub Actions, Whisper and a vision model
// on Workers AI free tier, the rest computed). The video is built from the script, the DB and the
// template, so most checks compare the result with what we asked for. Pure: no network, no DB.
import { z } from "zod";
import { checkForbiddenWords, extractMoney, extractNumbers } from "./checks";
import { DISCLOSURE_TEXT } from "./disclosure";
import { RENDER_FPS, RENDER_HEIGHT, RENDER_MAX_MS, RENDER_WIDTH, SUBTITLE_MAX_CHARS } from "./render-constants";
import { nameVariants } from "./spoken-name";
import { similarity } from "./text";
import type { RenderProps } from "./video-render";
import type { VideoScript } from "./videos";

// --- Measurements (taken on GitHub Actions right after the render) ---

const Range = z.strictObject({ startMs: z.number().int().min(0), endMs: z.number().int().min(0) });

export const QaMeasurementsSchema = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive(),
  durationSec: z.number().positive(),
  hasAudio: z.boolean(),
  /** Mean loudness of the non-silent audio, dBFS. */
  meanDb: z.number(),
  silences: z.array(Range).max(20),
  blackRanges: z.array(Range).max(20),
  frozenRanges: z.array(Range).max(20),
});
export type QaMeasurements = z.infer<typeof QaMeasurementsSchema>;
type MsRange = z.infer<typeof Range>;

export const QA_SILENCE_DB = -40;
export const QA_SILENCE_MIN_MS = 1_000;
const AUDIO_WINDOW_MS = 50;

/** 16-bit mono PCM → silences of at least QA_SILENCE_MIN_MS and the mean loudness. */
export function analyzeAudio(pcm: Int16Array, sampleRate: number): { silences: MsRange[]; meanDb: number } {
  const win = Math.max(1, Math.round((sampleRate * AUDIO_WINDOW_MS) / 1000));
  const silences: MsRange[] = [];
  let runStart = -1;
  let loudSum = 0;
  let loudCount = 0;
  const windows = Math.ceil(pcm.length / win);
  for (let w = 0; w <= windows; w++) {
    let silent = true;
    if (w < windows) {
      let sum = 0;
      const end = Math.min(pcm.length, (w + 1) * win);
      for (let i = w * win; i < end; i++) sum += pcm[i]! * pcm[i]!;
      const n = end - w * win;
      const rms = Math.sqrt(sum / Math.max(1, n));
      silent = rms === 0 || 20 * Math.log10(rms / 32768) < QA_SILENCE_DB;
      if (!silent) {
        loudSum += sum;
        loudCount += n;
      }
    }
    if (silent && w < windows && runStart < 0) runStart = w;
    if ((!silent || w === windows) && runStart >= 0) {
      const startMs = Math.round((runStart * win * 1000) / sampleRate);
      const endMs = Math.round((Math.min(pcm.length, w * win) * 1000) / sampleRate);
      if (endMs - startMs >= QA_SILENCE_MIN_MS) silences.push({ startMs, endMs });
      runStart = -1;
    }
  }
  const meanRms = Math.sqrt(loudSum / Math.max(1, loudCount));
  return { silences: silences.slice(0, 20), meanDb: meanRms > 0 ? Math.round(20 * Math.log10(meanRms / 32768) * 10) / 10 : -100 };
}

const BLACK_MEAN = 14;
const BLACK_MAX = 40;
const FROZEN_DIFF = 0.15;
export const QA_FROZEN_MIN_MS = 2_500;

/** Small grayscale frames at `fps` → black stretches and stretches with no change. */
export function analyzeFrames(frames: Uint8Array[], fps: number): { blackRanges: MsRange[]; frozenRanges: MsRange[] } {
  const ms = (i: number) => Math.round((i * 1000) / fps);
  const isBlack = frames.map((f) => {
    let sum = 0;
    let max = 0;
    for (const v of f) {
      sum += v;
      if (v > max) max = v;
    }
    return sum / Math.max(1, f.length) < BLACK_MEAN && max < BLACK_MAX;
  });
  const same = frames.map((f, i) => {
    if (i === 0) return false;
    const p = frames[i - 1]!;
    let d = 0;
    for (let k = 0; k < f.length; k++) d += Math.abs(f[k]! - p[k]!);
    return d / Math.max(1, f.length) < FROZEN_DIFF;
  });
  const blackRanges: MsRange[] = [];
  const frozenRanges: MsRange[] = [];
  for (let i = 0; i < frames.length; ) {
    if (!isBlack[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < frames.length && isBlack[j + 1]) j++;
    blackRanges.push({ startMs: ms(i), endMs: ms(j + 1) });
    i = j + 1;
  }
  for (let i = 1; i < frames.length; ) {
    if (!same[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < frames.length && same[j + 1]) j++;
    // Frames i-1..j are the same picture.
    const range = { startMs: ms(i - 1), endMs: ms(j + 1) };
    if (range.endMs - range.startMs >= QA_FROZEN_MIN_MS && !isBlack[i]) frozenRanges.push(range);
    i = j + 1;
  }
  return { blackRanges: blackRanges.slice(0, 20), frozenRanges: frozenRanges.slice(0, 20) };
}

// --- Text comparison ---

/** Letters and digits only, lower-cased: spacing and punctuation do not count. */
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function editDistance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length]!;
}

/** 1 = same letters in the same order (spaces and punctuation ignored). */
export function textMatchRatio(expected: string, heard: string): number {
  const a = plain(expected);
  const b = plain(heard);
  if (!a && !b) return 1;
  return Math.max(0, 1 - editDistance(a, b) / Math.max([...a].length, [...b].length));
}

// Hangul syllables: 0xAC00 + (initial * 21 + medial) * 28 + final.
const HANGUL_BASE = 0xac00;
const HANGUL_LAST = 0xd7a3;
const SILENT_INITIAL = 11; // ㅇ
// Final consonant index → [final left behind, initial carried over] (initial index, -1 = none).
const FINAL_SPLIT: Readonly<Record<number, readonly [number, number]>> = Object.freeze({
  1: [0, 0], 2: [0, 1], 3: [1, 9], 4: [0, 2], 5: [4, 12], 6: [0, 2], 7: [0, 3], 8: [0, 5],
  9: [8, 0], 10: [8, 6], 11: [8, 7], 12: [8, 9], 13: [8, 16], 14: [8, 17], 15: [0, 5],
  16: [0, 6], 17: [0, 7], 18: [17, 9], 19: [0, 9], 20: [0, 10], 22: [0, 12], 23: [0, 14],
  24: [0, 15], 25: [0, 16], 26: [0, 17], 27: [0, -1],
});

/**
 * Spelling → sound for linking (연음): a final consonant before a syllable that starts with the
 * silent ㅇ is read as that syllable's initial ("돌이" → "도리", "맑은" → "말근"; final ㅎ drops).
 * Whisper may write either spelling for the same sound.
 */
export function linkSounds(text: string): string {
  const chars = [...text];
  for (let i = 0; i + 1 < chars.length; i++) {
    const a = chars[i]!.codePointAt(0)!;
    const b = chars[i + 1]!.codePointAt(0)!;
    if (a < HANGUL_BASE || a > HANGUL_LAST || b < HANGUL_BASE || b > HANGUL_LAST) continue;
    const final = (a - HANGUL_BASE) % 28;
    const bInitial = Math.floor((b - HANGUL_BASE) / 588);
    if (final === 0 || final === 21 || bInitial !== SILENT_INITIAL) continue; // no final, or ㅇ (ng) stays
    const [keep, carry] = FINAL_SPLIT[final]!;
    chars[i] = String.fromCodePoint(a - final + keep);
    if (carry >= 0) chars[i + 1] = String.fromCodePoint(b + (carry - SILENT_INITIAL) * 588);
  }
  return chars.join("");
}

/** Best match of `name` anywhere in `heard` (a sliding window of the same length). */
function bestWindowMatch(name: string, heard: string): number {
  const n = [...name];
  const h = [...heard];
  if (n.length === 0) return 1;
  if (h.length < n.length) return textMatchRatio(name, heard);
  let best = 0;
  for (let i = 0; i + n.length <= h.length; i++) {
    best = Math.max(best, 1 - editDistance(name, h.slice(i, i + n.length).join("")) / n.length);
    if (best === 1) break;
  }
  return best;
}

/** How well a product name is heard: by spelling, or by sound (linking undone on both sides). */
function nameHeardRatio(caption: string, heard: string, heardLinked: string): number {
  return Math.max(
    ...nameVariants(caption).flatMap((v) => [bestWindowMatch(plain(v), heard), bestWindowMatch(linkSounds(plain(v)), heardLinked)]),
  );
}

// --- Report ---

/** Operator decision 2027-01-01 (was 0.95): Whisper mishears names and endings of a voice that reads the script as written. */
export const QA_VOICE_MATCH_MIN = 0.6;
export const QA_NAME_MATCH_MIN = 0.8;
export const QA_DUPLICATE_MAX = 0.5;
const SUBTITLE_VISIBLE_MAX = SUBTITLE_MAX_CHARS + 4;

export const QA_ITEM_KEYS = ["spec", "audio", "voice", "subtitles", "screen", "facts", "disclosure", "duplicate"] as const;
export type QaItemKey = (typeof QA_ITEM_KEYS)[number];
export const QA_ITEM_LABELS: Readonly<Record<QaItemKey, string>> = Object.freeze({
  spec: "기술 규격",
  audio: "음성 품질",
  voice: "음성 내용",
  subtitles: "자막",
  screen: "화면",
  facts: "사실(가격·금지어)",
  disclosure: "대가성 문구",
  duplicate: "중복",
});

const QaItemSchema = z.strictObject({
  key: z.enum(QA_ITEM_KEYS),
  label: z.string(),
  status: z.enum(["pass", "fail", "skip"]),
  detail: z.string(),
  /** 1-based scene numbers the problem is in. */
  scenes: z.array(z.number().int().positive()),
});
export type QaItem = z.infer<typeof QaItemSchema>;

export const QaReportSchema = z.strictObject({
  checkedAt: z.string(),
  /** fail: something failed; incomplete: nothing failed but a check could not run. */
  verdict: z.enum(["pass", "fail", "incomplete"]),
  /** A render problem (spec, silence, black/frozen frames): worth one automatic re-render. */
  technicalFailure: z.boolean(),
  items: z.array(QaItemSchema),
  transcript: z.string().max(4000).nullable(),
});
export type QaReport = z.infer<typeof QaReportSchema>;

export type ProductPhotoFinding =
  | { sceneIndex: number; price: boolean; discount: boolean; text: string }
  | { sceneIndex: number; error: string };

/**
 * Price or sale text in a product photo, judged from the text a vision model read off the photo
 * (asking the model for true/false directly was unreliable: it said "price" for plain boxes).
 * "100%" alone is not a discount; "30% 할인" or "SALE" is.
 */
export function photoFindingFromText(sceneIndex: number, text: string): ProductPhotoFinding {
  const t = /^\s*none\s*$/i.test(text) ? "" : text;
  const price = extractMoney(t).length > 0 || /[₩￦]\s*\d|\d\s*원|[만천]\s*원/.test(t);
  const discount = /할인|특가|세일|쿠폰|\bsale\b|\boff\b|\d+\s*%\s*(할인|off|세일|sale|↓)/i.test(t);
  return { sceneIndex, price, discount, text: t.replace(/\s+/g, " ").trim().slice(0, 200) };
}

export interface QaInput {
  props: RenderProps;
  script: VideoScript;
  /** Title and product names: the only places a number may come from. */
  allowedNumbersText: string;
  measurements: QaMeasurements | null;
  /** Whisper's transcript of the narration; null when it could not run. */
  transcript: string | null;
  productPhotos: ProductPhotoFinding[];
  /** Why the AI checks did not run (e.g. the free daily allocation is used up), shown in the report. */
  aiNote?: string | null;
  /** Other videos' narration from the last 30 days. */
  recentScripts: { code: string; text: string }[];
}

const sceneAt = (props: RenderProps, ms: number) => {
  const i = props.scenes.findIndex((s, k) => ms >= s.startMs && (k === props.scenes.length - 1 || ms < props.scenes[k + 1]!.startMs));
  return i < 0 ? props.scenes.length : i + 1;
};
const uniq = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);
const item = (key: QaItemKey, status: QaItem["status"], detail: string, scenes: number[] = []): QaItem => ({
  key,
  label: QA_ITEM_LABELS[key],
  status,
  detail,
  scenes: uniq(scenes),
});

/**
 * Checks that rely on Workers AI: "could not check" there does not hold back a pass (12e, operator
 * decision 2026-12-19, accepting that an unchecked product photo may go out). The screen item counts
 * only when its measurements exist, i.e. only the AI photo reading is missing.
 */
export const QA_SKIP_OK: ReadonlySet<QaItemKey> = new Set<QaItemKey>(["voice", "screen"]);

export function evaluateQa(input: QaInput, now: Date = new Date()): QaReport {
  const { props, script, measurements: m, transcript } = input;
  const totalMs = props.voiceMs + props.endCardMs;
  const items: QaItem[] = [];

  // Spec
  if (!m) items.push(item("spec", "skip", "측정값이 없습니다(렌더링 기록 없음)."));
  else {
    const issues: string[] = [];
    if (m.width !== RENDER_WIDTH || m.height !== RENDER_HEIGHT) issues.push(`크기 ${m.width}×${m.height}(기준 ${RENDER_WIDTH}×${RENDER_HEIGHT})`);
    if (Math.abs(m.fps - RENDER_FPS) > 0.01) issues.push(`${m.fps}fps(기준 ${RENDER_FPS})`);
    if (m.durationSec * 1000 > RENDER_MAX_MS) issues.push(`${m.durationSec}초(60초 초과)`);
    else if (Math.abs(m.durationSec * 1000 - totalMs) > 1500) issues.push(`${m.durationSec}초(예상 ${(totalMs / 1000).toFixed(1)}초)`);
    items.push(item("spec", issues.length ? "fail" : "pass", issues.join(", ") || `${m.width}×${m.height}, ${m.fps}fps, ${m.durationSec}초`));
  }

  // Audio quality: silences inside the narration (the end card is quiet on purpose).
  if (!m) items.push(item("audio", "skip", "측정값이 없습니다."));
  else {
    const gaps = m.silences.filter((s) => s.startMs < props.voiceMs - 100);
    const issues: string[] = [];
    if (!m.hasAudio) issues.push("소리가 없습니다");
    if (m.hasAudio && m.meanDb < -35) issues.push(`음량이 너무 작습니다(${m.meanDb}dB)`);
    for (const g of gaps) issues.push(`${(g.startMs / 1000).toFixed(1)}초부터 ${((g.endMs - g.startMs) / 1000).toFixed(1)}초 무음`);
    items.push(item("audio", issues.length ? "fail" : "pass", issues.join(", ") || `평균 ${m.meanDb}dB, 1초 넘는 무음 없음`, gaps.map((g) => sceneAt(props, g.startMs))));
  }

  // Voice content
  if (transcript === null) items.push(item("voice", "skip", `받아쓰기를 하지 못했습니다${input.aiNote ? `(${input.aiNote})` : ""}.`));
  else {
    const expected = [...script.scenes.map((s) => s.narration), ...(props.outro ? [props.outro.text] : [])].join(" ");
    const ratio = textMatchRatio(expected, transcript);
    const heard = plain(transcript);
    const heardLinked = linkSounds(heard);
    const misread = script.scenes.flatMap((s, i) =>
      s.kind === "product" && nameHeardRatio(s.caption, heard, heardLinked) < QA_NAME_MATCH_MIN ? [i + 1] : [],
    );
    // A name that was not heard is only noted: the match with the script alone decides.
    const notes = [`대본과 일치율 ${(ratio * 100).toFixed(1)}%(기준 ${QA_VOICE_MATCH_MIN * 100}%)`];
    if (misread.length) notes.push(`상품 이름이 들리지 않음(참고): 장면 ${misread.join(", ")}`);
    items.push(item("voice", ratio < QA_VOICE_MATCH_MIN ? "fail" : "pass", notes.join(", "), misread));
  }

  // Subtitles: the same words as the narration, each line short enough to stay on screen.
  {
    const bad: number[] = [];
    const notes: string[] = [];
    props.scenes.forEach((s, i) => {
      if (plain(s.subtitles.map((x) => x.text).join("")) !== plain(s.narration)) {
        bad.push(i + 1);
        notes.push(`장면 ${i + 1} 자막이 내레이션과 다름`);
      }
      const long = s.subtitles.find((x) => [...x.text].length > SUBTITLE_VISIBLE_MAX);
      if (long) {
        bad.push(i + 1);
        notes.push(`장면 ${i + 1} 자막 줄이 깁니다("${long.text}")`);
      }
    });
    items.push(item("subtitles", bad.length ? "fail" : "pass", notes.join(", ") || "내레이션과 일치, 줄 길이 안", bad));
  }

  // Screen: black/frozen frames, and what is inside the product photos.
  {
    const issues: string[] = [];
    const scenes: number[] = [];
    let noMeasurements = false;
    let noPhotos = false;
    if (!m) noMeasurements = true;
    else {
      for (const b of m.blackRanges) {
        issues.push(`${(b.startMs / 1000).toFixed(1)}초 검은 화면`);
        scenes.push(sceneAt(props, b.startMs));
      }
      for (const f of m.frozenRanges) {
        issues.push(`${(f.startMs / 1000).toFixed(1)}초부터 ${((f.endMs - f.startMs) / 1000).toFixed(1)}초 멈춘 화면`);
        scenes.push(sceneAt(props, f.startMs));
      }
    }
    const withPhoto = props.scenes.flatMap((s, i) => (s.productImage ? [i] : []));
    for (const i of withPhoto) {
      const f = input.productPhotos.find((p) => p.sceneIndex === i);
      if (!f || "error" in f) {
        noPhotos = true;
        continue;
      }
      const what = [f.price && "가격", f.discount && "할인 문구"].filter(Boolean);
      if (what.length) {
        issues.push(`장면 ${i + 1} 상품 사진에 ${what.join("·")}("${f.text.slice(0, 60)}")`);
        scenes.push(i + 1);
      }
    }
    const skipped = noMeasurements || noPhotos;
    const missing = [
      noMeasurements && "측정값이 없어 깨짐을 확인하지 못했습니다",
      noPhotos && `상품 사진을 확인하지 못했습니다${input.aiNote ? `(${input.aiNote})` : ""}`,
    ].filter(Boolean);
    const status = issues.length ? "fail" : skipped ? "skip" : "pass";
    const detail = issues.join(", ") || (skipped ? `${missing.join(", ")}.` : "깨짐 없음, 상품 사진 이상 없음");
    items.push(item("screen", status, detail, scenes));
  }

  // Facts: no money, no forbidden words, no number the inputs do not have (and nothing heard either).
  {
    const onScreen = [props.hook, ...props.scenes.flatMap((s) => [s.caption, s.narration])].join("\n");
    const issues: string[] = [];
    const hasMoney = (t: string) => extractMoney(t).length > 0 || /[만천]\s*원/.test(t);
    if (hasMoney(onScreen)) issues.push("화면이나 대본에 금액");
    if (transcript && hasMoney(transcript)) issues.push("음성에서 금액이 들림");
    const allowed = new Set(extractNumbers(input.allowedNumbersText));
    const unknown = [...new Set(extractNumbers(onScreen))].filter((n) => !allowed.has(n));
    if (unknown.length) issues.push(`입력에 없는 숫자 ${unknown.join(", ")}`);
    const forbidden = checkForbiddenWords([onScreen, transcript ?? ""].join("\n"));
    issues.push(...forbidden.issues);
    items.push(item("facts", issues.length ? "fail" : "pass", issues.join(", ") || "금액·금지어·없는 숫자 없음"));
  }

  // Disclosure: the fixed text, on screen at least 3 seconds from the first frame.
  {
    const ok = props.disclosure === DISCLOSURE_TEXT && props.disclosureMs >= 3000;
    items.push(item("disclosure", ok ? "pass" : "fail", ok ? `고정 문구 ${(props.disclosureMs / 1000).toFixed(1)}초` : "대가성 문구가 없거나 3초 미만입니다"));
  }

  // Duplicate
  {
    const mine = script.scenes.map((s) => s.narration).join(" ");
    const close = input.recentScripts
      .map((o) => ({ code: o.code, score: similarity(mine, o.text) }))
      .filter((o) => o.score >= QA_DUPLICATE_MAX)
      .sort((a, b) => b.score - a.score);
    items.push(
      item(
        "duplicate",
        close.length ? "fail" : "pass",
        close.map((o) => `영상 ${o.code}와 유사도 ${o.score.toFixed(2)}`).join(", ") || `최근 30일 영상 ${input.recentScripts.length}개와 유사도 기준 미만`,
      ),
    );
  }

  const technicalKeys: QaItemKey[] = ["spec", "audio"];
  const technicalFailure =
    items.some((i) => technicalKeys.includes(i.key) && i.status === "fail") || (m !== null && (m.blackRanges.length > 0 || m.frozenRanges.length > 0));
  // 12e (operator decision): the two AI-backed checks may be skipped (free daily allocation) and still pass.
  const verdict = items.some((i) => i.status === "fail")
    ? "fail"
    : items.some((i) => i.status === "skip" && !(QA_SKIP_OK.has(i.key) && (i.key !== "screen" || m)))
      ? "incomplete"
      : "pass";
  return QaReportSchema.parse({ checkedAt: now.toISOString(), verdict, technicalFailure, items, transcript: transcript?.slice(0, 4000) ?? null });
}

// --- State stored on the video (videos.qa_json) ---

export const QaStateSchema = z.strictObject({
  measurements: QaMeasurementsSchema.optional(),
  report: QaReportSchema.optional(),
  /** Automatic re-renders after a render problem (at most QA_MAX_AUTO_RETRIES). */
  autoRetries: z.number().int().min(0).default(0),
});
export const QA_MAX_AUTO_RETRIES = 1;
export type QaState = z.infer<typeof QaStateSchema>;
