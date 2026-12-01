// The AI repair loop. The AI writes Mehran code; OUR compiler and test runner decide
// whether it passes. If not, the exact errors go back to the AI, up to 5 attempts.

import { compileAndRun, type CompileAndRunResult } from "../compiler/index.ts";
import { formatError, type CompileError } from "../compiler/errors.ts";
import { LANGUAGE_REFERENCE, OUTPUT_RULES, PROGRAM_RULES, SINDHI_RULES } from "./reference.ts";
import { convertKeywords, englishKeywordsIn, type KeywordLanguage } from "../compiler/convert.ts";
import { TO_SINDHI } from "../compiler/lexer.ts";
import type { Task, TestCase } from "./tasks.ts";

export interface Message { role: "user" | "assistant"; content: string }

/** Anything that can answer a conversation: Claude in the page, an API key, or a recording. */
export type Provider = (messages: Message[], system: string) => Promise<string>;

export type AttemptStatus = "lexer" | "parser" | "semantic" | "runtime" | "keywords" | "test" | "passed";

export interface TestResult { call: string; expected: string; actual: string; passed: boolean; error?: string }

export interface Attempt {
  n: number;
  code: string;
  status: AttemptStatus;
  errors: CompileError[];
  tests: TestResult[];
  compiled?: CompileAndRunResult; // the AI's code compiled on its own, for the phase views
  feedback?: string; // what we sent back to the AI after this attempt
}

export const MAX_ATTEMPTS = 5;

/** Takes the code out of the model's reply (inside ``` fences if there are any). */
export function extractCode(reply: string): string {
  // [ \t]* (not \s*) before the newline keeps this linear: \s* would also eat newlines
  // and make a long run of them quadratic.
  const fence = reply.match(/```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)```/);
  return (fence ? fence[1] : reply).replace(/\s+$/, "") + "\n";
}

/** Compiles the AI's code, then runs every test call against it.
 *  With no tests it is a whole program: it must compile, run without crashing and print something. */
export function judge(code: string, tests: TestCase[], keywords: KeywordLanguage = "english", requireDemo = false): Omit<Attempt, "n" | "feedback"> {
  const compiled = compileAndRun(code);
  const errors = compiled.errors.filter((e) => e.severity === "error");
  if (errors.length) {
    return { code, status: errors[0].phase as AttemptStatus, errors, tests: [], compiled };
  }
  // A Sindhi task: English keywords compile too, so we check the AI really used the Sindhi ones.
  if (keywords === "sindhi") {
    const english = englishKeywordsIn(code);
    if (english.length) {
      const errs: CompileError[] = english.slice(0, 10).map((w) => ({ phase: "keywords", line: w.line, col: w.col, severity: "error",
        message: `use the Sindhi keyword '${TO_SINDHI[w.word]}' instead of '${w.word}'` }));
      return { code, status: "keywords", errors: errs, tests: [], compiled };
    }
  }
  if (compiled.run?.error) {
    return { code, status: "runtime", errors: [compiled.run.error], tests: [], compiled };
  }
  if (tests.length === 0) {
    if (compiled.run && compiled.run.output.length > 0) return { code, status: "passed", errors: [], tests: [], compiled };
    const err: CompileError = { phase: "test", line: 0, col: 0, severity: "error",
      message: "the program ran but printed nothing; print the result so it can be seen" };
    return { code, status: "test", errors: [err], tests: [], compiled };
  }
  // The AI's own demo (top-level prints) runs first; each test's output is what comes after it.
  const demo = compiled.run?.output ?? [];
  const results: TestResult[] = tests.map((t) => {
    const r = compileAndRun(code + "\n" + t.call + "\n");
    const errs = r.errors.filter((e) => e.severity === "error");
    if (r.run?.error) errs.push(r.run.error);
    if (errs.length) {
      return { call: t.call, expected: t.expected, actual: "", passed: false, error: errs.map(formatError).join("; ") };
    }
    const actual = (r.run?.output ?? []).slice(demo.length).join("\n");
    return { call: t.call, expected: t.expected, actual, passed: actual === t.expected };
  });
  const failed = results.filter((t) => !t.passed);
  if (failed.length === 0) {
    if (requireDemo && demo.length === 0) {
      const err: CompileError = { phase: "test", line: 0, col: 0, severity: "error",
        message: "every test passed, but there is no demo: under a '// demo' comment, call your function with example inputs and print the results" };
      return { code, status: "test", errors: [err], tests: results, compiled };
    }
    return { code, status: "passed", errors: [], tests: results, compiled };
  }
  const errors2: CompileError[] = failed.map((t) => ({
    phase: "test", line: 0, col: 0, severity: "error",
    message: t.error
      ? `test ${t.call} failed: ${t.error}`
      : `test ${t.call} expected output ${t.expected} but got ${t.actual === "" ? "nothing" : t.actual}`,
  }));
  return { code, status: "test", errors: errors2, tests: results, compiled };
}

export type FeedbackStyle = "detailed" | "short";

export function firstPrompt(task: Task, keywords: KeywordLanguage = "english"): string {
  const reference = keywords === "sindhi" ? `${LANGUAGE_REFERENCE}\n\n${SINDHI_RULES}` : LANGUAGE_REFERENCE;
  if (task.tests.length === 0) {
    return `${reference}

TASK: ${task.prompt}

There are no separate tests: we compile your program, run it, and check that it runs without errors and prints its result.

${PROGRAM_RULES}`;
  }
  const tests = task.tests.map((t) => `${keywords === "sindhi" ? convertKeywords(t.call, "sindhi") : t.call}   // should print ${t.expected.split("\n").join(", then ")}`).join("\n");
  return `${reference}

TASK: ${task.prompt}

We will test your function with calls like:
${tests}

Solve the TASK above. The tests call your functions by name, so use exactly those names.

${OUTPUT_RULES}`;
}

// "detailed" sends our compiler's full messages. "short" only says where it failed,
// so the evaluation can measure how much good error messages help the AI.
export function feedbackPrompt(a: Omit<Attempt, "n" | "feedback">, repeated: boolean, style: FeedbackStyle = "detailed", program = false): string {
  const rules = program ? PROGRAM_RULES : OUTPUT_RULES;
  if (style === "short") {
    const e = a.errors[0];
    const where = a.status === "test" ? "A test failed." : a.status === "keywords" ? "You used English keywords; use the Roman Sindhi ones." : `There is a ${a.status} error${e && e.line > 0 ? ` on line ${e.line}` : ""}.`;
    return `${where}\n\nFix the code. ${rules}`;
  }
  const lines = a.errors.map(formatError).join("\n");
  const head = a.status === "test"
    ? (program ? "Your program compiled, but:" : "Your code compiled and ran, but it did not pass our tests:")
    : a.status === "runtime"
      ? "Your code compiled, but it crashed while running:"
      : a.status === "keywords"
        ? "Your code compiled, but this task must use the Roman Sindhi keywords, not English ones:"
        : "Your code did not compile. Our Mehran compiler reported:";
  const again = repeated
    ? "\nYou made the same mistake as last time. Read the Mehran rules in the first message again before you answer."
    : "";
  const keep = a.status === "test" && !program
    ? "\nKeep solving the TASK from the first message. Do not change what the code does just to match a test."
    : "";
  return `${head}\n${lines}${again}${keep}\n\nFix the code. ${rules}`;
}

export interface LoopOptions {
  maxAttempts?: number;
  feedback?: FeedbackStyle;
  keywords?: KeywordLanguage;
  requireDemo?: boolean; // the AI Coder asks for a demo under the functions; the evaluation does not count it
  onAttempt?: (a: Attempt) => void;
  signal?: AbortSignal;
}

export async function repairLoop(task: Task, provider: Provider, opts: LoopOptions = {}): Promise<Attempt[]> {
  const max = opts.maxAttempts ?? MAX_ATTEMPTS;
  const system = "You write code in the Mehran programming language exactly as its reference describes. You reply with code only.";
  const messages: Message[] = [{ role: "user", content: firstPrompt(task, opts.keywords) }];
  const attempts: Attempt[] = [];

  for (let n = 1; n <= max; n++) {
    if (opts.signal?.aborted) break;
    const reply = await provider(messages, system);
    const code = extractCode(reply);
    const verdict = judge(code, task.tests, opts.keywords, opts.requireDemo);
    const attempt: Attempt = { n, ...verdict };
    const prev = attempts[attempts.length - 1];
    const repeated = !!prev && prev.errors[0]?.message === verdict.errors[0]?.message;
    if (verdict.status !== "passed" && n < max) {
      attempt.feedback = feedbackPrompt(verdict, repeated, opts.feedback, task.tests.length === 0);
      messages.push({ role: "assistant", content: reply }, { role: "user", content: attempt.feedback });
    }
    attempts.push(attempt);
    opts.onAttempt?.(attempt);
    if (verdict.status === "passed") break;
  }
  return attempts;
}
