// Step 7: the worker cannot call updateTag, so after publishing it POSTs here with a shared secret.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { revalidateTag, updateTag } = vi.hoisted(() => ({ revalidateTag: vi.fn(), updateTag: vi.fn() }));
vi.mock("next/cache", () => ({ revalidateTag, updateTag }));

import { POST } from "./route";

const SECRET = "test-revalidate-secret-value";

function request(headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/revalidate", { method: "POST", headers });
}

describe("POST /api/revalidate", () => {
  beforeEach(() => {
    revalidateTag.mockClear();
    updateTag.mockClear();
    vi.stubEnv("REVALIDATE_SECRET", SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("revalidates the public-site tag immediately when the secret matches", async () => {
    const res = await POST(request({ "x-revalidate-secret": SECRET }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revalidated: true });
    expect(revalidateTag).toHaveBeenCalledTimes(1);
    expect(revalidateTag).toHaveBeenCalledWith("public-site", { expire: 0 });
  });

  it("returns 401 and revalidates nothing without the secret header", async () => {
    const res = await POST(request());
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("returns 401 and revalidates nothing for a wrong secret", async () => {
    const res = await POST(request({ "x-revalidate-secret": "wrong" }));
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("returns 401 for a secret that only shares a prefix", async () => {
    const res = await POST(request({ "x-revalidate-secret": `${SECRET}x` }));
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("does not accept the secret as a query parameter", async () => {
    const res = await POST(
      new Request(`http://localhost:3000/api/revalidate?secret=${SECRET}`, { method: "POST" }),
    );
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("returns 503 when REVALIDATE_SECRET is not configured, even with a header", async () => {
    vi.stubEnv("REVALIDATE_SECRET", undefined);
    const res = await POST(request({ "x-revalidate-secret": SECRET }));
    expect(res.status).toBe(503);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("returns 503 when REVALIDATE_SECRET is empty (an empty header must not match)", async () => {
    vi.stubEnv("REVALIDATE_SECRET", "");
    const res = await POST(request({ "x-revalidate-secret": "" }));
    expect(res.status).toBe(503);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("never echoes the secret in the response", async () => {
    const res = await POST(request({ "x-revalidate-secret": "wrong" }));
    expect(await res.text()).not.toContain(SECRET);
  });
});
