import { RENDER_FPS, RENDER_HEIGHT, RENDER_WIDTH } from "@repo/content/browser";
import { Composition } from "remotion";
import { CashPickOg, OG_HEIGHT, OG_WIDTH } from "./CashPickOg";
import { CashPickShort, type ShortProps } from "./CashPickShort";
import { SAMPLE_PROPS } from "./sample";

export const COMPOSITION_ID = "CashPickShort";
/** The 1200×630 share image (a single frame). */
export const OG_COMPOSITION_ID = "CashPickOg";

export function Root() {
  return (
    <>
      <Composition
        id={COMPOSITION_ID}
        component={CashPickShort}
        fps={RENDER_FPS}
        width={RENDER_WIDTH}
        height={RENDER_HEIGHT}
        durationInFrames={SAMPLE_PROPS.durationInFrames}
        defaultProps={SAMPLE_PROPS as ShortProps}
        calculateMetadata={({ props }) => ({ durationInFrames: props.durationInFrames })}
      />
      <Composition
        id={OG_COMPOSITION_ID}
        component={CashPickOg}
        fps={RENDER_FPS}
        width={OG_WIDTH}
        height={OG_HEIGHT}
        durationInFrames={1}
        defaultProps={SAMPLE_PROPS as ShortProps}
      />
    </>
  );
}
