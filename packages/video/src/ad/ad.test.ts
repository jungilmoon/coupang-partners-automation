// Ad-style footage, the paid clip, product photos and the ad script writer (fake network, PGlite usage table).
import { AD_SHOT_STEPS, type AdShot, type ContentDb, type LlmClient, type StockClip, type VideoScriptInput } from "@repo/content";
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import {
  CLIP_DAILY_LIMIT,
  FOOTAGE_DAILY_SEARCHES,
  createPixabayPhotos,
  readStockPhoto,
  createAdClips,
  createGeminiOmniClips,
  FootageError,
  createCoverrFootage,
  createFootageChooser,
  createPixabayFootage,
  joinFootage,
  drawScene,
  photoQuality,
  pickAdProduct,
  pickFootage,
  pickOtherProducts,
  quantityConflict,
  type FootageLibrary,
} from ".";
import type { ChooseFootage } from "./choose";
import { z } from "zod";
import { LlmAdScriptSchema, generateAdScript } from "../script/ad";

const migrationsFolder = fileURLToPath(new URL("../../../db/drizzle", import.meta.url));
const { apiUsage } = schema;
const NOW = new Date("2026-12-29T03:00:00Z");
const shot: AdShot = { queries: ["wooden table", "kitchen table"], show: ["table/counter", "spill/stain"], picture: "A brown spill on a wooden kitchen table" };

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}
let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  db = await createTestDb();
});

describe("createCoverrFootage", () => {
  const video = (over: object = {}) => ({
    id: "udn3", title: "Kitchen table ", description: "A stained table.", tags: ["kitchen", "table"], slug: "kitchen-table-udn3", duration: "9.5",
    max_height: 2160, is_premium: false, is_ai_generated: false,
    thumbnail: "https://cdn.coverr.co/videos/coverr-kitchen-table-1/thumbnail?width=640",
    urls: { mp4: "https://cdn.coverr.co/videos/coverr-kitchen-table-1/1080p.mp4", mp4_preview: "x" },
    ...over,
  });
  const make = (hits: unknown[], status = 200) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    return { calls, library: createCoverrFootage({ apiKey: "cv-secret", db, now: () => NOW, fetch: async (url, init) => { calls.push({ url, init }); return Response.json({ hits }, { status }); } }) };
  };
  it("asks the official API for real, free clips, key in the header only, and caches the answer", async () => {
    const { library, calls } = make([video()]);
    expect(await library.search(" Kitchen Table ")).toEqual([
      { id: "udn3", page: "https://coverr.co/videos/kitchen-table-udn3", title: "Kitchen table", about: "A stained table., kitchen, table", durationSec: 9.5, link: video().urls.mp4, picture: "https://cdn.coverr.co/videos/coverr-kitchen-table-1/thumbnail?width=1280" },
    ]);
    const url = new URL(calls[0]!.url);
    expect([url.host, url.pathname, url.searchParams.get("query"), url.searchParams.get("filter")]).toEqual(["api.coverr.co", "/videos", "kitchen table", "is_ai_generated:false,is_premium:false"]);
    expect(calls[0]!.url).not.toContain("cv-secret");
    expect((calls[0]!.init!.headers as Record<string, string>)["x-api-key"]).toBe("cv-secret");
    await library.search("kitchen table");
    expect(calls).toHaveLength(1);
    expect(await db.select().from(apiUsage)).toMatchObject([{ provider: "coverr", endpoint: "video-search" }]);
  });
  it("leaves out AI, premium and small clips and files from another host", async () => {
    const bad = [{ is_ai_generated: true }, { is_premium: true }, { max_height: 720 }, { urls: { mp4: "https://evil.test/videos/a/1080p.mp4" } }, { thumbnail: "https://evil.test/a.jpg" }];
    expect(await make(bad.map(video)).library.search("x y z")).toEqual([]);
  });
  it("stops at the daily cap before sending, and reports a refused key", async () => {
    await expect(make([], 401).library.search("a b c")).rejects.toMatchObject({ name: "FootageError", status: 401 });
    await db.insert(apiUsage).values(Array.from({ length: FOOTAGE_DAILY_SEARCHES }, () => ({ provider: "coverr", endpoint: "video-search", status: "sent", calledAt: NOW })));
    const { library, calls } = make([video()]);
    await expect(library.search("new words")).rejects.toMatchObject({ name: "DailyLimitError" });
    expect(calls).toHaveLength(0);
  });
  it("tells the hourly limit from a refused key: both are a 403", async () => {
    const reply = (message: string) => createCoverrFootage({ apiKey: "k", db, now: () => NOW, fetch: async () => Response.json({ message }, { status: 403 }) }).search("a b c");
    await expect(reply("Exceeded query limit")).rejects.toMatchObject({ status: 429 });
    await expect(reply("Invalid key")).rejects.toMatchObject({ status: 403 });
  });
  it("reads preview pictures from Coverr only", async () => {
    await expect(make([]).library.picture("https://169.254.169.254/x.jpg")).rejects.toThrow();
  });
});

const SEEN = "Empty.\nLogo: none\nA brown spill on a wooden table.";

describe("pickFootage", () => {
  const clip = (id: number, title: string, durationSec = 10): StockClip => ({ id: String(id), page: `https://coverr.co/videos/a-${id}`, title, about: "", durationSec, link: `https://cdn.coverr.co/videos/a-${id}/1080p.mp4`, picture: `https://cdn.coverr.co/videos/${id}./thumbnail` });
  const library = (byQuery: Record<string, StockClip[]>, asked: string[] = []): FootageLibrary => ({
    search: async (q) => { asked.push(q); return byQuery[q] ?? []; },
    picture: async (url) => Buffer.from(url),
  });
  const describe = async () => SEEN;
  const at = (shots: AdShot[], seconds: number[]) => shots.map((x, i) => ({ says: "line", shot: x, seconds: seconds[i]! }));
  const ids = (r: ({ id: string } | null)[]) => r.map((f) => (f ? Number(f.id) : null));

  it("takes a clip only when what is seen in it fits the scene, whatever its title says", async () => {
    const lib = library({ "wooden table": [clip(1, "spill on a table"), clip(2, "home")] });
    const see = async (p: Buffer) => (String(p).includes("/1.") ? "A cat sits on a sofa." : SEEN);
    expect(ids(await pickFootage({ library: lib, describe: see, scenes: at([shot], [3]) }))).toEqual([2]);
  });
  it("takes whoever fits the line, but no child, in the description or in the picture", async () => {
    const lib = library({ "wooden table": [clip(1, "Child at a stained table"), clip(2, "stained table"), clip(3, "Woman at a stained table")] });
    let looked = 0;
    const see = async (p: Buffer) => { looked++; return String(p).includes("/2.") ? `A child. ${SEEN}` : `A woman. ${SEEN}`; };
    expect(ids(await pickFootage({ library: lib, describe: see, scenes: at([shot], [3]) }))).toEqual([3]);
    expect(looked).toBe(2);
  });
  it("passes over a picture with a tag in it although no brand could be read", async () => {
    const lib = library({ "wooden table": [clip(1, "stained table"), clip(2, "stained table too")] });
    const see = async (p: Buffer) => (String(p).includes("/1.") ? "A brown spill on a wooden table. A cloth has a white tag with illegible text.\nLogo: none" : SEEN);
    expect(ids(await pickFootage({ library: lib, describe: see, scenes: at([shot], [3]) }))).toEqual([2]);
  });
  it("one long clip serves several scenes, each with another piece, and is looked at once", async () => {
    const lib = library({ "wooden table": [clip(1, "a table", 12)] });
    let looked = 0;
    const r = await pickFootage({ library: lib, choose: async (s) => s.map(() => ["1"]), describe: async () => { looked++; return SEEN; }, scenes: at([shot, shot, shot, shot, shot], [3, 3, 3, 3, 3]) });
    const starts = r.flatMap((f) => (f && "startSec" in f ? [f.startSec] : []));
    expect(starts.length).toBeGreaterThanOrEqual(2);
    for (const a of starts) for (const b of starts) if (a !== b) expect(Math.abs(a - b)).toBeGreaterThanOrEqual(3);
    expect(new Set(starts).size).toBe(starts.length);
    expect(starts.every((s) => s >= 0 && s + 3 <= 12)).toBe(true);
    expect(r.at(-1)).toBeNull();
    expect(looked).toBe(1);
    // A re-render that fills one open scene does not repeat what the others show.
    const [again] = await pickFootage({ library: lib, describe, scenes: at([shot], [3]), taken: [{ page: r[0]!.page, startSec: starts[0]!, seconds: 3 }] });
    expect(Math.abs((again as { startSec: number }).startSec - starts[0]!)).toBeGreaterThanOrEqual(3);
  });
  it("a clip used lately comes after one that was not, but is used again when nothing else fits", async () => {
    const lib = library({ "wooden table": [clip(1, "a table"), clip(2, "a table")] });
    const recent = ["https://coverr.co/videos/a-1"];
    expect(ids(await pickFootage({ library: lib, describe, scenes: at([shot], [3]), recent }))).toEqual([2]);
    expect(ids(await pickFootage({ library: library({ "wooden table": [clip(1, "a table")] }), describe, scenes: at([shot], [3]), recent }))).toEqual([1]);
  });
  it("a better clip that cannot be checked now is waited for, unless told to settle", async () => {
    const lib = library({ "wooden table": [clip(1, "a table")] });
    const own = [{ id: "L7", file: "library/7.mp4", page: "https://pixabay.com/videos/id-7/", title: "x", shows: "A table", durationSec: 9, startSec: 0 }];
    const quota = async () => Promise.reject(Object.assign(new Error("quota"), { status: 429 }));
    const missed: number[] = [];
    const go = (settle: boolean) => pickFootage({ library: lib, own, choose: async () => [["1", "L7"], ["L7"]], describe: quota, scenes: at([shot, shot], [3, 3]), settle, onNote: (n) => void missed.push(n) });
    expect((await go(false)).map((f) => f?.id ?? null)).toEqual([null, "L7"]);
    expect(missed).toEqual([0]);
    expect((await go(true)).map((f) => f?.id ?? null)).toEqual(["L7", "L7"]);
  });
  it("our own clip never starts before the moment that was picked; an online clip serves two scenes at most", async () => {
    const own = [{ id: "L7", file: "library/7.mp4", page: "https://pixabay.com/videos/id-7/", title: "x", shows: "A table", durationSec: 12, startSec: 5 }];
    const mine = await pickFootage({ library: null, own, describe: null, choose: async (s) => s.map(() => ["L7"]), scenes: at([shot, shot, shot], [3, 3, 3]) });
    expect(mine.map((f) => (f && "startSec" in f ? f.startSec : null))).toEqual([5, 8.4, null]);
    const online = await pickFootage({ library: library({ "wooden table": [clip(1, "a table", 60)] }), describe, choose: async (s) => s.map(() => ["1"]), scenes: at([shot, shot, shot], [3, 3, 3]) });
    expect(online.map(Boolean)).toEqual([true, true, false]);
  });
  it("a photo fills a scene no clip fits, once", async () => {
    const photo = { ...clip(9, "a stained table"), photo: true as const, link: "https://pixabay.com/get/g1_1280.jpg", page: "https://pixabay.com/photos/table-9/" };
    const both = library({ "wooden table": [photo, clip(1, "a table")] });
    expect(ids(await pickFootage({ library: both, describe, scenes: at([shot], [3]) }))).toEqual([1]);
    const r = await pickFootage({ library: library({ "wooden table": [photo] }), describe, scenes: at([shot, shot], [3, 3]) });
    expect(r).toEqual([{ id: "9", photo: photo.link, page: photo.page, title: photo.title }, null]);
  });
  it("leaves a scene empty rather than force a clip, and tries the wider search first", async () => {
    const asked: string[] = [];
    const lib = library({ "wooden table": [clip(1, "a dog runs")], "kitchen table": [clip(2, "a table")] }, asked);
    expect(ids(await pickFootage({ library: lib, describe: async (p) => (String(p).includes("/1.") ? "A dog runs on grass." : SEEN), scenes: at([shot, { ...shot, queries: ["lint remover"], show: ["lint remover"] }], [3, 3]) }))).toEqual([2, null]);
    expect(asked).toEqual(["wooden table", "kitchen table", "lint remover"]);
  });
  it("skips a clip whose brand is named, or when the answer does not say", async () => {
    const lib = library({ "wooden table": [clip(1, "a table"), clip(2, "a table"), clip(3, "a table")] });
    const see = async (p: Buffer) => (String(p).includes("/1.") ? "Only hands, no face\nLogo: Bounty\nA spill on a table." : String(p).includes("/2.") ? "Only hands wipe a spill on a table with a Bounty towel." : SEEN);
    expect(ids(await pickFootage({ library: lib, describe: see, scenes: at([shot], [3]) }))).toEqual([3]);
  });
  it("skips clips that are too short, unsuitable or already refused by the operator", async () => {
    const lib = library({ "wooden table": [clip(1, "a table", 2), clip(2, "beer on a table"), clip(3, "a table"), clip(4, "a table")] });
    expect(ids(await pickFootage({ library: lib, describe, scenes: at([shot], [3]), avoid: ["https://coverr.co/videos/a-3"] }))).toEqual([4]);
  });
  it("the chooser matches by meaning, our own clips included; children are still refused", async () => {
    const lib = library({ "wooden table": [clip(1, "Reels of a tape recorder on a table"), clip(2, "Curtain moving"), clip(3, "Cold window")] });
    const own = [{ id: "L7", file: "library/7.mp4", page: "https://pixabay.com/videos/id-7/", title: "Room", shows: "Empty room", durationSec: 9, startSec: 2 }];
    let told: unknown[] = [];
    const choose = async (...a: unknown[]) => { if (a[2]) return [[]]; told = a; return [["2"], ["3", "L7"], []]; };
    const see = async (p: Buffer) => (String(p).includes("/3.") ? "A child at a window. Logo: none" : "Empty. Logo: none. A curtain.");
    const r = await pickFootage({ library: lib, own, choose, describe: see, scenes: at([shot, shot, shot], [3, 3, 3]) });
    expect(r.map((f) => f?.id ?? null)).toEqual(["2", "L7", null]);
    expect(r[1]).toMatchObject({ file: "library/7.mp4", startSec: 2 });
    expect(JSON.stringify(told)).toContain("Curtain moving");
  });
  it("a clip found online that also sits in our library is one clip", async () => {
    const page = "https://pixabay.com/videos/curtain-window-7/";
    const lib = library({ "wooden table": [{ ...clip(1, "x"), id: "p7", page: "https://pixabay.com/videos/id-7/" }] });
    const own = [{ id: "L7", file: "library/7.mp4", page, title: "x", shows: "x", durationSec: 9, startSec: 0 }];
    const go = (avoid: string[]) => pickFootage({ library: lib, own, choose: async () => [["p7"], ["L7"]], describe, scenes: at([shot, shot], [6, 6]), avoid });
    expect((await go([])).map((f) => f?.id ?? null)).toEqual(["p7", null]); // no second piece of six seconds is left
    expect(await go(["pixabay:7"])).toEqual([null, null]);
  });
  it("without the vision model or a chooser our own clips still serve, by words", async () => {
    const own = ["A table with a stain", "A sofa"].map((shows, i) => ({ id: `L${i}`, file: `library/${i}.mp4`, page: "https://pixabay.com/videos/id-7/", title: "x", shows, durationSec: 9, startSec: 0 }));
    const broken = async () => Promise.reject(new Error("llm"));
    expect((await pickFootage({ library: library({}), own, choose: broken, describe: null, scenes: at([shot, { ...shot, show: ["bicycle"] }], [3, 3]) })).map((f) => f?.id ?? null)).toEqual(["L0", null]);
  });
  it("lines without a picture are asked about once more, with what the other lines found", async () => {
    const lib = library({ "wooden table": [clip(1, "a table", 9), clip(2, "a box with a brand", 9), clip(3, "a folded cloth", 9)] });
    const see = async (p: Buffer) => (String(p).includes("2") ? "Logo: ACME. A box." : SEEN);
    const asked: { says: string[]; ids: string[] }[] = [];
    const choose: ChooseFootage = async (lines, _own, o) => {
      if (!o?.second) return [["1"], ["2"]];
      asked.push({ says: lines.map((l) => l.says), ids: lines[0]!.candidates.map((c) => c.id) });
      return [["2", "3"]];
    };
    const two = at([shot, { ...shot, queries: ["nothing here"] }], [3, 3]);
    two[1]!.says = "second line";
    const r = await pickFootage({ library: { ...lib, picture: async (u: string) => Buffer.from(u) }, choose, describe: see, scenes: two });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.says).toEqual(["second line"]);
    expect(asked[0]!.ids).toContain("3");
    expect(r.map((f) => f?.id ?? null)).toEqual(["1", "3"]);
  });
  it("the chooser's answer is cut down to clips that were really offered", async () => {
    const llm: LlmClient = { model: "fake", complete: async () => ({ scenes: [{ line: 0, ids: ["a", "zzz", "a", "L1"] }] }) };
    expect(await createFootageChooser(llm)([{ says: "x", picture: "y", seconds: 2, candidates: [{ id: "a", shows: "s" }] }, { says: "x", picture: "y", seconds: 2, candidates: [] }], [{ id: "L1", shows: "s" }])).toEqual([["a", "L1"], []]);
  });
  it("uses nothing it could not look at: a hiccup skips that clip, a used-up quota ends the search", async () => {
    const lib = library({ "wooden table": [clip(1, "a table"), clip(2, "a table")] });
    let n = 0;
    const once = async () => { if (n++ === 0) throw Object.assign(new Error("x"), { status: 500 }); return SEEN; };
    expect(ids(await pickFootage({ library: lib, describe: once, scenes: at([shot], [3]) }))).toEqual([2]);
    n = 0;
    const quota = async () => { n++; throw Object.assign(new Error("quota"), { status: 429 }); };
    await expect(pickFootage({ library: lib, describe: quota, scenes: at([shot, shot], [3, 6]) })).rejects.toMatchObject({ status: 429 });
    expect(n).toBe(1);
  });
  it("throws only when nothing was found because the library could not be asked", async () => {
    let n = 0;
    const down: FootageLibrary = { picture: async () => Buffer.alloc(1), search: async () => { n++; throw Object.assign(new Error("x"), { status: 401 }); } };
    await expect(pickFootage({ library: down, describe, scenes: at([shot, shot], [3, 3]) })).rejects.toMatchObject({ status: 401 });
    expect(n).toBe(1);
    expect(await pickFootage({ library: library({}), describe, scenes: at([shot], [3]) })).toEqual([null]);
  });
});

describe("drawScene", () => {
  it("draws once more when a person slipped in, then gives the scene up", async () => {
    const seen = ["A hand holds a cloth over a table.", SEEN];
    const prompts: string[] = [];
    const draw = async (p: string) => { prompts.push(p); return Buffer.from(String(prompts.length)); };
    expect(String(await drawScene({ draw, describe: async () => seen.shift()!, shot }))).toBe("2");
    expect(prompts[0]).toMatch(/^A brown spill on a wooden kitchen table\. .*no hands/);
    expect(await drawScene({ draw, describe: async () => "A sofa in a room.", shot })).toBeNull();
    expect(prompts).toHaveLength(4);
  });
  it("never uses a picture it could not look at", async () => {
    await expect(drawScene({ draw: async () => Buffer.alloc(1), describe: async () => Promise.reject(new Error("quota")), shot })).rejects.toThrow("quota");
  });
});

describe("plan B clip (Gemini Omni client, fake network)", () => {
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(16)]);
  const answer = (video: object) => ({ id: "i-1", status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", ...video }] }] });
  const uri = "https://generativelanguage.googleapis.com/v1beta/files/abc123:download?alt=media";
  const make = (reply: () => Response, states: string[] = ["ACTIVE"]) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const clips = createGeminiOmniClips({
      apiKey: "gk-secret", db, now: () => NOW, sleep: async () => {},
      fetch: async (url, init) => {
        calls.push({ url, init });
        if (url.endsWith("/interactions")) return reply();
        return url.includes(":download") ? new Response(new Uint8Array(mp4)) : Response.json({ state: states.shift() });
      },
    });
    return { calls, clips };
  };
  it("is off until a provider and its own key are set: the references' Gemini key does not count", () => {
    expect(createAdClips({ GEMINI_API_KEY: "k" }, { db })).toBeNull();
    expect(createAdClips({ AD_CLIP_PROVIDER: "gemini-omni" }, { db })).toBeNull();
    expect(createAdClips({ AD_CLIP_PROVIDER: "gemini-omni", AD_CLIP_API_KEY: "k" }, { db })).not.toBeNull();
  });
  it("orders an upright 5-second clip, hands out its id, waits and downloads", async () => {
    const { clips, calls } = make(() => Response.json(answer({ uri })), ["PROCESSING", "ACTIVE"]);
    const ids: string[] = [];
    expect(await clips.generate({ prompt: "p", onSubmitted: async (id) => void ids.push(id) })).toEqual(mp4);
    expect(ids).toEqual(["abc123"]);
    expect(JSON.parse(String(calls[0]!.init!.body))).toMatchObject({ input: "p", response_format: { type: "video", aspect_ratio: "9:16", duration: "5s", resolution: "720p" } });
    expect(calls.every((c) => !c.url.includes("gk-secret"))).toBe(true);
  });
  it("also takes a clip sent inline, and fetches a known one without ordering again", async () => {
    expect(await make(() => Response.json(answer({ data: mp4.toString("base64") }))).clips.generate({ prompt: "p" })).toEqual(mp4);
    const again = make(() => { throw new Error("ordered"); });
    expect(await again.clips.generate({ prompt: "p", requestId: "abc123" })).toEqual(mp4);
    expect(again.calls.some((c) => c.init?.method === "POST")).toBe(false);
  });
  it("only a 4xx counts as refused; the daily cap stops before sending", async () => {
    await expect(make(() => new Response("", { status: 403 })).clips.generate({ prompt: "p" })).rejects.toMatchObject({ status: 403, rejected: true });
    await expect(make(() => new Response("", { status: 408 })).clips.generate({ prompt: "p" })).rejects.toMatchObject({ status: 408, rejected: false });
    await expect(make(() => Response.json({ steps: [] })).clips.generate({ prompt: "p" })).rejects.toMatchObject({ status: 502, rejected: false });
    expect(await db.select().from(apiUsage)).toHaveLength(CLIP_DAILY_LIMIT);
    const { clips, calls } = make(() => Response.json(answer({ uri })));
    await expect(clips.generate({ prompt: "p" })).rejects.toMatchObject({ name: "DailyLimitError" });
    expect(calls).toHaveLength(0);
  });
});

describe("Pixabay and Coverr together", () => {
  const file = (n: number, over = {}) => ({ url: `https://cdn.pixabay.com/video/2017/02/26/${n}-205_large.mp4`, width: 1920, height: 1080, size: 17e6, thumbnail: `https://cdn.pixabay.com/video/2017/02/26/${n}-205_small.jpg`, ...over });
  const hit = (id: number, over = {}) => ({ id, pageURL: `https://pixabay.com/videos/id-${id}/`, tags: "table, cloth, wiping", description: "A cloth on a table.", duration: 12, isAiGenerated: false, isLowQuality: false, videos: { large: file(id), small: file(id) }, ...over });
  const usage = () => {
    const rows: unknown[] = [];
    const q = () => Object.assign(Promise.resolve([{ n: rows.length }]), { limit: async () => [] });
    const db = { select: () => ({ from: () => ({ where: q }) }), insert: () => ({ values: (v: { endpoint?: string }) => { if (v.endpoint) rows.push(v); return Object.assign(Promise.resolve(), { onConflictDoUpdate: async () => undefined }); } }) } as unknown as ContentDb;
    return { rows, db };
  };
  it("looks at the full HD preview; without a 4K file the large one is empty", async () => {
    const empty = { url: "", width: 0, height: 0, size: 0, thumbnail: "" };
    const hd = "https://cdn.pixabay.com/video/2017/02/26/1-205_medium.jpg";
    const lib = createPixabayFootage({ apiKey: "k", db: usage().db, fetch: async () => Response.json({ hits: [hit(1, { videos: { large: empty, medium: file(1, { thumbnail: hd }), small: file(1) } })] }) });
    expect(await lib.search("table")).toEqual([expect.objectContaining({ id: "p1", picture: hd })]);
  });
  it("keeps real, sharp clips only, records the call first and never tells the key", async () => {
    const { rows, db } = usage();
    const asked: string[] = [];
    const lib = createPixabayFootage({ apiKey: "sec-ret", db, fetch: async (u) => { asked.push(u); expect(rows).toHaveLength(1); return Response.json({ hits: [hit(1), hit(2, { isAiGenerated: true }), hit(3, { videos: { large: file(3, { height: 720 }) } }), hit(4, { videos: { large: file(4, { url: "https://evil.kr/a.mp4" }), small: file(4) } })] }); } });
    expect(await lib.search("Wiping Table")).toEqual([expect.objectContaining({ id: "p1", title: "A cloth on a table.", page: "https://pixabay.com/videos/id-1/" })]);
    expect(asked[0]).toContain("video_type=film");
    const down = createPixabayFootage({ apiKey: "sec-ret", db: usage().db, fetch: async () => Promise.reject(new Error("https://pixabay.com/api/?key=sec-ret")) });
    await expect(down.search("x")).rejects.toSatisfy((e) => !String(e).includes("sec-ret"));
    const refused = createPixabayFootage({ apiKey: "sec-ret", db: usage().db, fetch: async () => new Response("[ERROR 400] Invalid or missing API key", { status: 400 }) });
    await expect(refused.search("x")).rejects.toMatchObject({ status: 401 });
  });
  it("one library at its limit does not stop the other, and is not asked again", async () => {
    let asked = 0;
    const clip = (id: string) => ({ id }) as StockClip;
    const picture = async () => Buffer.from("");
    const full = { picture, search: async () => { asked++; throw new FootageError(429, "limit"); } };
    const joined = joinFootage([full, { picture, search: async () => [clip("a"), clip("b")] }])!;
    expect(await joined.search("x")).toHaveLength(2);
    await joined.search("y");
    expect(asked).toBe(1);
    expect(joined.problems!()).toHaveLength(1);
    await expect(joinFootage([full])!.search("x")).rejects.toMatchObject({ status: 429 });
    expect((await joinFootage([{ picture, search: async () => [clip("a"), clip("c")] }, { picture, search: async () => [clip("b")] }])!.search("x")).map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(joinFootage([])).toBeNull();
  });
  it("asks a stumbling site again after a pause, and during an outage only once", async () => {
    const pauses: number[] = [];
    const pause = async (ms: number) => void pauses.push(ms);
    const picture = async () => Buffer.from("");
    let asked = 0;
    const site = (failures: number) => ({ picture, search: async () => { if (asked++ < failures) throw new FootageError(503, "HTTP 503"); return [{ id: "a" } as StockClip]; } });
    const brief = joinFootage([site(2)], { pause })!;
    expect(await brief.search("x")).toHaveLength(1);
    expect(pauses).toEqual([3000, 10000]);
    expect(brief.problems!()).toHaveLength(0);
    asked = 0;
    const outage = joinFootage([site(5)], { pause })!;
    await expect(outage.search("x")).rejects.toMatchObject({ status: 503 });
    expect(asked).toBe(4);
    await expect(outage.search("y")).rejects.toMatchObject({ status: 503 });
    expect(asked).toBe(5);
    expect(await outage.search("z")).toHaveLength(1);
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
    shots: Object.fromEntries(AD_SHOT_STEPS.map((k) => [k, shot])),
    clipAction: "Two hands wipe a wooden table with a plain paper towel until it is clean",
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
    expect(script.ad).toEqual({ shots: AD_SHOT_STEPS.map(() => shot), clipAction: good.clipAction });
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
  it("sends a rejected script back with the reasons, then gives up", async () => {
    const priced = { ...good, hook: "단돈 9,900원에 끝내기" };
    const ok = llm([priced, good]);
    await generateAdScript({ llm: ok.client, input, productId: 1 });
    expect(ok.users[1]).toMatch(/가격을 넣지 않습니다/);
    const bad = llm([priced, priced, priced, good]);
    await expect(generateAdScript({ llm: bad.client, input, productId: 1 })).rejects.toMatchObject({ name: "VideoScriptError" });
    expect(bad.users).toHaveLength(3);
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
  it("the last screen gets up to three other products with a clean photo, in the guide's order", async () => {
    const all = [1, 2, 3, 4, 5, 6].map((n) => ({ productId: n, name: `키친타올 ${n}호 3롤`, url: url(n) }));
    const photos = serve({ 1: asJpg(255), 2: asJpg(190), 3: asJpg(255), 4: asJpg(255), 5: asJpg(255), 6: asJpg(255) });
    expect(await pickOtherProducts(all, { except: 1, fetch: photos, readText: async () => "" })).toEqual([url(3), url(4), url(5)]);
    const texts = ["6롤", "9,900원", "3롤 도톰한", "NONE"];
    expect(await pickOtherProducts(all, { except: 1, fetch: photos, readText: async () => texts.shift()! })).toEqual([url(5), url(6)]);
    expect(await pickOtherProducts(all, { except: 1, fetch: photos, readText: async () => { throw new Error("quota"); } })).toEqual([]);
  });
  it("without two photos on white it takes photos of the product in use, never one with a promotion on it", async () => {
    const all = [1, 2, 3, 4, 5].map((n) => ({ productId: n, name: `성에방지커버 ${n}호`, url: url(n) }));
    const photos = serve({ 1: asJpg(190), 2: asJpg(190), 3: asJpg(190), 4: asJpg(255), 5: asJpg(190) });
    expect(await pickOtherProducts(all, { except: 1, fetch: photos, readText: async () => "" })).toEqual([url(2), url(3), url(4)]);
    // Read in this order: the one on white (4), then 2, 3, 5.
    const texts = ["", "12월 한정 사은품 증정", "", ""];
    expect(await pickOtherProducts(all, { except: 1, fetch: photos, readText: async () => texts.shift()! })).toEqual([url(3), url(4), url(5)]);
  });
  it("another pack size on the photo is a conflict; a size the name does not mention is not", () => {
    expect(quantityConflict("도톰한 6개", "키친타올 3개")).toBe(true);
    expect(quantityConflict("250매", "키친타올 250매 12롤")).toBe(false);
    expect(quantityConflict("150매", "키친타올 대용량")).toBe(false);
  });
});

describe("Pixabay photos", () => {
  const hit = (id: number, over = {}) => ({ id, pageURL: `https://pixabay.com/photos/car-${id}/`, type: "photo", tags: "car, ice", webformatURL: `https://pixabay.com/get/g${id}_640.jpg`, largeImageURL: `https://pixabay.com/get/g${id}_1280.jpg`, imageWidth: 4000, imageHeight: 3000, isAiGenerated: false, ...over });
  it("takes real photos only, asks once a day per query, and records the call before it is sent", async () => {
    const db = await createTestDb();
    const urls: string[] = [];
    const fetch = async (url: string) => {
      urls.push(url);
      expect(await db.select().from(apiUsage)).toMatchObject([{ provider: "pixabay", endpoint: "photo-search" }]);
      return Response.json({ hits: [hit(1), hit(2, { isAiGenerated: true }), hit(3, { type: "illustration" }), hit(4, { largeImageURL: "https://evil.kr/a.jpg" }), hit(5, { imageWidth: 640 })] });
    };
    const lib = createPixabayPhotos({ apiKey: "secret-key", db, fetch, now: () => NOW });
    expect((await lib.search("Frozen car")).map((c) => [c.id, c.photo])).toEqual([["i1", true]]);
    await lib.search("frozen car ");
    expect(urls).toHaveLength(1);
    const refused = createPixabayPhotos({ apiKey: "secret-key", db, fetch: async () => Promise.reject(new Error("https://pixabay.com/api/?key=secret-key")), now: () => NOW });
    await expect(refused.search("other")).rejects.toThrow(/^(?!.*secret-key)/);
  });
  it("waits a moment when the site is busy, a few times", async () => {
    const waits: number[] = [];
    const pause = async (ms: number) => void waits.push(ms);
    let n = 0;
    const url = "https://pixabay.com/get/g1_1280.jpg";
    expect(String(await readStockPhoto(url, async () => (n++ < 2 ? new Response("Rate limit exceeded", { status: 429 }) : new Response("jpg")), pause))).toBe("jpg");
    expect(waits).toEqual([4000, 4000]);
    await expect(readStockPhoto(url, async () => new Response("", { status: 429 }), pause)).rejects.toMatchObject({ status: 502 });
    await expect(readStockPhoto("https://evil.kr/a.jpg", async () => new Response("x"), pause)).rejects.toMatchObject({ status: 400 });
  });
});
