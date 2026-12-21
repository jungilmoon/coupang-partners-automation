"use client";

import { useTransition } from "react";
import { deleteTopicKeywordAction } from "../../actions";

/** Asks before deleting: a deleted keyword is gone (turning it off keeps it). */
export function DeleteKeywordButton({ id, keyword }: { id: number; keyword: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn"
      disabled={pending}
      onClick={() => {
        if (!window.confirm(`"${keyword}" 키워드를 지울까요? 잠시 쉬게 하려면 "끄기"를 쓰세요.`)) return;
        start(async () => {
          await deleteTopicKeywordAction(id);
        });
      }}
    >
      {pending ? "지우는 중…" : "삭제"}
    </button>
  );
}
