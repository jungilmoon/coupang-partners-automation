// Step 9: Google Search Console and Naver Search Advisor ownership meta tags, from env.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAV, siteVerification } from "./site";

describe("siteVerification", () => {
  it("is undefined when neither verification code is set", () => {
    expect(siteVerification({})).toBeUndefined();
  });

  it("is undefined when both codes are empty strings", () => {
    expect(
      siteVerification({ NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION: "", NEXT_PUBLIC_NAVER_SITE_VERIFICATION: "" }),
    ).toBeUndefined();
  });

  it("returns only google when only the Google code is set", () => {
    expect(siteVerification({ NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION: "g-code" })).toStrictEqual({ google: "g-code" });
  });

  it("returns only the naver meta name under other when only the Naver code is set", () => {
    expect(siteVerification({ NEXT_PUBLIC_NAVER_SITE_VERIFICATION: "n-code" })).toStrictEqual({
      other: { "naver-site-verification": "n-code" },
    });
  });

  it("returns both when both are set", () => {
    expect(
      siteVerification({
        NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION: "g-code",
        NEXT_PUBLIC_NAVER_SITE_VERIFICATION: "n-code",
      }),
    ).toStrictEqual({ google: "g-code", other: { "naver-site-verification": "n-code" } });
  });

  it("omits an empty code instead of emitting an empty meta tag", () => {
    expect(
      siteVerification({ NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION: "", NEXT_PUBLIC_NAVER_SITE_VERIFICATION: "n-code" }),
    ).toStrictEqual({ other: { "naver-site-verification": "n-code" } });
    expect(
      siteVerification({ NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION: "g-code", NEXT_PUBLIC_NAVER_SITE_VERIFICATION: "" }),
    ).toStrictEqual({ google: "g-code" });
  });

  it("ignores unrelated env values", () => {
    expect(siteVerification({ NEXT_PUBLIC_SITE_URL: "https://cashpick.kr", NODE_ENV: "production" })).toBeUndefined();
  });

  it("lives in a module tests can import (no server-only import)", () => {
    const source = readFileSync(new URL("./site.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/["']server-only["']/);
  });
});

describe("NAV", () => {
  it("links the video landing (/links) as 영상으로 보기, before search", () => {
    const hrefs = NAV.map((n) => n.href);
    expect(NAV.find((n) => n.href === "/links")?.label).toBe("영상으로 보기");
    expect(hrefs.indexOf("/links")).toBe(hrefs.indexOf("/search") - 1);
  });
});
