// Rewrites a program's keywords into English or Roman Sindhi. It works on tokens,
// not text search, so strings, comments and variable names are never touched:
// a variable called "nata_count" or the string "if you like" stay as they are.

import { lex, TO_SINDHI } from "./lexer.ts";

export type KeywordLanguage = "english" | "sindhi";

export function convertKeywords(src: string, to: KeywordLanguage): string {
  const { tokens } = lex(src);
  const lineStart = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") lineStart.push(i + 1);

  const edits: { at: number; len: number; text: string }[] = [];
  for (const t of tokens) {
    if (t.type !== "keyword" && t.type !== "ident") continue;
    const at = lineStart[t.line - 1] + t.col - 1;
    if (to === "english" && t.raw) edits.push({ at, len: t.raw.length, text: t.value });
    if (to === "sindhi" && !t.raw && t.value in TO_SINDHI && (t.type === "keyword" || t.value === "print"))
      edits.push({ at, len: t.value.length, text: TO_SINDHI[t.value] });
  }
  let out = src;
  for (const e of edits.reverse()) out = out.slice(0, e.at) + e.text + out.slice(e.at + e.len);
  return out;
}

/** Which keyword language a program mostly uses (for labels and the AI check). */
export function englishKeywordsIn(src: string): { word: string; line: number; col: number }[] {
  return lex(src).tokens
    .filter((t) => !t.raw && ((t.type === "keyword" && t.value in TO_SINDHI) || (t.type === "ident" && t.value === "print")))
    .map((t) => ({ word: t.value, line: t.line, col: t.col }));
}

/** Which keyword style a program mostly uses. */
export function keywordStyle(src: string): KeywordLanguage {
  const tokens = lex(src).tokens;
  const sindhi = tokens.filter((t) => t.raw).length;
  return sindhi > englishKeywordsIn(src).length ? "sindhi" : "english";
}

/** Rewrites only the ```code blocks``` of an AI reply into Sindhi keywords. */
export function sindhiReply(reply: string): string {
  return reply.replace(/```([a-zA-Z]*)[ \t]*\r?\n([\s\S]*?)```/g, (_m, lang: string, code: string) => "```" + lang + "\n" + convertKeywords(code, "sindhi") + "```");
}
