// The ready-made scripts must pass every rule for any product: they are what is left when all else fails.
import { AD_BACKUP_MODEL, similarity, type VideoScriptInput } from "@repo/content";
import { describe, expect, it } from "vitest";
import { AD_BACKUP_STORIES, backupAdScript } from "./ad-backup";

const input = (name: string): VideoScriptInput => ({ post: { id: 1, title: "고르는 법", summary: "", criteria: [] }, products: [{ productId: 7, name, isRocket: false }], references: [] });
const said = (s: { scenes: { narration: string }[] }) => s.scenes.map((x) => x.narration).join(" ");

describe("backupAdScript", () => {
  it("every story passes the checks, and each is used in turn rather than twice", () => {
    const recent: string[] = [];
    const hooks = new Set<string>();
    for (let i = 0; i < AD_BACKUP_STORIES.length; i++) {
      const { script, model } = backupAdScript({ input: input("필립스 보풀제거기"), productId: 7, name: "필립스 보풀제거기", recent });
      expect(model).toBe(AD_BACKUP_MODEL);
      expect(script.scenes).toHaveLength(7);
      expect(script.ad?.shots).toHaveLength(6);
      expect(script.scenes[5]).toMatchObject({ kind: "product", productId: 7, caption: "필립스 보풀제거기" });
      // QA fails a video half like another one of the last 30 days.
      for (const r of recent) expect(similarity(said(script), r)).toBeLessThan(0.5);
      hooks.add(script.hook);
      recent.push(said(script));
    }
    expect(hooks.size).toBe(AD_BACKUP_STORIES.length);
  });

  it.each(["무조건 최저가 9,900원 수세미", "최고급 100% 치료 효과 크림", "EZn이지엔 플러스 롤링 20cm", "A", "사용 중 후기 반값 특가 세일 컵"])("always gives a script, whatever the name: %s", (name) => {
    expect(backupAdScript({ input: input(name), productId: 7, name: name.slice(0, 24) }).script.scenes).toHaveLength(7);
  });
});
