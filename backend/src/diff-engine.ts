import { createTwoFilesPatch } from "diff";

export function unifiedDiff(
  path: string,
  oldStr: string,
  newStr: string,
): string {
  return createTwoFilesPatch(path, path, oldStr, newStr, "", "");
}

export function applySuggestion(
  fullText: string,
  selectionStart: number,
  selectionEnd: number,
  replacement: string,
): string {
  return (
    fullText.slice(0, selectionStart) +
    replacement +
    fullText.slice(selectionEnd)
  );
}
