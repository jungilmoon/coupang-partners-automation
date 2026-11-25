import { describe, expect, it } from "vitest";
import { authorizationHeader, signedDate } from "./sign";

// Reference signature computed independently with:
// printf '%s' "261126T001500ZGET<path>keyword=tent&limit=10&subId=test-sub" | openssl dgst -sha256 -hmac test-secret
const PATH = "/v2/providers/affiliate_open_api/apis/openapi/v1/products/search";
const EXPECTED_SIGNATURE = "d8b4febc3bb57770bebaddafb4ecf737b4741aff83f39d6e25d4598218f5f139";

describe("signedDate", () => {
  it("formats UTC time as yyMMddTHHmmssZ", () => {
    // 09:15 KST on 2026-11-26 is 00:15 UTC
    expect(signedDate(new Date("2026-11-26T09:15:00+09:00"))).toBe("261126T001500Z");
  });

  it("zero-pads every field", () => {
    expect(signedDate(new Date("2027-01-02T03:04:05Z"))).toBe("270102T030405Z");
  });
});

describe("authorizationHeader", () => {
  const header = authorizationHeader({
    method: "GET",
    path: PATH,
    query: "keyword=tent&limit=10&subId=test-sub",
    accessKey: "test-access",
    secretKey: "test-secret",
    now: new Date("2026-11-26T00:15:00Z"),
  });

  it("matches the CEA HmacSHA256 format and an independently computed signature", () => {
    expect(header).toBe(
      `CEA algorithm=HmacSHA256, access-key=test-access, signed-date=261126T001500Z, signature=${EXPECTED_SIGNATURE}`,
    );
  });

  it("never includes the secret key", () => {
    expect(header).not.toContain("test-secret");
  });

  it("signs the query without a leading '?'", () => {
    const withQuestionMark = authorizationHeader({
      method: "GET",
      path: PATH,
      query: "?keyword=tent&limit=10&subId=test-sub",
      accessKey: "test-access",
      secretKey: "test-secret",
      now: new Date("2026-11-26T00:15:00Z"),
    });
    expect(withQuestionMark).toBe(header);
  });
});
