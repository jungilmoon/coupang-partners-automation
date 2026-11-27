import { afterEach, describe, expect, it, vi } from "vitest";

// Never talk to the real API in tests.
vi.mock("@anthropic-ai/sdk", () => {
  class Anthropic {
    opts: unknown;
    messages = { create: vi.fn(), parse: vi.fn() };
    beta = { messages: { create: vi.fn(), parse: vi.fn() } };
    constructor(opts?: unknown) {
      this.opts = opts;
    }
  }
  return { default: Anthropic, Anthropic };
});

import { createAnthropicLlm } from "./llm";

describe("createAnthropicLlm", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to the Sonnet 5.5 model", () => {
    expect(createAnthropicLlm({ apiKey: "test-key" }).model).toBe("claude-sonnet-5-5");
  });

  it("uses an explicit model when given", () => {
    expect(createAnthropicLlm({ apiKey: "test-key", model: "claude-opus-5-5" }).model).toBe("claude-opus-5-5");
  });

  it("exposes a complete() function", () => {
    expect(typeof createAnthropicLlm({ apiKey: "test-key" }).complete).toBe("function");
  });

  it("does not make network calls when constructed", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    createAnthropicLlm({ apiKey: "test-key" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
