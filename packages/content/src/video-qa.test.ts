// Step 12: QA for rendered videos. Pure parts: measuring audio/frames, comparing the transcript,
// and the verdict. The completion criterion: five faulty videos are all caught, a normal one passes.
import { describe, expect, it } from "vitest";
import { buildRenderProps } from "./video-render";
import {
  QaMeasurementsSchema,
  analyzeAudio,
  analyzeFrames,
  evaluateQa,
  linkSounds,
  photoFindingFromText,
  textMatchRatio,
  type QaInput,
  type QaMeasurements,
} from "./video-qa";
import type { VideoScript, VideoVoice } from "./videos";

const script: VideoScript = {
  hook: "손이 편한 위생장갑, 고르기 전에 이것만 보세요",
  scenes: [
    { kind: "intro", narration: "위생장갑 고를 때 뭘 봐야 할지 헷갈리시죠?", caption: "손이 편한 위생장갑" },
    { kind: "product", productId: 1, narration: "먼저 코멧 위생장갑은 착용감이 좋아요.", caption: "코멧 위생장갑" },
    { kind: "product", productId: 2, narration: "브릭글로 도톰형은 튼튼해요.", caption: "브릭글로 도톰형" },
    { kind: "compare", narration: "두께와 질감을 먼저 보세요.", caption: "두께와 질감" },
    { kind: "summary", narration: "정리하면 두께와 포장 방식부터 보시면 돼요.", caption: "두께·포장 확인" },
  ],
};
const voice: VideoVoice = {
  voice: "ko-KR-Chirp3-HD-Orus",
  sampleRate: 24000,
  totalMs: 20_000,
  scenes: [
    { index: 0, startMs: 0, durationMs: 3700 },
    { index: 1, startMs: 4000, durationMs: 3700 },
    { index: 2, startMs: 8000, durationMs: 3700 },
    { index: 3, startMs: 12000, durationMs: 3700 },
    { index: 4, startMs: 16000, durationMs: 4000 },
  ],
};
const props = buildRenderProps({ code: "9TJ", script, voice, productImages: { 1: "https://ads-partners.coupang.com/a.jpg" } });
const spoken = script.scenes.map((s) => s.narration).join(" ");

const goodMeasurements: QaMeasurements = {
  width: 1080,
  height: 1920,
  fps: 30,
  durationSec: 23,
  hasAudio: true,
  meanDb: -20,
  silences: [{ startMs: 20_200, endMs: 23_000 }],
  blackRanges: [],
  frozenRanges: [],
};

const normal = (): QaInput => ({
  props,
  script,
  allowedNumbersText: "손이 편한 위생장갑 코멧 위생장갑 브릭글로 도톰형",
  measurements: structuredClone(goodMeasurements),
  transcript: spoken,
  productPhotos: [{ sceneIndex: 1, price: false, discount: false, text: "FOOD GLOVES 500매" }],
  recentScripts: [{ code: "AB2", text: "에어프라이어 고를 때는 용량부터 보세요" }],
});

const failed = (input: QaInput) =>
  evaluateQa(input)
    .items.filter((i) => i.status === "fail")
    .map((i) => i.key);

describe("audio and frame measurements", () => {
  const rate = 16000;
  const tone = (ms: number, amp = 8000) => Array.from({ length: (rate * ms) / 1000 }, (_, i) => Math.round(amp * Math.sin(i / 3)));
  const quiet = (ms: number) => Array.from({ length: (rate * ms) / 1000 }, () => 0);

  it("finds silences longer than the minimum and the mean loudness", () => {
    const pcm = Int16Array.from([...tone(2000), ...quiet(1500), ...tone(1000), ...quiet(300), ...tone(500)]);
    const a = analyzeAudio(pcm, rate);
    expect(a.silences).toEqual([{ startMs: 2000, endMs: 3500 }]);
    expect(a.meanDb).toBeGreaterThan(-20);
    expect(a.meanDb).toBeLessThan(0);
  });

  it("finds black and frozen stretches in small grayscale frames (2 per second)", () => {
    const size = 64 * 114;
    const noisy = (seed: number) => Uint8Array.from({ length: size }, (_, i) => (i * 37 + seed * 101) % 200);
    const black = () => new Uint8Array(size);
    const still = noisy(7);
    const frames = [noisy(1), noisy(2), black(), black(), black(), noisy(3), still, still, still, still, still, still, noisy(4)];
    const f = analyzeFrames(frames, 2);
    expect(f.blackRanges).toEqual([{ startMs: 1000, endMs: 2500 }]);
    expect(f.frozenRanges).toEqual([{ startMs: 3000, endMs: 6000 }]);
  });

  it("keeps the measurement payload small and strict", () => {
    expect(QaMeasurementsSchema.parse(goodMeasurements)).toEqual(goodMeasurements);
    expect(QaMeasurementsSchema.safeParse({ ...goodMeasurements, extra: 1 }).success).toBe(false);
    const many = Array.from({ length: 50 }, (_, i) => ({ startMs: i * 10, endMs: i * 10 + 5 }));
    expect(QaMeasurementsSchema.safeParse({ ...goodMeasurements, silences: many }).success).toBe(false);
  });
});

describe("product photo text (read by the vision model, judged here)", () => {
  it("flags prices and sale text but not package text like 500매 or 100%", () => {
    // The five real 9TJ photos (2026-12-18): no price, no sale text.
    for (const text of [
      "Plus\nFOOD GLOVES\n이진의생장갑\nEZ'n",
      "POLY-GLOVE\nReady Mismo\nhttp://readyglove.co.kr\n3개",
      "BRICKGLO\n24CM X 28CM\n500매",
      "comet comfortable sanitary gloves\n500\n100%",
      "NONE",
    ]) {
      expect(photoFindingFromText(0, text), text).toMatchObject({ price: false, discount: false });
    }
    expect(photoFindingFromText(0, "특가 12,900원")).toMatchObject({ price: true, discount: true });
    expect(photoFindingFromText(0, "₩15000")).toMatchObject({ price: true });
    expect(photoFindingFromText(0, "30% OFF")).toMatchObject({ price: false, discount: true });
    expect(photoFindingFromText(0, "SALE")).toMatchObject({ discount: true });
    expect(photoFindingFromText(0, "NONE")).toMatchObject({ text: "" });
  });
});

describe("transcript comparison", () => {
  it("ignores spaces and punctuation and scores the character match", () => {
    expect(textMatchRatio("먼저 코멧 위생장갑은, 좋아요.", "먼저코멧위생장갑은 좋아요")).toBe(1);
    expect(textMatchRatio("코멧 위생장갑", "고멧 위생장갑")).toBeGreaterThan(0.8);
    expect(textMatchRatio("코멧 위생장갑", "전혀 다른 말")).toBeLessThan(0.3);
  });
});

describe("evaluateQa: five faulty videos are caught and a normal one passes (step 12 criterion)", () => {
  it("passes the normal video", () => {
    const r = evaluateQa(normal());
    expect(r.verdict).toBe("pass");
    expect(r.items.every((i) => i.status === "pass")).toBe(true);
    expect(r.technicalFailure).toBe(false);
  });

  it("1. a silence over a second inside the narration", () => {
    const input = normal();
    input.measurements!.silences.push({ startMs: 8500, endMs: 10_000 });
    expect(failed(input)).toEqual(["audio"]);
    const r = evaluateQa(input);
    expect(r.technicalFailure).toBe(true);
    expect(r.items.find((i) => i.key === "audio")!.scenes).toEqual([3]);
  });

  it("2. black frames", () => {
    const input = normal();
    input.measurements!.blackRanges.push({ startMs: 12_500, endMs: 13_500 });
    expect(failed(input)).toEqual(["screen"]);
    expect(evaluateQa(input).technicalFailure).toBe(true);
  });

  it("3. wrong size, frame rate or length", () => {
    const input = normal();
    input.measurements = { ...input.measurements!, width: 720, height: 1280 };
    expect(failed(input)).toEqual(["spec"]);
    const long = normal();
    long.measurements = { ...long.measurements!, durationSec: 61 };
    expect(failed(long)).toEqual(["spec"]);
  });

  it("4. the narration does not say what the script says: under 60% fails, 60% and over passes", () => {
    const heard = (share: number) => {
      const input = normal();
      const letters = [...spoken.replace(/[^\p{L}\p{N}]/gu, "")];
      input.transcript = letters.slice(0, Math.ceil(letters.length * share)).join("");
      return input;
    };
    expect(failed(heard(0.55))).toEqual(["voice"]);
    expect(evaluateQa(heard(0.55)).technicalFailure).toBe(false);
    expect(failed(heard(0.62))).toEqual([]);
    expect(evaluateQa(heard(0.62)).verdict).toBe("pass");
  });

  it("only notes a product name that was not heard", () => {
    const input = normal();
    input.transcript = spoken.replace("브릭글로 도톰형은", "브릭 그로 두톰 형은").replace("코멧 위생장갑은", "고맷 위생 장갑은");
    const r = evaluateQa(input);
    const item = r.items.find((i) => i.key === "voice")!;
    expect(r.verdict).toBe("pass");
    expect(item.status).toBe("pass");
    expect(item.scenes).toEqual([2, 3]);
    expect(item.detail).toContain("상품 이름이 들리지 않음(참고): 장면 2, 3");
  });

  it("5. a price drawn inside a product photo", () => {
    const input = normal();
    input.productPhotos = [photoFindingFromText(1, "EZ'n 위생장갑\n9,900원\n30% 할인")];
    const r = evaluateQa(input);
    expect(failed(input)).toEqual(["screen"]);
    expect(r.items.find((i) => i.key === "screen")!.scenes).toEqual([2]);
    expect(r.technicalFailure).toBe(false);
  });

  it("also catches money or a forbidden word heard in the narration, and near-duplicates", () => {
    const money = normal();
    money.transcript = `${spoken} 지금 9,900원이에요`;
    expect(failed(money)).toContain("facts");
    const dup = normal();
    dup.recentScripts = [{ code: "XY3", text: script.scenes.map((s) => s.narration).join(" ") }];
    expect(failed(dup)).toEqual(["duplicate"]);
  });

  it("accepts a brand heard either as said or as written (\"이지엔\" / \"EZN\")", () => {
    const input = normal();
    input.script = structuredClone(script);
    input.script.scenes[1] = { ...input.script.scenes[1]!, caption: "EZn이지엔 플러스", narration: "먼저 이지엔 플러스는 착용감이 좋아요." };
    for (const heard of ["먼저 이지엔 플러스는 착용감이 좋아요.", "먼저 EZN 플러스는 착용감이 좋아요."]) {
      input.transcript = spoken.replace("먼저 코멧 위생장갑은 착용감이 좋아요.", heard);
      expect(evaluateQa(input).items.find((i) => i.key === "voice")!.scenes).toEqual([]);
    }
  });

  it("reports a check it could not run as skipped, not passed or failed", () => {
    const input = normal();
    input.transcript = null;
    input.productPhotos = [{ sceneIndex: 1, error: "license not accepted" }];
    input.measurements = null;
    const r = evaluateQa(input);
    expect(r.items.find((i) => i.key === "voice")!.status).toBe("skip");
    expect(r.items.find((i) => i.key === "spec")!.status).toBe("skip");
    expect(r.verdict).toBe("incomplete");
    expect(r.items.some((i) => i.status === "fail")).toBe(false);
  });

  it("passes when only the AI checks (voice content, screen photos) could not run, and says why (12e)", () => {
    const input = normal();
    input.transcript = null;
    input.productPhotos = [{ sceneIndex: 1, error: "429" }];
    input.aiNote = "Cloudflare 무료 한도 소진(오전 9시 재설정)";
    const r = evaluateQa(input);
    const voice = r.items.find((i) => i.key === "voice")!;
    const screen = r.items.find((i) => i.key === "screen")!;
    expect(voice.status).toBe("skip");
    expect(voice.detail).toContain("무료 한도");
    expect(screen.status).toBe("skip");
    expect(screen.detail).toContain("상품 사진");
    expect(screen.detail).toContain("무료 한도");
    expect(r.verdict).toBe("pass");
  });

  it("still fails on a failed item even when the AI checks were skipped", () => {
    const input = normal();
    input.transcript = null;
    input.measurements = { ...input.measurements!, blackRanges: [{ startMs: 2000, endMs: 4000 }] };
    expect(evaluateQa(input).verdict).toBe("fail");
  });

  it("does not count a screen skipped for missing measurements as an AI skip", () => {
    const input = normal();
    input.measurements = null;
    expect(evaluateQa(input).verdict).toBe("incomplete");
  });
});

// 2026-12-20, video TWS: Whisper wrote "청담도리" as "청담돌이" (the same sound) and QA failed it.
describe("product names are compared by sound", () => {
  const named = (caption: string, heardName: string) => {
    const s: VideoScript = {
      ...script,
      scenes: script.scenes.map((x, i) => (i === 1 ? { ...x, caption, narration: `먼저 ${caption}은 착용감이 좋아요.` } : x)),
    };
    const input = normal();
    input.script = s;
    input.props = buildRenderProps({ code: "9TJ", script: s, voice, productImages: {} });
    input.allowedNumbersText = `${input.allowedNumbersText} ${caption}`;
    input.transcript = s.scenes.map((x) => x.narration).join(" ").replace(caption, heardName);
    return evaluateQa(input).items.find((i) => i.key === "voice")!;
  };

  it("hears a name written with the final consonant carried over (연음)", () => {
    expect(named("청담도리 저자극", "청담돌이 저자극").scenes).toEqual([]);
    expect(named("청담돌이 저자극", "청담도리 저자극").scenes).toEqual([]);
    expect(named("맑은이 물티슈", "말근이 물티슈").scenes).toEqual([]);
  });

  it("undoes linking the way Korean is read", () => {
    expect(linkSounds("청담돌이")).toBe("청담도리");
    expect(linkSounds("맑은")).toBe("말근");
    expect(linkSounds("좋아")).toBe("조아");
    expect(linkSounds("않아")).toBe("아나");
    expect(linkSounds("강아지")).toBe("강아지"); // final ㅇ stays
    expect(linkSounds("abc 도리")).toBe("abc 도리");
  });

  it("the TWS transcript hears every product name", () => {
    const heard = "먼저 블루나 화이트는 한 번에 여러 팩을 사서 쟁여두고 쓰려는 분께 잘 맞아요. 랄랄라 캡형이 좋아요. 청담돌이 저자극은 모양의 두툼한 물티슈를. 블루나 캡형을 권해요. 마지막으로 이벤스 캡형은";
    for (const name of ["블루나 화이트", "랄랄라 캡형", "청담도리 저자극", "블루나 캡형", "리벤스 캡형"]) {
      expect(named(name, heard.includes(name) ? name : heard).scenes, name).toEqual([]);
    }
  });

  it("still notes a name that sounds different", () => {
    expect(named("청담도리 저자극", "청담두루 저자극").scenes).toEqual([2]);
  });
});
