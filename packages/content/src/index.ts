// @repo/content: prompts, draft generation, automatic checks (step 4)
export { DISCLOSURE_TEXT, hasDisclosure } from "./disclosure";
export { GuideDraftSchema, type GuideDraft } from "./draft-schema";
export type { DraftInput, DraftProductInput } from "./types";
export { DEFAULT_MODEL, LlmOutputError, LlmRefusalError, createAnthropicLlm, type LlmClient } from "./llm";
export { DraftValidationError, buildUserMessage, generateDraft, validateDraft } from "./generate-draft";
export { priceLabel, renderDraftText } from "./render";
export { collectText, formatWon, similarity } from "./text";
export * from "./checks";
export {
  createPromptVersion,
  getActivePrompt,
  kstDate,
  loadDraftInput,
  loadExistingPostTexts,
  saveDraft,
  type ContentDb,
  type PostType,
} from "./db";
