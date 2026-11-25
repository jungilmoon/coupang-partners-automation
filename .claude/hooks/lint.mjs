// PostToolUse hook: lint the monorepo after Claude edits a file.
// Exit code 2 feeds the lint errors back to Claude so it fixes them right away.
// Turbo caches per-package results, so unchanged packages are skipped.
import { spawnSync } from "node:child_process";

// shell: true so Windows can resolve pnpm.cmd; a single fixed command string, no user input.
const result = spawnSync("pnpm -s lint --output-logs=errors-only -- --quiet", {
  cwd: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
  encoding: "utf8",
  shell: true,
});

if (result.status !== 0) {
  process.stderr.write(`Lint failed. Fix these errors:\n${result.stdout}\n${result.stderr}`);
  process.exit(2);
}
