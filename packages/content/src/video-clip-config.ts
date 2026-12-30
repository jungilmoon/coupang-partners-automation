// Plan B of the ad videos: which paid video API is connected. Off unless BOTH settings are there, so a
// key kept for something else (GEMINI_API_KEY for the references) never turns a paid feature on.
/** The video APIs this code has a client for (packages/video/src/ad/clip.ts). */
export const AD_CLIP_PROVIDERS = Object.freeze({ "gemini-omni": "Gemini Omni" });
export type AdClipProvider = keyof typeof AD_CLIP_PROVIDERS;

export function adClipConfig(env: Record<string, string | undefined>): { provider: AdClipProvider; key: string } | null {
  const provider = env.AD_CLIP_PROVIDER?.trim() ?? "";
  const key = env.AD_CLIP_API_KEY?.trim();
  return key && Object.hasOwn(AD_CLIP_PROVIDERS, provider) ? { provider: provider as AdClipProvider, key } : null;
}
