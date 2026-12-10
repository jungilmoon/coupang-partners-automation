// UserPromptSubmit hook: every turn, remind Claude that all user-facing text must be Korean.
// The user asked three times; a memory note alone did not stop replies drifting into English.
const reminder =
  "[언어 규칙] 사용자에게 보내는 모든 글(답변, 진행 메모, 도구 사이의 짧은 한 줄, 결과 보고, 계획, 질문)은 반드시 한국어로 씁니다. " +
  "대화 기록이 요약된 직후와 스크린샷에 답할 때도 마찬가지입니다. 코드, 커밋 메시지, PR 본문만 영어입니다.";
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: reminder } }));
