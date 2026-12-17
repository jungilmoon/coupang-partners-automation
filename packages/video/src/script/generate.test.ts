// Step 11-1: video script generation. The LLM is a fake; no network, no keys.
import { VideoScriptError, type LlmClient, type VideoScript, type VideoScriptInput } from "@repo/content";
import { describe, expect, it, vi } from "vitest";
import * as videoIndex from "../index";
import { VIDEO_SCRIPT_SYSTEM_PROMPT, buildVideoScriptUserMessage, generateVideoScript } from "./generate";

const INPUT: VideoScriptInput = {
  post: {
    id: 1,
    title: "에어프라이어 고르는 법과 추천 5선",
    summary: "바스켓 크기와 세척 편의성을 기준으로 골랐습니다.",
    criteria: [{ name: "바스켓 크기", description: "가족 수에 맞는 용량인지 확인하세요." }],
  },
  products: [
    { productId: 101, name: "에어프라이어 5L", isRocket: true },
    { productId: 102, name: "전기포트 1.7L", isRocket: false },
    { productId: 103, name: "무선 핸드블렌더", isRocket: true },
  ],
  references: [{ hookType: "문제 제기", sceneCount: 6, avgCutSec: 2.5, subtitleStyle: "가운데 굵은 흰 글씨", cta: "프로필 링크 안내" }],
};

const SCRIPT: VideoScript = {
  hook: "에어프라이어 고를 때 이것부터 보세요",
  scenes: [
    { kind: "intro", narration: "처음 장만한다면 크기와 세척부터 살펴보세요.", caption: "처음 고를 때 볼 점" },
    { kind: "product", productId: 101, narration: "바스켓이 넉넉해 가족 요리에 좋습니다.", caption: "넉넉한 바스켓" },
    { kind: "product", productId: 102, narration: "물을 빠르게 끓이고 손질이 쉽습니다.", caption: "손질이 쉬운 포트" },
    { kind: "product", productId: 103, narration: "한 손으로 가볍게 갈 수 있습니다.", caption: "가벼운 블렌더" },
    { kind: "summary", narration: "자세한 정보는 프로필 링크에서 확인하세요.", caption: "프로필 링크 확인" },
  ],
};

function factsOf(user: string): Record<string, unknown> {
  const json = /```json\s*([\s\S]*?)\s*```/.exec(user)?.[1];
  if (!json) throw new Error("no ```json block in the user message");
  return JSON.parse(json) as Record<string, unknown>;
}

function fakeLlm(output: unknown): LlmClient & { complete: ReturnType<typeof vi.fn> } {
  return { model: "fake-video-llm", complete: vi.fn(async () => structuredClone(output)) };
}

describe("buildVideoScriptUserMessage", () => {
  it("puts the facts in a ```json block marked kind video-script", () => {
    const facts = factsOf(buildVideoScriptUserMessage(INPUT));
    expect(facts.kind).toBe("video-script");
    // The post id is optional in the message (the LLM only needs the text); title/summary/criteria are required.
    expect(facts.post).toMatchObject({ title: INPUT.post.title, summary: INPUT.post.summary, criteria: INPUT.post.criteria });
    expect(facts.products).toEqual(INPUT.products);
    expect(facts.references).toEqual(INPUT.references);
  });

  it("contains no price key", () => {
    const json = /```json\s*([\s\S]*?)\s*```/.exec(buildVideoScriptUserMessage(INPUT))![1]!;
    expect(json).not.toMatch(/"price/i);
  });
});

describe("VIDEO_SCRIPT_SYSTEM_PROMPT", () => {
  it("is Korean and forbids numbers, prices and a self-written disclosure, and asks for productId only", () => {
    expect(VIDEO_SCRIPT_SYSTEM_PROMPT).toMatch(/[가-힣]/);
    expect(VIDEO_SCRIPT_SYSTEM_PROMPT).toContain("숫자");
    expect(VIDEO_SCRIPT_SYSTEM_PROMPT).toContain("가격");
    expect(VIDEO_SCRIPT_SYSTEM_PROMPT).toMatch(/대가성|파트너스/);
    expect(VIDEO_SCRIPT_SYSTEM_PROMPT).toContain("productId");
  });
});

describe("generateVideoScript", () => {
  it("is exported from the package index", () => {
    expect(videoIndex.generateVideoScript).toBe(generateVideoScript);
    expect(videoIndex.buildVideoScriptUserMessage).toBe(buildVideoScriptUserMessage);
  });

  it("calls the LLM once with the system prompt and facts, and returns the validated script and model", async () => {
    const llm = fakeLlm(SCRIPT);
    const result = await generateVideoScript({ llm, input: INPUT });

    expect(result).toEqual({ script: SCRIPT, model: "fake-video-llm" });
    expect(llm.complete).toHaveBeenCalledTimes(1);
    const req = llm.complete.mock.calls[0]![0] as { system: string; user: string; schema: unknown };
    expect(req.system).toBe(VIDEO_SCRIPT_SYSTEM_PROMPT);
    expect(req.user).toBe(buildVideoScriptUserMessage(INPUT));
    expect(req.schema).toBeDefined();
  });

  it("rejects output that leaves out a product with VideoScriptError, without retrying", async () => {
    const llm = fakeLlm({ ...SCRIPT, scenes: SCRIPT.scenes.filter((s) => s.productId !== 103).concat([SCRIPT.scenes[0]!]) });
    await expect(generateVideoScript({ llm, input: INPUT })).rejects.toBeInstanceOf(VideoScriptError);
    expect(llm.complete).toHaveBeenCalledTimes(1);
  });

  it("rejects output with a price in the narration", async () => {
    const withPrice = { ...SCRIPT, scenes: SCRIPT.scenes.map((s, i) => (i === 1 ? { ...s, narration: "지금 39,900원입니다." } : s)) };
    await expect(generateVideoScript({ llm: fakeLlm(withPrice), input: INPUT })).rejects.toBeInstanceOf(VideoScriptError);
  });

  it("rejects output that does not match the schema", async () => {
    await expect(generateVideoScript({ llm: fakeLlm({ hook: "훅만 있음" }), input: INPUT })).rejects.toBeInstanceOf(VideoScriptError);
  });

  it("propagates LLM errors", async () => {
    const llm: LlmClient = { model: "x", complete: vi.fn(async () => Promise.reject(new Error("LLM down"))) };
    await expect(generateVideoScript({ llm, input: INPUT })).rejects.toThrow("LLM down");
  });
});
