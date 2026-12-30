import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { addLibraryClip, isLibraryPage, parseLibraryInput, ownFootage, recentFootageKeys, setLibraryClipEnabled, usableLibraryClips } from "./stock-library";
import { footageKey } from "./video-footage";

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../db/drizzle", import.meta.url)) });
  return db;
}

const input = { page: "https://www.pexels.com/video/wiping-a-table-123/?utm=1", title: "Wiping", shows: "식탁을 닦는 손", tags: "wiping, wooden table", durationSec: 10, startSec: 1 };

describe("clips other videos have shown lately", () => {
  it("rest for 30 days, named by their page", async () => {
    const db = await createTestDb();
    const now = new Date("2026-12-31T00:00:00Z");
    const clip = (n: number) => ({ id: `p${n}`, link: `https://cdn.pixabay.com/video/2017/02/26/${n}-2_large.mp4`, page: `https://pixabay.com/videos/id-${n}/`, title: "x", startSec: 0 });
    const ids: number[] = [];
    for (const [n, days] of [[1, 5], [2, 40], [3, 1]] as const) {
      const [post] = await db.insert(schema.posts).values({ title: `t${n}`, slug: `post-${n}`, type: "guide", bodyJson: {} }).returning({ id: schema.posts.id });
      const adAssets = { planHash: "0".repeat(16), footage: [clip(n), null, null, null, null, null], clipScene: null };
      const [video] = await db.insert(schema.videos).values({ postId: post!.id, code: `AA${n + 1}`, adAssets, updatedAt: new Date(now.getTime() - days * 86_400_000) }).returning({ id: schema.videos.id });
      ids.push(video!.id);
    }
    expect(await recentFootageKeys(db, { now, exceptVideoId: ids[2]! })).toEqual(["pixabay:1"]);
  });
  it("the same clip has one name", () => {
    expect(["https://pixabay.com/videos/id-7954/", "https://pixabay.com/ko/videos/window-hand-7954", "https://www.pixabay.com/videos/window-7954/?x=1"].map(footageKey)).toEqual(["pixabay:7954", "pixabay:7954", "pixabay:7954"]);
    expect(footageKey("https://www.pexels.com/video/a-1/?utm=2")).toBe("https://pexels.com/video/a-1");
  });
});

describe("what may go into the library", () => {
  it("takes pages of the three free sites only", () => {
    expect(["https://www.pexels.com/video/a-1/", "https://pixabay.com/videos/a-1/", "https://coverr.co/videos/a"].every(isLibraryPage)).toBe(true);
    expect(["http://pexels.com/video/a", "https://pexels.com.evil.kr/video/a", "https://youtube.com/watch?v=1", "https://pexels.com/", "x"].some(isLibraryPage)).toBe(false);
  });
  it("says in Korean what is wrong", () => {
    expect(() => parseLibraryInput({ ...input, page: "https://youtube.com/a" })).toThrow(/출처/);
    expect(() => parseLibraryInput({ ...input, durationSec: Number.NaN })).toThrow(/길이/);
    expect(() => parseLibraryInput({ ...input, tags: "식탁" })).toThrow(/영어 태그/);
    expect(() => parseLibraryInput({ ...input, tags: "child, table" })).toThrow(/어린이/);
    expect(() => parseLibraryInput({ ...input, page: "https://coverr.co/s?q=table" })).toThrow(/coverr/);
    expect(parseLibraryInput({ ...input, page: "https://www.coverr.co/videos/a" }).page).toBe("https://coverr.co/videos/a");
    expect(() => parseLibraryInput({ ...input, startSec: 8 })).toThrow(/3초/);
  });
});

describe("the stored clips", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    db = await createTestDb();
  });
  it("stores a clip once, only when the file is really there, and can switch it off", async () => {
    await expect(addLibraryClip(db, input, async () => Promise.reject(new Error("R2")))).rejects.toThrow("R2");
    expect(await usableLibraryClips(db)).toEqual([]);
    await db.insert(schema.stockClips).values({ page: "https://pexels.com/video/wiping-a-table-123", title: "broken off", shows: "x", durationSec: 9 });
    expect(await usableLibraryClips(db)).toEqual([]);
    const keys: string[] = [];
    const id = await addLibraryClip(db, input, async (k) => void keys.push(k));
    expect(keys).toEqual([`library/${id}.mp4`]);
    await expect(addLibraryClip(db, input, async () => undefined)).rejects.toThrow(/이미/);
    expect(await usableLibraryClips(db)).toMatchObject([{ id, page: "https://pexels.com/video/wiping-a-table-123", shows: "식탁을 닦는 손 (wiping, wooden table)" }]);
    expect(await ownFootage(db)).toMatchObject([{ id: `L${id}`, file: `library/${id}.mp4`, startSec: 1 }]);
    await setLibraryClipEnabled(db, id, false);
    expect(await usableLibraryClips(db)).toEqual([]);
  });
});
