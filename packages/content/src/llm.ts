// LLM boundary. generateDraft depends only on LlmClient, so tests use a fake and never hit the network.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

export const DEFAULT_MODEL = "claude-sonnet-5-5";

export interface LlmClient {
  readonly model: string;
  /** Returns the model's JSON output (unvalidated; callers validate with the same schema). */
  complete(req: { system: string; user: string; schema: z.ZodType }): Promise<unknown>;
}

export class LlmRefusalError extends Error {
  constructor(readonly category: string | null) {
    super(`LLM declined the request (category: ${category ?? "unknown"})`);
    this.name = "LlmRefusalError";
  }
}

export class LlmOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmOutputError";
  }
}

/**
 * Anthropic client with structured JSON output. The API key is read by the SDK from
 * ANTHROPIC_API_KEY unless given; it is never logged or included in errors here.
 */
export function createAnthropicLlm(opts: { apiKey?: string; model?: string } = {}): LlmClient {
  const model = opts.model ?? DEFAULT_MODEL;
  const client = new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
  return {
    model,
    async complete({ system, user, schema }) {
      const stream = client.messages.stream({
        model,
        max_tokens: 32_000,
        system,
        messages: [{ role: "user", content: user }],
        output_config: { effort: "medium", format: zodOutputFormat(schema) },
      });
      const message = await stream.finalMessage();
      if (message.stop_reason === "refusal") {
        throw new LlmRefusalError(message.stop_details?.category ?? null);
      }
      if (message.stop_reason === "max_tokens") {
        throw new LlmOutputError("LLM output was cut off (max_tokens)");
      }
      const text = message.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new LlmOutputError("LLM output is not valid JSON");
      }
    },
  };
}
