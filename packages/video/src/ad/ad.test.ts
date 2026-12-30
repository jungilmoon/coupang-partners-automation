// Ad-style pictures, the paid clip and the ad script writer (fake network, PGlite usage table).
import { AD_FRAMES, AD_MAX_FRAMES, adFramePrompt, type AdPlan, type LlmClient, type VideoScriptInput } from "@repo/content";
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { AD_IMAGE_DAILY_LIMIT, CLIP_DAILY_LIMIT, createAdImages, createHiggsfieldClips, faceCloseUp, generateAdFrames, photoQuality, pickAdProduct, shrinkJpeg, type AdImages } from ".";
import { z } from "zod";
import { LlmAdScriptSchema, generateAdScript } from "../script/ad";

const migrationsFolder = fileURLToPath(new URL("../../../db/drizzle", import.meta.url));
const { apiUsage } = schema;
const NOW = new Date("2026-12-29T03:00:00Z");
const jpg = (w: number, h: number) => jpeg.encode({ width: w, height: h, data: Buffer.alloc(w * h * 4, 128) }, 80).data;
const moment = (n: number) => `He presses a plain paper towel onto the counter${", then again".repeat(n)}`;
const plan: AdPlan = { person: "man_30s", place: "kitchen", cover: "He looks at the camera with a surprised face", frames: AD_FRAMES.map((_, i) => moment(i)), useLoop: true };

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
  it("records the call, sends the token in a header only and both references under 512px", async () => {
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
    await images.generate("p", [jpg(864, 1536), jpg(864, 1536)]);
    expect(sent[0]!.url).not.toContain("tok-secret");
    const ref = Buffer.from(await ((sent[0]!.init.body as FormData).get("input_image_1") as Blob).arrayBuffer());
    const size = jpeg.decode(ref);
    expect([size.width, size.height]).toEqual([283, 504]);
    expect((sent[0]!.init.body as FormData).has("input_image_0")).toBe(true);
  });
  it("stops at the daily cap before sending", async () => {
    await db.insert(apiUsage).values(Array.from({ length: AD_IMAGE_DAILY_LIMIT }, () => ({ provider: "cf-ai", endpoint: "flux-2-klein-4b", status: "sent", calledAt: NOW })));
    const images = createAdImages({ accountId: "a", token: "t", db, now: () => NOW, fetch: async () => { throw new Error("sent"); } });
    await expect(images.generate("p", [])).rejects.toMatchObject({ name: "DailyLimitError" });
  });
  it("leaves a small picture alone", () => {
    const b = jpg(100, 200);
    expect(shrinkJpeg(b)).toBe(b);
  });
});

describe("generateAdFrames", () => {
  const run = (fail: (n: number) => unknown, p = plan) => {
    const prompts: string[] = [];
    const refs: string[][] = [];
    const images: AdImages = {
      async generate(prompt, references) {
        prompts.push(prompt);
        refs.push(references.map(String));
        const e = fail(prompts.length);
        if (e) throw e;
        return Buffer.from(`picture ${prompts.length}`);
      },
    };
    return { prompts, refs, result: generateAdFrames(images, { plan: p, productNames: ["모나리자"], onFrame: async () => {} }) };
  };
  it("draws each moment from the first picture and the one before", async () => {
    const r = run(() => null);
    expect(await r.result).toEqual([...AD_FRAMES, "cover"]);
    expect(r.prompts).toHaveLength(AD_MAX_FRAMES);
    expect(r.prompts[0]).toBe(adFramePrompt(plan, moment(0), 0));
    expect(r.refs.slice(0, 4)).toEqual([[], ["picture 1"], ["picture 1", "picture 2"], ["picture 1", "picture 3"]]);
    expect(r.refs.at(-1)).toEqual(["picture 1"]);
  });
  it("sends a close-up of the first face with every picture drawn from two moments", async () => {
    const first = jpg(864, 1536);
    const seen: Buffer[][] = [];
    const prompts: string[] = [];
    const images: AdImages = { generate: async (prompt, references) => { prompts.push(prompt); seen.push(references); return seen.length === 1 ? first : Buffer.from("later"); } };
    await generateAdFrames(images, { plan, productNames: [], onFrame: async () => {} });
    const face = faceCloseUp(first);
    const size = jpeg.decode(face);
    expect([size.width, size.height]).toEqual([483, 614]);
    expect(seen.map((r) => r.length)).toEqual([0, 1, 3, 3, 3, 3, 3, 1]);
    expect(seen.map((r) => Boolean(r.at(-1)?.equals(face)))).toEqual(seen.map((r) => r.length === 3));
    expect(prompts.map((p) => p.includes("close-up of this person's face"))).toEqual(seen.map((r) => r.length === 3));
  });
  it("the first picture is required; after a later failure the story goes on from the last one drawn", async () => {
    await expect(run((n) => n === 1 && new Error("down")).result).rejects.toThrow("down");
    const r = run((n) => n === 3 && new Error("blocked"));
    expect(await r.result).toEqual(["shock", "worse", "pick", "use", "useMore", "done", "cover"]);
    expect(r.refs[3]).toEqual(["picture 1", "picture 2"]);
  });
  it("stops asking once the quota is used up", async () => {
    const r = run((n) => n === 4 && Object.assign(new Error("quota"), { status: 429 }));
    expect(await r.result).toEqual(["shock", "worse", "oldWay"]);
    expect(r.prompts).toHaveLength(4);
  });
  it("refuses an unsafe action before any call", async () => {
    const r = run(() => null, { ...plan, frames: [...plan.frames.slice(0, -1), "She holds the brand logo up high"] });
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
  const line = (narration: string, caption = "짧은 글") => ({ narration, caption });
  const good = {
    story: "국물을 쏟은 사람이 한 장으로 닦아 낸다",
    hook: "국물 쏟고 당황했다면",
    scenes: {
      hook: line("국물 확 쏟았다면?"),
      worse: line("국물은 흐르고, 기름은 튀고"),
      problem: line("행주는 매번 빨아 쓰기 번거롭고"),
      useStart: line("당황하지 말고 한 장 톡!"),
      use: line("쓱쓱 닦고 버리면 끝!"),
      reveal: line("그럴 땐, 모나리자 키친타올!", "모델이 쓴 이름"),
      feature: line("넉넉해서 든든해요."),
    },
    person: "man_30s",
    place: "kitchen",
    cover: plan.cover,
    frames: Object.fromEntries(AD_FRAMES.map((f, i) => [f, moment(i)])),
    useLoop: true,
  };
  const llm = (outputs: unknown[]) => {
    const users: string[] = [];
    const client: LlmClient = { model: "fake", complete: async ({ user }) => { users.push(user); const o = outputs.shift(); if (o instanceof Error) throw o; return o; } };
    return { users, client };
  };
  it("the schema can be sent to the API (structured output takes plain JSON Schema only)", () => {
    expect(() => z.toJSONSchema(LlmAdScriptSchema)).not.toThrow();
  });
  it("keeps the fixed order, with our own product name on the card", async () => {
    const { client, users } = llm([good]);
    const { script } = await generateAdScript({ llm: client, input, productId: 1 });
    expect(script.scenes.map((s) => s.kind)).toEqual(["intro", "compare", "compare", "compare", "compare", "product", "summary"]);
    expect(script.scenes[5]).toMatchObject({ productId: 1, caption: "모나리자 키친타올" });
    expect(script.ad?.frames).toEqual(plan.frames);
    expect(users).toHaveLength(2);
  });
  it("reads the draft once more for its flow; an edit that breaks a rule or fails keeps the draft", async () => {
    const edited = { ...good, scenes: { ...good.scenes, use: line("쓱 닦고\n버리면 끝!", "쓱 닦고 / 버리면 끝!") } };
    const a = llm([good, edited]);
    const { script } = await generateAdScript({ llm: a.client, input, productId: 1 });
    expect(a.users[1]).toContain("쓱쓱 닦고 버리면 끝!");
    expect(script.scenes[4]).toMatchObject({ narration: "쓱 닦고 버리면 끝!", caption: "쓱 닦고 버리면 끝!" });
    for (const bad of [{ ...edited, hook: "단돈 9,900원" }, new Error("LLM down"), { nope: 1 }]) {
      const kept = await generateAdScript({ llm: llm([good, bad]).client, input, productId: 1 });
      expect(kept.script.scenes[4]!.narration).toBe("쓱쓱 닦고 버리면 끝!");
    }
  });
  it("sends a rejected script back once with the reasons, then gives up", async () => {
    const priced = { ...good, hook: "단돈 9,900원에 끝내기" };
    const ok = llm([priced, good]);
    await generateAdScript({ llm: ok.client, input, productId: 1 });
    expect(ok.users[1]).toMatch(/가격을 넣지 않습니다/);
    const bad = llm([priced, priced, good]);
    await expect(generateAdScript({ llm: bad.client, input, productId: 1 })).rejects.toMatchObject({ name: "VideoScriptError" });
    expect(bad.users).toHaveLength(2);
  });
  it("only the chosen product's own numbers may be said", async () => {
    const two = { ...input, products: [...input.products, { productId: 2, name: "가치생활 롤형 150매", isRocket: true }] };
    const other = { ...good, scenes: { ...good.scenes, feature: line("150매라 넉넉해요.") } };
    const { client, users } = llm([other, good]);
    await generateAdScript({ llm: client, input: two, productId: 1 });
    expect(users[0]).not.toContain("가치생활");
    expect(users[1]).toMatch(/150/);
  });
});

describe("pickAdProduct", () => {
  /** A square picture: background colour, with a printed box in the middle. */
  const pixels = (bg: number, size = 200) => {
    const data = Buffer.alloc(size * size * 4, 255);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const box = x > size * 0.15 && x < size * 0.85 && y > size * 0.1 && y < size * 0.9;
        data.fill(box ? ((x >> 3) + (y >> 3)) % 2 ? 40 : 120 : bg, (y * size + x) * 4, (y * size + x) * 4 + 3);
      }
    return { width: size, height: size, data };
  };
  const asJpg = (bg: number) => jpeg.encode(pixels(bg), 92).data;
  const asPng = (bg: number) => {
    const p = pixels(bg);
    return sharp(p.data, { raw: { width: p.width, height: p.height, channels: 4 } }).png().toBuffer();
  };
  const url = (n: number) => `https://ads-partners.coupang.com/image1/${n}.jpg`;
  const serve = (files: Record<number, Buffer>) => async (u: string) => {
    const file = files[Number(/(\d+)\.jpg$/.exec(u)![1])];
    return file ? new Response(new Uint8Array(file), { headers: { "content-type": "image/jpeg" } }) : new Response("", { status: 404 });
  };
  const list = [1, 2, 3].map((n) => ({ productId: n, url: url(n) }));

  it("reads JPEG and PNG; only a white background counts as clean", async () => {
    for (const f of [asJpg(255), await asPng(255)]) expect(await photoQuality(f)).toMatchObject({ clean: true });
    for (const f of [asJpg(190), await asPng(190)]) expect(await photoQuality(f)).toMatchObject({ clean: false });
    expect(await photoQuality(Buffer.from("RIFFxxxxWEBP"))).toBeNull();
  });
  it("takes a clean photo over the first product, and the guide's order among equals", async () => {
    expect(await pickAdProduct(list, serve({ 1: asJpg(190), 2: await asPng(255), 3: asJpg(255) }))).toEqual({ productId: 2, clean: true });
  });
  it("uses a card photo when nothing better exists, and gives up without any photo", async () => {
    expect(await pickAdProduct(list, serve({ 3: asJpg(190) }))).toEqual({ productId: 3, clean: false });
    expect(await pickAdProduct(list, serve({}))).toBeNull();
    expect(await pickAdProduct([], serve({}))).toBeNull();
  });
});
