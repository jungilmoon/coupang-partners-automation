// Ad-style pictures, the paid clip and the ad script writer (fake network, PGlite usage table).
import { AD_MAX_FRAMES, adFramePrompt, type AdPlan, type LlmClient, type VideoScriptInput } from "@repo/content";
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
import { beforeEach, describe, expect, it } from "vitest";
import { AD_IMAGE_DAILY_LIMIT, CLIP_DAILY_LIMIT, createAdImages, createHiggsfieldClips, generateAdFrames, shrinkJpeg, type AdImages } from ".";
import { generateAdScript } from "../script/ad";

const migrationsFolder = fileURLToPath(new URL("../../../db/drizzle", import.meta.url));
const { apiUsage } = schema;
const NOW = new Date("2026-12-29T03:00:00Z");
const jpg = (w: number, h: number) => jpeg.encode({ width: w, height: h, data: Buffer.alloc(w * h * 4, 128) }, 80).data;
const shot = { start: "She presses a plain paper towel onto the counter", end: "She has slid the paper towel to the left", motion: "loop" as const };
const plan: AdPlan = { person: "man_30s", place: "kitchen", cover: "He looks at the camera with a surprised face", shots: Array(7).fill(shot), heroScene: 2 };

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  db = await createTestDb();
});

describe("createAdImages", () => {
  it("records the call, sends the token in a header only and a reference under 512px", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const images = createAdImages({
      accountId: "acc",
      token: "tok-secret",
      db,
      now: () => NOW,
      fetch: async (url, init) => {
        expect(await db.select().from(apiUsage)).toHaveLength(1);
        sent.push({ url, init: init! });
        return Response.json({ result: { image: jpg(8, 8).toString("base64") } });
      },
    });
    await images.generate("p", jpg(864, 1536));
    expect(sent[0]!.url).not.toContain("tok-secret");
    const ref = Buffer.from(await ((sent[0]!.init.body as FormData).get("input_image_0") as Blob).arrayBuffer());
    const size = jpeg.decode(ref);
    expect([size.width, size.height]).toEqual([283, 504]);
  });
  it("stops at the daily cap before sending", async () => {
    await db.insert(apiUsage).values(Array.from({ length: AD_IMAGE_DAILY_LIMIT }, () => ({ provider: "cf-ai", endpoint: "flux-2-klein-4b", status: "sent", calledAt: NOW })));
    const images = createAdImages({ accountId: "a", token: "t", db, now: () => NOW, fetch: async () => { throw new Error("sent"); } });
    await expect(images.generate("p", null)).rejects.toMatchObject({ name: "DailyLimitError" });
  });
  it("leaves a small picture alone", () => {
    const b = jpg(100, 200);
    expect(shrinkJpeg(b)).toBe(b);
  });
});

describe("generateAdFrames", () => {
  const run = (fail: (n: number) => unknown, p = plan) => {
    const prompts: string[] = [];
    const images: AdImages = {
      async generate(prompt) {
        prompts.push(prompt);
        const e = fail(prompts.length);
        if (e) throw e;
        return Buffer.from("x");
      },
    };
    return { prompts, result: generateAdFrames(images, { plan: p, productNames: ["모나리자"], onFrame: async () => {} }) };
  };
  it("draws every frame within the budget", async () => {
    const r = run(() => null);
    expect(await r.result).toHaveLength(AD_MAX_FRAMES);
    expect(r.prompts[0]).toBe(adFramePrompt(plan, { action: shot.start, link: "first" }));
  });
  it("the first frame is required; a later failure only drops that frame and what it leads to", async () => {
    await expect(run((n) => n === 1 && new Error("down")).result).rejects.toThrow("down");
    const ids = await run((n) => n === 3 && new Error("blocked")).result; // scene 3's start
    expect(ids).not.toContain("2-a");
    expect(ids).not.toContain("2-b");
    expect(ids).toContain("6-a");
  });
  it("stops asking once the quota is used up", async () => {
    const r = run((n) => n === 4 && Object.assign(new Error("quota"), { status: 429 }));
    expect(await r.result).toEqual(["0-a", "1-a", "2-a"]);
    expect(r.prompts).toHaveLength(4);
  });
  it("refuses an unsafe action before any call", async () => {
    const r = run(() => null, { ...plan, shots: [{ ...shot, start: "She holds the brand logo up high" }, ...plan.shots.slice(1)] });
    await expect(r.result).rejects.toThrow(/brand/);
    expect(r.prompts).toHaveLength(0);
  });
});

describe("createHiggsfieldClips (plan B)", () => {
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(16)]);
  const make = (statuses: unknown[], submit = 200) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const clips = createHiggsfieldClips({
      keyId: "kid", keySecret: "ksec", db, now: () => NOW, sleep: async () => {},
      fetch: async (url, init) => {
        calls.push({ url, init });
        if (url.endsWith("/image-to-video")) return Response.json({ request_id: "r-1", status: "queued" }, { status: submit });
        if (url.includes("/status")) return Response.json(statuses.shift());
        return new Response(new Uint8Array(mp4));
      },
    });
    return { calls, clips };
  };
  const args = { imageUrl: "https://r2/x.jpg", prompt: "p" };
  it("submits a silent 5s 720p clip, polls and downloads without the key", async () => {
    const { calls, clips } = make([{ status: "in_progress" }, { status: "completed", video: { url: "https://cdn/x.mp4" } }]);
    expect(await clips.generate(args)).toEqual(mp4);
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ image_url: args.imageUrl, prompt: "p", duration: 5, resolution: "720p", generate_audio: false });
    expect((calls[0]!.init!.headers as Record<string, string>).authorization).toBe("Key kid:ksec");
    expect(calls.at(-1)!.init?.headers).toBeUndefined();
  });
  it("an empty balance, a failed job and the daily cap are errors", async () => {
    await expect(make([], 402).clips.generate(args)).rejects.toMatchObject({ status: 402 });
    await expect(make([{ status: "nsfw" }]).clips.generate(args)).rejects.toMatchObject({ status: 422 });
    await db.insert(apiUsage).values(Array.from({ length: CLIP_DAILY_LIMIT }, () => ({ provider: "higgsfield", endpoint: "image-to-video", status: "sent", calledAt: NOW })));
    const { calls, clips } = make([]);
    await expect(clips.generate(args)).rejects.toMatchObject({ name: "DailyLimitError" });
    expect(calls).toHaveLength(0);
  });
  it("hands out the paid request id before polling and resumes it without paying again", async () => {
    const seen: string[] = [];
    const a = make([{ status: "failed" }]);
    await expect(a.clips.generate({ ...args, onSubmitted: async (id) => { seen.push(id); expect(a.calls).toHaveLength(1); } })).rejects.toMatchObject({ status: 422, rejected: false });
    expect(seen).toEqual(["r-1"]);
    const b = make([{ status: "completed", video: { url: "https://cdn/x.mp4" } }]);
    expect(await b.clips.generate({ ...args, requestId: "r-1" })).toEqual(mp4);
    expect(b.calls.some((c) => c.init?.method === "POST")).toBe(false);
  });
  it("keeps asking after a momentary status error; only a 4xx answer to the order counts as refused", async () => {
    let n = 0;
    const clips = createHiggsfieldClips({
      keyId: "kid", keySecret: "ksec", db, now: () => NOW, sleep: async () => {},
      fetch: async (url) => {
        if (url.endsWith("/image-to-video")) return Response.json({ request_id: "r-1" });
        if (!url.includes("/status")) return new Response(new Uint8Array(mp4));
        n++;
        if (n === 1) throw new TypeError("network");
        return n === 2 ? Response.json({}, { status: 503 }) : Response.json({ status: "completed", video: { url: "https://cdn/x.mp4" } });
      },
    });
    expect(await clips.generate(args)).toEqual(mp4);
    await expect(make([], 402).clips.generate(args)).rejects.toMatchObject({ rejected: true });
    await expect(make([], 502).clips.generate(args)).rejects.toMatchObject({ rejected: false });
  });
});

describe("generateAdScript", () => {
  const input: VideoScriptInput = {
    post: { id: 1, title: "키친타올 고르는 법", summary: "요약", criteria: [] },
    products: [{ productId: 1, name: "모나리자 키친타올", isRocket: true, bestFor: "자주 닦는 분께 맞습니다.", pros: ["넉넉합니다."] }],
    references: [],
  };
  const good = {
    hook: "국물 쏟고 당황했다면",
    scenes: [
      { kind: "intro", narration: "국물 쏟았는데 뭘로 닦죠?", caption: "앗" },
      { kind: "compare", narration: "바로 닦아야 편해요.", caption: "바로 닦기" },
      { kind: "product", productId: 1, narration: "이럴 땐 모나리자 키친타올이에요.", caption: "모델이 쓴 이름" },
      { kind: "compare", narration: "두께도 살펴보세요.", caption: "두께 확인" },
      { kind: "summary", narration: "쓰는 곳부터 정해요.", caption: "쓰는 곳부터" },
    ],
    ad: { ...plan, shots: Array(5).fill(shot) },
  };
  const llm = (outputs: unknown[]) => {
    const users: string[] = [];
    const client: LlmClient = { model: "fake", complete: async ({ user }) => { users.push(user); return outputs.shift(); } };
    return { users, client };
  };
  it("returns the script with our own product name on the card", async () => {
    const { client, users } = llm([good]);
    const { script } = await generateAdScript({ llm: client, input });
    expect(script.scenes[2]!.caption).toBe("모나리자 키친타올");
    expect(script.ad?.shots).toHaveLength(5);
    expect(users).toHaveLength(1);
  });
  it("sends a rejected script back once with the reasons, then gives up", async () => {
    const priced = { ...good, hook: "단돈 9,900원에 끝내기" };
    const ok = llm([priced, good]);
    await generateAdScript({ llm: ok.client, input });
    expect(ok.users[1]).toMatch(/가격을 넣지 않습니다/);
    const bad = llm([priced, priced, good]);
    await expect(generateAdScript({ llm: bad.client, input })).rejects.toMatchObject({ name: "VideoScriptError" });
    expect(bad.users).toHaveLength(2);
  });
});
