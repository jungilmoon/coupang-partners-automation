// Server error alerts (step 9): sends uncaught server errors to Telegram.
// Disabled when TELEGRAM_* is not set (local dev). Messages never include secrets.
import { createAlerter } from "@repo/alerts";
import type { Instrumentation } from "next";

let alerter: ReturnType<typeof createAlerter> | undefined;

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  alerter ??= createAlerter({ env: process.env, fetch });
  const message = err instanceof Error ? err.message : String(err);
  const digest = typeof err === "object" && err !== null && "digest" in err ? String(err.digest) : undefined;
  // Path only (no query string): never forward what a visitor typed.
  const path = request.path.split("?")[0];
  await alerter.notify({
    title: `사이트 오류: ${request.method} ${path}`,
    detail: `${message}${digest ? `\n(digest ${digest})` : ""}\n종류: ${context.routeType} ${context.routePath}`,
    key: `web-error:${context.routePath}:${message.slice(0, 80)}`,
  });
};
