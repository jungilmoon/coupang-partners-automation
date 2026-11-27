import { hasDisclosure } from "../disclosure";
import { result, type CheckResult } from "./types";

export function checkDisclosure(bodyText: string): CheckResult {
  return result(
    "disclosure",
    "대가성 문구",
    hasDisclosure(bodyText) ? [] : ["본문 맨 위에 대가성 문구가 없습니다."],
  );
}
