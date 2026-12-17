import { RENDER_FPS, RENDER_HEIGHT, RENDER_WIDTH } from "@repo/content/browser";
import { Composition } from "remotion";
import { CashPickShort, type ShortProps } from "./CashPickShort";
import { SAMPLE_PROPS } from "./sample";

export const COMPOSITION_ID = "CashPickShort";

export function Root() {
  return (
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
  );
}
