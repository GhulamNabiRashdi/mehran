// "Fix with AI": the program in the editor has errors. We send the AI the code and our
// compiler's exact errors; it returns a corrected program and one explanation per error.
// Our compiler checks the fix. If errors remain, they go back to the AI (up to 5 attempts).
// The result keeps everything needed for the report: which lines had errors, why,
// what the AI changed, and its own explanation.

import { compileAndRun } from "../compiler/index.ts";
import { formatError, type CompileError } from "../compiler/errors.ts";
import { LANGUAGE_REFERENCE, SINDHI_RULES } from "./reference.ts";
import { keywordStyle } from "../compiler/convert.ts";
import { extractCode, MAX_ATTEMPTS, type Message, type Provider } from "./repair.ts";

export interface Explanation { line: number | null; text: string }

export interface FixAttempt {
  n: number;
  code: string;
  errors: CompileError[]; // errors our compiler still finds in this attempt (empty = fixed)
  explanations: Explanation[];
  feedback?: string;
}

export interface FixResult {
  original: string;
  originalErrors: CompileError[];
  attempts: FixAttempt[];
  fixed?: string; // the first attempt with no errors
  explanations: Explanation[]; // merged from all attempts, keyed by original line
}

/** Errors and runtime crashes our compiler finds in a program (warnings are ignored). */
export function findErrors(code: string): CompileError[] {
  const r = compileAndRun(code);
  const errs = r.errors.filter((e) => e.severity === "error");
  if (r.run?.error) errs.push(r.run.error);
  return errs;
}

const numbered = (code: string) =>
  code.replace(/\n$/, "").split("\n").map((l, i) => `${String(i + 1).padStart(3)} | ${l}`).join("\n");

const FORMAT = `Reply in exactly this format:
\`\`\`mehran
<the complete corrected program, without line numbers>
\`\`\`
FIXES:
- Line <n>: <what was wrong> -> <what you changed>
Write one FIXES line for each error, using the line numbers of the ORIGINAL program.`;

export function fixPrompt(code: string, errors: CompileError[]): string {
  const sindhi = keywordStyle(code) === "sindhi";
  return `${LANGUAGE_REFERENCE}${sindhi ? `\n\n${SINDHI_RULES}\nThis program uses the Roman Sindhi keywords: keep them.` : ""}

This Mehran program has errors. Our Mehran compiler reported:
${errors.map(formatError).join("\n")}

The program, with line numbers:
${numbered(code)}

Fix every error. Keep the program's purpose and change as little as possible.
Top-level code (statements outside functions) is allowed here.

${FORMAT}`;
}

export function parseExplanations(reply: string): Explanation[] {
  const idx = reply.search(/FIXES\s*:/i);
  if (idx < 0) return [];
  const out: Explanation[] = [];
  for (const raw of reply.slice(idx).split("\n").slice(1)) {
    const line = raw.trim().replace(/^[-*•]\s*/, "");
    if (!line || line.startsWith("```")) continue;
    const m = line.match(/^Line\s+(\d+)\s*[:.\-–]\s*(.+)$/i);
    out.push(m ? { line: Number(m[1]), text: m[2].trim() } : { line: null, text: line });
  }
  return out;
}

export interface FixOptions { maxAttempts?: number; onAttempt?: (a: FixAttempt) => void; signal?: AbortSignal }

export async function fixLoop(original: string, provider: Provider, opts: FixOptions = {}): Promise<FixResult> {
  const max = opts.maxAttempts ?? MAX_ATTEMPTS;
  const originalErrors = findErrors(original);
  const system = "You fix programs written in the Mehran programming language, following its reference exactly.";
  const messages: Message[] = [{ role: "user", content: fixPrompt(original, originalErrors) }];
  const result: FixResult = { original, originalErrors, attempts: [], explanations: [] };

  for (let n = 1; n <= max; n++) {
    if (opts.signal?.aborted) break;
    const reply = await provider(messages, system);
    const code = extractCode(reply);
    const errors = findErrors(code);
    const attempt: FixAttempt = { n, code, errors, explanations: parseExplanations(reply) };
    if (errors.length && n < max) {
      attempt.feedback = `Your corrected program still has errors. Our Mehran compiler reported:
${errors.map(formatError).join("\n")}

The line numbers above are for YOUR corrected program. Fix these too.
${FORMAT}`;
      messages.push({ role: "assistant", content: reply }, { role: "user", content: attempt.feedback });
    }
    // Later explanations for the same original line replace earlier ones.
    for (const ex of attempt.explanations) {
      const i = ex.line === null ? -1 : result.explanations.findIndex((x) => x.line === ex.line);
      if (i >= 0) result.explanations[i] = ex; else result.explanations.push(ex);
    }
    result.attempts.push(attempt);
    opts.onAttempt?.(attempt);
    if (!errors.length) { result.fixed = code; break; }
  }
  return result;
}

// ---------- line diff (longest common subsequence) ----------
export type DiffLine =
  | { type: "same"; a: number; b: number; text: string }
  | { type: "del"; a: number; text: string }
  | { type: "add"; b: number; text: string };

export function diffLines(before: string, after: string): DiffLine[] {
  const A = before.replace(/\n$/, "").split("\n");
  const B = after.replace(/\n$/, "").split("\n");
  const n = A.length, m = B.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ type: "same", a: i + 1, b: j + 1, text: A[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) { out.push({ type: "del", a: i + 1, text: A[i] }); i++; }
    else { out.push({ type: "add", b: j + 1, text: B[j] }); j++; }
  }
  while (i < n) { out.push({ type: "del", a: i + 1, text: A[i] }); i++; }
  while (j < m) { out.push({ type: "add", b: j + 1, text: B[j] }); j++; }
  return out;
}

/** For one original line: what it was, and the lines that replaced it (the diff hunk around it). */
export function changeAt(diff: DiffLine[], line: number): { before: string[]; after: string[] } | null {
  const k = diff.findIndex((d) => d.type === "del" && d.a === line);
  if (k < 0) return null;
  let s = k, e = k;
  while (s > 0 && diff[s - 1].type !== "same") s--;
  while (e < diff.length - 1 && diff[e + 1].type !== "same") e++;
  const hunk = diff.slice(s, e + 1);
  const dels = hunk.filter((d) => d.type === "del");
  const adds = hunk.filter((d) => d.type === "add");
  // Same number of lines removed and added: each old line was rewritten as one new line.
  if (dels.length === adds.length) {
    const i = dels.findIndex((d) => d.a === line);
    return { before: [dels[i].text], after: [adds[i].text] };
  }
  return { before: dels.map((d) => d.text), after: adds.map((d) => d.text) };
}
