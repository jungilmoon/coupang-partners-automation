// Studio preview data (silent): the 9TJ render input as buildRenderProps produced it on 2026-12-18.
// Static JSON so the browser bundle never runs Node-only code.
import type { ShortProps } from "./CashPickShort";
import sample from "./sample.json";

export const SAMPLE_PROPS: ShortProps = { ...(sample as Omit<ShortProps, "audioSrc">), audioSrc: "" };
