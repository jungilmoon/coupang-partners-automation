// Finds your Telegram chat id and sends a test alert.
//   Server: docker compose ... run --rm worker telegram-check
//   Local:  pnpm --filter @repo/alerts telegram:check   (reads the root .env.local)
// Prints chat ids only; never prints the bot token.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createAlerter } from "../index";

const rootEnv = fileURLToPath(new URL("../../../../.env.local", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
if (!token) {
  console.error("TELEGRAM_BOT_TOKEN이 없습니다. @BotFather에서 받은 토큰을 설정 파일에 넣으세요.");
  process.exit(1);
}

const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
if (!res.ok) {
  console.error(`텔레그램 응답 오류: HTTP ${res.status}. 토큰이 맞는지 확인하세요.`);
  process.exit(1);
}
const data = (await res.json()) as { result?: { message?: { chat?: { id: number; type: string; first_name?: string; title?: string } } }[] };
const chats = new Map<number, string>();
for (const u of data.result ?? []) {
  const c = u.message?.chat;
  if (c) chats.set(c.id, `${c.type} ${c.first_name ?? c.title ?? ""}`.trim());
}
if (chats.size === 0) {
  console.log("받은 메시지가 없습니다. 텔레그램에서 봇에게 아무 메시지나 보낸 뒤 다시 실행하세요.");
} else {
  console.log("봇에게 메시지를 보낸 대화(chat id):");
  for (const [id, label] of chats) console.log(`  ${id}  (${label})`);
  console.log("이 숫자를 TELEGRAM_CHAT_ID에 넣으세요.");
}

if (process.env.TELEGRAM_CHAT_ID?.trim()) {
  const ok = await createAlerter({ env: process.env, fetch }).notify({
    title: "시험 알림",
    detail: "오류 알림이 제대로 연결됐습니다.",
    key: `test-${Date.now()}`,
  });
  console.log(ok ? "시험 알림을 보냈습니다. 텔레그램을 확인하세요." : "시험 알림 전송에 실패했습니다. chat id를 확인하세요.");
  if (!ok) process.exit(1);
}
