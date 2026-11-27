import { PGlite } from "@electric-sql/pglite";
import { schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "../../db/src/seed";
import * as contentIndex from "./index";
import { isAllowedOutlink, isBotUserAgent, recordClick, resolveOutlink, sanitizeReferrer } from "./outlink";

const migrationsFolder = fileURLToPath(new URL("../../db/drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

describe("outlink", () => {
  it("is exported from the package index", () => {
    expect(contentIndex.isAllowedOutlink).toBe(isAllowedOutlink);
    expect(contentIndex.sanitizeReferrer).toBe(sanitizeReferrer);
    expect(contentIndex.isBotUserAgent).toBe(isBotUserAgent);
    expect(contentIndex.resolveOutlink).toBe(resolveOutlink);
    expect(contentIndex.recordClick).toBe(recordClick);
  });

  describe("isAllowedOutlink", () => {
    it.each([
      "https://link.coupang.com/a/bXyZ12",
      "https://link.coupang.com/re/AFFSDP?lptag=AF123&pageKey=1",
      "https://coupa.ng/abc123",
      "https://coupang.com/vp/products/1",
      "https://www.coupang.com/vp/products/123?itemId=4",
      "https://m.coupang.com/vm/products/1",
    ])("allows %s in both modes", (url) => {
      expect(isAllowedOutlink(url, { mock: false })).toBe(true);
      expect(isAllowedOutlink(url, { mock: true })).toBe(true);
    });

    it("allows mock-deeplink.invalid only in mock mode", () => {
      const url = "https://mock-deeplink.invalid/mock-kitchen-1";
      expect(isAllowedOutlink(url, { mock: true })).toBe(true);
      expect(isAllowedOutlink(url, { mock: false })).toBe(false);
    });

    it.each([
      ["http scheme", "http://link.coupang.com/a/abc"],
      ["http mock host", "http://mock-deeplink.invalid/x"],
      ["javascript:", "javascript:alert(1)"],
      ["data:", "data:text/html,<script>alert(1)</script>"],
      ["other host", "https://evil.example/a"],
      ["suffix lookalike", "https://coupang.com.evil.example/a"],
      ["prefix lookalike", "https://evilcoupang.com/a"],
      ["link subdomain lookalike", "https://link.coupang.com.evil.example/a"],
      ["coupa.ng lookalike", "https://coupa.ng.evil.example/a"],
      ["coupa.ng subdomain", "https://x.coupa.ng/a"],
      ["mock subdomain", "https://x.mock-deeplink.invalid/a"],
      ["mock lookalike", "https://mock-deeplink.invalid.evil.example/a"],
      ["credentials trick", "https://link.coupang.com@evil.example/a"],
      ["relative path", "/go/1"],
      ["protocol-relative", "//link.coupang.com/a/abc"],
      ["not a URL", "not a url"],
      ["empty string", ""],
    ])("rejects %s", (_label, url) => {
      expect(isAllowedOutlink(url, { mock: true })).toBe(false);
      expect(isAllowedOutlink(url, { mock: false })).toBe(false);
    });
  });

  describe("sanitizeReferrer", () => {
    it("keeps origin and path, drops query and hash", () => {
      expect(sanitizeReferrer("https://www.google.com/search?q=%EC%97%90%EC%96%B4#top")).toBe(
        "https://www.google.com/search",
      );
      expect(sanitizeReferrer("https://m.search.naver.com/search.naver?query=x&where=m")).toBe(
        "https://m.search.naver.com/search.naver",
      );
      expect(sanitizeReferrer("http://example.com/guide/air-fryer-guide")).toBe("http://example.com/guide/air-fryer-guide");
    });

    it("drops credentials in the URL", () => {
      const out = sanitizeReferrer("https://user:secret@example.com/path?token=abc");
      expect(out).toBe("https://example.com/path");
    });

    it.each([null, undefined, "", "   ", "not a url", "javascript:alert(1)", "ftp://example.com/a", "android-app://com.google/x"])(
      "returns null for %j",
      (ref) => {
        expect(sanitizeReferrer(ref)).toBeNull();
      },
    );

    it("never returns more than 500 characters", () => {
      const long = `https://example.com/${"a".repeat(1000)}`;
      const out = sanitizeReferrer(long);
      expect(out === null || out.length <= 500).toBe(true);
    });
  });

  describe("isBotUserAgent", () => {
    it.each([
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0 Safari/537.36",
      "Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)",
      "Mozilla/5.0 (compatible; Daum/4.1; +http://cs.daum.net/faq/15/4118.html?faqId=28966)",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "SomeRandomBot/0.1",
      "example-crawler/2.0",
      "my-spider",
    ])("detects %s", (ua) => {
      expect(isBotUserAgent(ua)).toBe(true);
    });

    it.each([
      null,
      undefined,
      "",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    ])("does not flag %j", (ua) => {
      expect(isBotUserAgent(ua)).toBe(false);
    });
  });

  describe("with the seed DB", () => {
    let db: TestDb;

    beforeAll(async () => {
      db = await createTestDb();
    });

    beforeEach(async () => {
      await seed(db);
      await db.delete(schema.clicks); // step 8 seed adds demo clicks; these tests count rows from empty
    });

    async function postId(slug: string) {
      const [p] = await db.select().from(schema.posts).where(eq(schema.posts.slug, slug));
      return p!.id;
    }

    async function linkIdsOf(slug: string) {
      const id = await postId(slug);
      const rows = await db.select().from(schema.postProducts).where(eq(schema.postProducts.postId, id));
      return rows.map((r) => r.linkId!);
    }

    describe("resolveOutlink", () => {
      it("resolves a seed mock deeplink in mock mode", async () => {
        const [link] = await db.select().from(schema.links).where(eq(schema.links.id, 1));
        expect(await resolveOutlink(db, 1, { mock: true })).toEqual({ linkId: 1, url: link!.deeplinkUrl });
        expect(link!.deeplinkUrl.startsWith("https://mock-deeplink.invalid/")).toBe(true);
      });

      it("refuses a mock deeplink in real mode", async () => {
        expect(await resolveOutlink(db, 1, { mock: false })).toBeNull();
      });

      it("returns null for an unknown link", async () => {
        expect(await resolveOutlink(db, 99999, { mock: true })).toBeNull();
      });

      it("resolves a real Coupang deeplink in real mode", async () => {
        await db.update(schema.links).set({ deeplinkUrl: "https://link.coupang.com/a/bXyZ12" }).where(eq(schema.links.id, 1));
        expect(await resolveOutlink(db, 1, { mock: false })).toEqual({ linkId: 1, url: "https://link.coupang.com/a/bXyZ12" });
      });

      it.each(["https://evil.example/x", "http://link.coupang.com/a/x", "javascript:alert(1)"])(
        "returns null for a stored deeplink %s",
        async (url) => {
          await db.update(schema.links).set({ deeplinkUrl: url }).where(eq(schema.links.id, 1));
          expect(await resolveOutlink(db, 1, { mock: true })).toBeNull();
          expect(await resolveOutlink(db, 1, { mock: false })).toBeNull();
        },
      );
    });

    describe("recordClick", () => {
      const NOW = new Date("2026-11-27T03:00:00Z");

      it("inserts one row with post_id for a link of the published post", async () => {
        const pid = await postId("air-fryer-guide");
        const [linkId] = await linkIdsOf("air-fryer-guide");
        await recordClick(db, { linkId: linkId!, postId: pid, referrer: "https://www.google.com/search?q=x#y", now: NOW });
        const rows = await db.select().from(schema.clicks);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          linkId,
          postId: pid,
          referrer: "https://www.google.com/search",
          clickedAt: NOW,
        });
      });

      it("defaults clicked_at to the current time", async () => {
        const before = Date.now();
        await recordClick(db, { linkId: 1, postId: null, referrer: null });
        const [row] = await db.select().from(schema.clicks);
        expect(row!.clickedAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
      });

      it("stores a null referrer when the referrer is not an http(s) URL", async () => {
        await recordClick(db, { linkId: 1, postId: null, referrer: "javascript:alert(1)", now: NOW });
        const [row] = await db.select().from(schema.clicks);
        expect(row!.referrer).toBeNull();
      });

      it("stores post_id null when the post is not published", async () => {
        const pid = await postId("winter-camping-guide");
        const [linkId] = await linkIdsOf("winter-camping-guide");
        await recordClick(db, { linkId: linkId!, postId: pid, referrer: null, now: NOW });
        const [row] = await db.select().from(schema.clicks);
        expect(row).toMatchObject({ linkId, postId: null });
      });

      it("stores post_id null when the published post does not contain the link", async () => {
        const pid = await postId("air-fryer-guide");
        const [foreignLink] = await linkIdsOf("winter-camping-guide");
        await recordClick(db, { linkId: foreignLink!, postId: pid, referrer: null, now: NOW });
        const [row] = await db.select().from(schema.clicks);
        expect(row).toMatchObject({ linkId: foreignLink, postId: null });
      });

      it("stores post_id null for an unknown post id", async () => {
        await recordClick(db, { linkId: 1, postId: 99999, referrer: null, now: NOW });
        const [row] = await db.select().from(schema.clicks);
        expect(row).toMatchObject({ linkId: 1, postId: null });
      });

      it("stores post_id null when postId is null", async () => {
        await recordClick(db, { linkId: 1, postId: null, referrer: null, now: NOW });
        const rows = await db.select().from(schema.clicks);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.postId).toBeNull();
      });

      it("writes only the no-personal-data columns", async () => {
        await recordClick(db, { linkId: 1, postId: null, referrer: "https://example.com/a?email=a@b.c", now: NOW });
        const [row] = await db.select().from(schema.clicks);
        expect(Object.keys(row!).sort()).toEqual(["clickedAt", "id", "linkId", "postId", "referrer"]);
        expect(row!.referrer).toBe("https://example.com/a");
      });
    });
  });
});
