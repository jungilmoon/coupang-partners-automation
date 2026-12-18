// GitHub Actions entry (render.yml): pnpm --filter @repo/render ci-render -- --code K7P --render-id <uuid>
// Secrets come from the environment: R2_*, RENDER_CALLBACK_URL, RENDER_CALLBACK_SECRET.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { redact, runCiRender } from "./ci-core";
import { renderShort } from "./render";

const { values } = parseArgs({ options: { code: { type: "string" }, "render-id": { type: "string" } } });
if (!values.code || !values["render-id"]) {
  console.error("usage: ci-render --code K7P --render-id <id>");
  process.exit(2);
}
try {
  const r = await runCiRender({
    code: values.code,
    renderId: values["render-id"],
    env: process.env,
    workDir: mkdtempSync(join(tmpdir(), "cashpick-ci-")),
    render: renderShort,
  });
  console.log(`rendered ${values.code}: ${r.durationSec}s`);
} catch (e) {
  console.error(`render failed: ${redact(e instanceof Error ? e.message : String(e), process.env)}`);
  process.exit(1);
}
