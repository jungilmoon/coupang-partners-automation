// Step 13-3: which keys a social job needs. R2 and the token key always; Google only for YouTube.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSocialClients } from "./clients";

const R2 = { R2_ACCOUNT_ID: "a".repeat(32), R2_ACCESS_KEY_ID: "id", R2_SECRET_ACCESS_KEY: "secret", R2_BUCKET: "b" };
const KEY = randomBytes(32).toString("base64");

describe("createSocialClients", () => {
  it("in production needs R2 and the token key", () => {
    expect(() => createSocialClients({ NODE_ENV: "production", SOCIAL_TOKEN_KEY: KEY })).toThrow(/R2/);
    expect(() => createSocialClients({ NODE_ENV: "production", ...R2 })).toThrow(/SOCIAL_TOKEN_KEY/);
  });

  it("builds Threads and Instagram clients without the Google keys, and asks for them only for YouTube", () => {
    const c = createSocialClients({ NODE_ENV: "production", ...R2, SOCIAL_TOKEN_KEY: KEY });
    expect(c.threads("t", "1")).toBeTruthy();
    expect(c.instagram("t", "1")).toBeTruthy();
    expect(c.presign("videos/AAA/video.mp4")).toMatch(/^https:\/\//);
    expect(() => c.youtube("1//r")).toThrow(/GOOGLE_OAUTH_CLIENT_ID/);
    const withGoogle = createSocialClients({ NODE_ENV: "production", ...R2, SOCIAL_TOKEN_KEY: KEY, GOOGLE_OAUTH_CLIENT_ID: "c", GOOGLE_OAUTH_CLIENT_SECRET: "s" });
    expect(withGoogle.youtube("1//r")).toBeTruthy();
  });
});
