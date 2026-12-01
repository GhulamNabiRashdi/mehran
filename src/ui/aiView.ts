// The "AI Coder" tab: pick or write a task, the AI writes Mehran code, our compiler
// judges each attempt, and the timeline shows every mistake and fix.

import { formatError } from "../compiler/errors.ts";
import { MAX_ATTEMPTS, repairLoop, type Attempt, type FeedbackStyle, type Provider } from "../ai/repair.ts";
import { sindhiReply, type KeywordLanguage } from "../compiler/convert.ts";
import { DEMO_TASK, TASKS, type Task, type TestCase } from "../ai/tasks.ts";
import { diffLines } from "../ai/fixer.ts";
import { clear, h } from "./dom.ts";
import { diffView } from "./fixView.ts";
import { providerFor, settings, settingsPanel } from "./settings.ts";

export const STATUS_LABEL: Record<Attempt["status"], string> = {
  lexer: "Lexer error", parser: "Syntax error", semantic: "Type / semantic error",
  runtime: "Runtime error", keywords: "Used English keywords", test: "Test failed", passed: "Passed all tests",
};

export function keywordPicker(): HTMLSelectElement {
  return h("select", { "aria-label": "Keywords the AI must use" },
    h("option", { value: "english" }, "English (if, let, while)"),
    h("option", { value: "sindhi" }, "Roman Sindhi (jekadahen, rakhes, jestain)")) as HTMLSelectElement;
}

/** Recorded demo replies were saved in English; in Sindhi mode we rewrite them, so the demo still works offline. */
export function withKeywords(provider: Provider, keywords: KeywordLanguage): Provider {
  if (keywords !== "sindhi" || settings.mode !== "recorded") return provider;
  return async (messages, system) => {
    return sindhiReply(await provider(messages, system));
  };
}

export function createAiView(openInCompiler: (code: string, title: string) => void): HTMLElement {
  const allTasks = [DEMO_TASK, ...TASKS];
  const taskSelect = h("select", { "aria-label": "Task" },
    ...allTasks.map((t) => h("option", { value: t.id }, `${t.title}${t.id === "maxof" ? "" : ` (${t.level})`}`)),
    h("option", { value: "custom" }, "Write your own task...")) as HTMLSelectElement;
  const prompt = h("textarea", { class: "task-text", rows: "3", "aria-label": "Task description" }) as HTMLTextAreaElement;
  const tests = h("textarea", { class: "task-tests mono", rows: "3", spellcheck: "false", "aria-label": "Tests" }) as HTMLTextAreaElement;
  const feedbackSelect = h("select", { "aria-label": "Error messages sent to the AI" },
    h("option", { value: "detailed" }, "Detailed (full compiler messages)"),
    h("option", { value: "short" }, "Short (only phase and line)")) as HTMLSelectElement;
  const keywordSelect = keywordPicker();
  const goBtn = h("button", { class: "primary" }, "Generate with AI");
  const stopBtn = h("button", { disabled: true }, "Stop");
  const status = h("div", { class: "status-line" });
  const timeline = h("div", { class: "timeline" },
    h("div", { class: "empty" },
      h("strong", {}, "No attempts yet."),
      h("p", { class: "muted" }, "Pick a task and click Generate. Each attempt the AI makes appears here, with the exact errors our compiler found and the message sent back to the AI.")));
  let controller: AbortController | null = null;
  let warned = "";
  prompt.placeholder = "For example: print \"Hello\" 10 times, or: write a function square(n: int) -> int";
  tests.placeholder = "Optional. Leave empty to only check that the program compiles, runs and prints.\nExample: print(square(4)) => 16";

  const fillTask = () => {
    const t = allTasks.find((x) => x.id === taskSelect.value);
    if (t) {
      prompt.value = t.prompt;
      tests.value = t.tests.map((x) => `${x.call} => ${x.expected.replace(/\n/g, "\\n")}`).join("\n");
    } else {
      // Your own task starts empty, so old tests can never judge a new task.
      prompt.value = "";
      tests.value = "";
    }
    warned = "";
  };
  taskSelect.addEventListener("change", fillTask);
  fillTask();

  function parseTests(): TestCase[] {
    return tests.value.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
      const i = l.lastIndexOf("=>");
      if (i < 0) throw new Error(`Each test line needs '=>': ${l}`);
      return { call: l.slice(0, i).trim(), expected: l.slice(i + 2).trim().replace(/\\n/g, "\n") };
    });
  }

  async function go() {
    let task: Task;
    try {
      const base = allTasks.find((x) => x.id === taskSelect.value);
      task = { id: base?.id ?? "custom", level: base?.level ?? "easy", title: base?.title ?? "Custom task", prompt: prompt.value.trim(), tests: parseTests(), solution: "" };
      if (!task.prompt) throw new Error("Describe what the AI should write.");
      const missing = testedNames(task.tests).filter((n) => !task.prompt.includes(n));
      const key = task.prompt + "\u0000" + tests.value;
      if (missing.length && warned !== key) {
        warned = key;
        throw new Error(`Check your tests: they call ${missing.map((n) => n + "()").join(", ")}, but the task never mentions ${missing.length === 1 ? "it" : "them"}. Fix the tests or clear them, or click Generate again to run anyway.`);
      }
    } catch (e) {
      status.textContent = (e as Error).message;
      status.className = "status-line bad";
      return;
    }
    controller = new AbortController();
    goBtn.toggleAttribute("disabled", true);
    stopBtn.toggleAttribute("disabled", false);
    clear(timeline);
    let prevCode: string | undefined;
    status.className = "status-line";
    status.textContent = "Asking the AI for attempt 1...";
    try {
      const keywords = keywordSelect.value as KeywordLanguage;
      const provider = withKeywords(await providerFor(task.id), keywords);
      const attempts = await repairLoop(task, provider, {
        signal: controller.signal,
        feedback: feedbackSelect.value as FeedbackStyle,
        keywords,
        requireDemo: true,
        onAttempt: (a) => {
          timeline.querySelector(".empty")?.remove();
          timeline.append(attemptCard(a, task, openInCompiler, prevCode));
          prevCode = a.code;
          if (a.status !== "passed" && a.n < MAX_ATTEMPTS) status.textContent = `Attempt ${a.n}: ${STATUS_LABEL[a.status].toLowerCase()}. Sending our compiler's errors back; asking for attempt ${a.n + 1}...`;
        },
      });
      const lastA = attempts[attempts.length - 1];
      if (lastA?.status === "passed") {
        status.textContent = lastA.n === 1
          ? (task.tests.length
            ? "Passed on the first attempt. Every test passed and our compiler found no errors."
            : "Passed on the first attempt. It compiled and ran, and our compiler found no errors.")
          : `Passed on attempt ${lastA.n} of ${MAX_ATTEMPTS}. Our compiler caught ${lastA.n - 1} broken version${lastA.n - 1 === 1 ? "" : "s"} first.`;
        status.className = "status-line good";
      } else if (controller.signal.aborted) {
        status.textContent = "Stopped.";
      } else {
        status.textContent = `Did not pass within ${MAX_ATTEMPTS} attempts.`;
        status.className = "status-line bad";
      }
    } catch (e) {
      status.textContent = `Could not reach the AI: ${(e as Error).message}`;
      status.className = "status-line bad";
    } finally {
      goBtn.toggleAttribute("disabled", false);
      stopBtn.toggleAttribute("disabled", true);
    }
  }
  goBtn.addEventListener("click", go);
  stopBtn.addEventListener("click", () => controller?.abort());

  const note = h("p", { class: "muted small" });
  const updateNote = () => {
    note.textContent = settings.mode === "recorded"
      ? "Recorded demo: the replies were saved in advance, but every check below is done live by our compiler."
      : "Every attempt is checked live by our compiler and test runner; the AI never judges its own code.";
  };
  settings.listeners.add(updateNote);
  updateNote();

  return h("section", { class: "ai-view" },
    h("div", { class: "col narrow" },
      settingsPanel(),
      h("label", { class: "field" }, "Task", taskSelect),
      h("label", { class: "field" }, "What the AI should write", prompt),
      h("label", { class: "field" }, "Tests, optional (one per line: call => expected output; \\n for a second line)", tests),
      h("label", { class: "field" }, "Error messages sent back to the AI", feedbackSelect),
      h("label", { class: "field" }, "Keywords the AI must use", keywordSelect),
      h("div", { class: "toolbar" }, goBtn, stopBtn),
      note,
      h("div", { class: "how" },
        h("h3", {}, "How the loop works"),
        h("ol", {},
          h("li", {}, "We send the AI a short Mehran reference, the task and the tests (if you gave any). It writes the function and a short demo that calls it."),
          h("li", {}, "Our compiler checks the code: lexer, parser, type checker, then the VM runs the tests."),
          h("li", {}, "If anything fails, the exact error goes back to the AI."),
          h("li", {}, `This repeats until all tests pass, or ${MAX_ATTEMPTS} attempts are used.`)),
        h("p", { class: "muted small" }, "The compiler can only check what the tests ask for. Tests that don't match the task will pass code that ignores the task, so the tests must describe what you actually want."))),
    h("div", { class: "col wide" }, status, timeline));
}

export function attemptCard(a: Attempt, task: Task, openInCompiler: (code: string, title: string) => void, prevCode?: string): HTMLElement {
  const ok = a.status === "passed";
  return h("div", { class: "step" },
    h("div", { class: `dot ${ok ? "good" : "bad"}`, "aria-hidden": "true" }, ok ? "✓" : String(a.n)),
    attemptBody(a, task, openInCompiler, prevCode));
}

const BUILTIN_NAMES = new Set(["print", "chaap", "len", "push", "str", "substr", "split"]);

/** Names of the functions the tests call, apart from built-ins. */
export function testedNames(tests: TestCase[]): string[] {
  const names = new Set<string>();
  for (const t of tests) for (const m of t.call.matchAll(/([A-Za-z_]\w*)\s*\(/g)) if (!BUILTIN_NAMES.has(m[1])) names.add(m[1]);
  return [...names];
}

function programOutput(a: Attempt, label: string): HTMLElement | null {
  const out = a.compiled?.run?.output ?? [];
  if (!out.length) return null;
  const shown = out.slice(0, 12);
  return h("details", { class: "feedback", open: true },
    h("summary", {}, `${label} (${out.length} line${out.length === 1 ? "" : "s"})`),
    h("pre", { class: "code small" }, shown.join("\n") + (out.length > shown.length ? `\n... ${out.length - shown.length} more lines` : "")));
}

function attemptBody(a: Attempt, task: Task, openInCompiler: (code: string, title: string) => void, prevCode?: string): HTMLElement {
  const ok = a.status === "passed";
  const program = task.tests.length === 0;
  return h("article", { class: `attempt ${ok ? "pass" : "fail"}` },
    h("header", {},
      h("span", { class: "attempt-n" }, `Attempt ${a.n}`),
      h("span", { class: `badge ${ok ? "good" : "bad"}` }, ok ? "✓ " : "✗ ", ok && program ? "Compiled and ran" : a.status === "test" && program ? "Printed nothing" : STATUS_LABEL[a.status]),
      h("button", { class: "link", onclick: () => openInCompiler(a.code, `${task.title}, attempt ${a.n}`) }, "Open in compiler view")),
    h("pre", { class: "code" }, a.code),
    a.errors.length ? h("div", { class: "errors" },
      h("div", { class: "errors-title" }, ok ? "" : "What our compiler found:"),
      ...a.errors.map((e) => h("div", { class: "err-line mono" }, formatError(e)))) : null,
    a.tests.length ? h("div", { class: "tests" }, ...a.tests.map((t) =>
      h("div", { class: `test ${t.passed ? "good" : "bad"} mono` }, `${t.passed ? "✓" : "✗"} ${t.call} printed ${t.error ? "an error" : t.actual || "nothing"}${t.passed ? "" : `, expected ${t.expected}`}`))) : null,
    ok ? programOutput(a, program ? "Program output" : "Demo output: the AI's own example calls") : null,
    prevCode !== undefined ? h("details", { class: "feedback" }, h("summary", {}, `What the AI changed since attempt ${a.n - 1}`),
      diffView(diffLines(prevCode, a.code), new Set())) : null,
    a.feedback ? h("details", { class: "feedback" }, h("summary", {}, "Message sent back to the AI"), h("pre", { class: "code small" }, a.feedback)) : null);
}
