// The web app must not import worker-only or GitHub-Actions-only packages (CLAUDE.md): checked by
// linting one line with the real eslint config.
import { ESLint } from "eslint";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const cwd = fileURLToPath(new URL("../..", import.meta.url));

async function lintImport(spec: string, code = `import * as m from "${spec}";\nexport default m;\n`) {
  const eslint = new ESLint({ cwd });
  const [result] = await eslint.lintText(code, { filePath: `${cwd}/src/lib/__probe__.ts` });
  return result!.messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => m.message);
}

describe("web import rules", () => {
  it.each(["@repo/coupang", "@repo/video", "@repo/render", "@repo/render/src/render"])("forbids %s", async (spec) => {
    expect((await lintImport(spec)).length).toBeGreaterThan(0);
  }, 60_000);

  it("allows the DB-only content helpers", async () => {
    expect(await lintImport("@repo/content", `import { listCategories } from "@repo/content";
export default listCategories;
`)).toEqual([]);
  }, 60_000);
});
