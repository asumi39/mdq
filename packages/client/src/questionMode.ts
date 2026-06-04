import type { QuestionType } from "@mdq/shared";

export function getQuestionModeText(questionType: QuestionType, allowsMultiple: boolean): string {
  if (questionType === "poll") {
    return allowsMultiple
      ? "投票题。可选择多个选项，不计入成绩。"
      : "投票题。请选择一个选项，不计入成绩。";
  }

  if (questionType === "open_response") {
    return "开放作答题。提交一段文字回答，不计入成绩。";
  }

  return allowsMultiple
    ? "可选择多个答案"
    : "只能选择一个答案";
}

export function getRevealActionLabel(questionType: QuestionType): string {
  if (questionType === "poll") {
    return "显示投票结果";
  }
  if (questionType === "open_response") {
    return "展示作答";
  }
  return "公布答案";
}
