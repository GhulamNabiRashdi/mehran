// The "Evaluation" tab: runs the tasks through the repair loop and measures how often
// the AI is right on the first try, how much the loop helps, and which phase catches
// its mistakes. Every finished run is kept, so runs with different models or with
// short vs detailed error messages can be compared side by side.

import { MAX_ATTEMPTS, repairLoop, type Attempt, type FeedbackStyle } from "../ai/repair.ts";
import { TASKS, type Task } from "../ai/tasks.ts";
import { clear, h, svg } from "./dom.ts";
import { STATUS_LABEL, attemptCard, keywordPicker, withKeywords } from "./aiView.ts";
import type { KeywordLanguage } from "../compiler/convert.ts";
import { modeLabel, providerFor, settings, settingsPanel } from "./settings.ts";

interface Row { task: Task; attempts: Attempt[]; error?: string }
interface Run { label: string; feedback: FeedbackStyle; rows: Row[]; finished: boolean }

const PHASE_ORDER: Attempt["status"][] = ["lexer", "parser", "semantic", "runtime", "keywords", "test"];
const LEVELS = ["easy", "medium", "hard"] as const;

const TASK_SETS: Record<string, { label: string; pick: () => Task[] }> = {
  all: { label: `All ${TASKS.length} tasks`, pick: () => TASKS },
  easy: { label: "Easy only (10)", pick: () => TASKS.filter((t) => t.level === "easy") },
  medium: { label: "Medium only (10)", pick: () => TASKS.filter((t) => t.level === "medium") },
  hard: { label: "Hard only (10)", pick: () => TASKS.filter((t) => t.level === "hard") },
};

function metrics(rows: Row[]) {
  const done = rows.filter((r) => r.attempts.length);
  const firstOk = done.filter((r) => r.attempts[0].status === "passed").length;
  const finalOk = done.filter((r) => r.attempts.at(-1)!.status === "passed").length;
  const passed = done.filter((r) => r.attempts.at(-1)!.status === "passed");
  const avg = passed.length ? passed.reduce((n, r) => n + r.attempts.length, 0) / passed.length : 0;
  const pct = (n: number, of = done.length) => (of ? Math.round((100 * n) / of) : 0);
  const byLevel = Object.fromEntries(LEVELS.map((lv) => {
    const inLevel = done.filter((r) => r.task.level === lv);
    return [lv, { n: inLevel.length, ok: inLevel.filter((r) => r.attempts.at(-1)!.status === "passed").length }];
  })) as Record<(typeof LEVELS)[number], { n: number; ok: number }>;
  const byPhase = new Map<Attempt["status"], number>(PHASE_ORDER.map((p) => [p, 0]));
  for (const r of done) for (const a of r.attempts) if (a.status !== "passed") byPhase.set(a.status, (byPhase.get(a.status) ?? 0) + 1);
  return { done, firstOk, finalOk, avg, pct, byLevel, byPhase };
}

export function createEvalView(openInCompiler: (code: string, title: string) => void): HTMLElement {
  const setSelect = h("select", { "aria-label": "Tasks to run" },
    ...Object.entries(TASK_SETS).map(([k, v]) => h("option", { value: k }, v.label))) as HTMLSelectElement;
  const feedbackSelect = h("select", { "aria-label": "Error messages sent to the AI" },
    h("option", { value: "detailed" }, "Detailed errors (our compiler's full messages)"),
    h("option", { value: "short" }, "Short errors (only the phase and line)")) as HTMLSelectElement;
  const runBtn = h("button", { class: "primary" }, "Run evaluation");
  const stopBtn = h("button", { disabled: true }, "Stop");
  const keywordSelect = keywordPicker();
  const progress = h("div", { class: "status-line" });
  const current = h("div", {});
  const compare = h("div", {});
  const runs: Run[] = [];
  let stop = false;
  let controller: AbortController | null = null;

  const refreshButton = () => {
    const recorded = settings.mode === "recorded";
    runBtn.toggleAttribute("disabled", recorded);
    runBtn.title = recorded ? "The evaluation needs a real AI model: choose Claude or an API key above." : "";
    if (recorded && runs.length === 0) progress.textContent = "The evaluation needs a real AI model. Choose Claude or 'My API key' above.";
    else if (runs.length === 0) progress.textContent = "";
  };
  settings.listeners.add(refreshButton);

  async function runAll() {
    const tasks = TASK_SETS[setSelect.value].pick();
    const feedback = feedbackSelect.value as FeedbackStyle;
    const keywords = keywordSelect.value as KeywordLanguage;
    const run: Run = { label: `${modeLabel()}, ${feedback} errors, ${keywords === "sindhi" ? "Roman Sindhi" : "English"} keywords, ${TASK_SETS[setSelect.value].label.toLowerCase()}`, feedback, rows: [], finished: false };
    runs.push(run);
    stop = false;
    controller = new AbortController();
    runBtn.toggleAttribute("disabled", true);
    stopBtn.toggleAttribute("disabled", false);
    progress.className = "status-line";
    for (let i = 0; i < tasks.length && !stop; i++) {
      const task = tasks[i];
      progress.textContent = `Task ${i + 1} of ${tasks.length}: ${task.title}...`;
      try {
        const provider = withKeywords(await providerFor(task.id), keywords);
        run.rows.push({ task, attempts: await repairLoop(task, provider, { feedback, keywords, signal: controller.signal }) });
      } catch (e) {
        const msg = (e as Error).message;
        run.rows.push({ task, attempts: [], error: msg });
        if (/rate|permission|key|model|blocked|reach|429|401|403/i.test(msg)) { progress.textContent = `Stopped: ${msg}`; stop = true; }
      }
      renderCurrent(run);
      renderCompare();
    }
    run.finished = !stop;
    if (run.finished) progress.textContent = `Done: ${tasks.length} tasks. The run is saved below; change the model or the error style and run again to compare.`;
    else if (!progress.textContent?.startsWith("Stopped:")) progress.textContent = `Stopped after ${run.rows.length} tasks.`;
    runBtn.toggleAttribute("disabled", false);
    stopBtn.toggleAttribute("disabled", true);
    refreshButton();
    renderCompare();
  }
  runBtn.addEventListener("click", runAll);
  stopBtn.addEventListener("click", () => { stop = true; controller?.abort(); });

  function renderCurrent(run: Run) {
    const m = metrics(run.rows);
    clear(current,
      h("div", { class: "stats" },
        stat(`${m.pct(m.firstOk)}%`, `passed on the first attempt (${m.firstOk} of ${m.done.length})`),
        stat(`${m.pct(m.finalOk)}%`, `passed within ${MAX_ATTEMPTS} attempts (${m.finalOk} of ${m.done.length})`),
        stat(m.avg ? m.avg.toFixed(1) : "–", "average attempts for tasks that passed")),
      h("div", { class: "charts" },
        chartCard("The repair loop's effect", `Tasks passed, out of ${m.done.length}`, [
          { label: "First attempt", value: m.firstOk }, { label: `Within ${MAX_ATTEMPTS} attempts`, value: m.finalOk }], m.done.length),
        chartCard("Mistakes caught, by phase", "Failed attempts", PHASE_ORDER.filter((p) => p !== "keywords" || (m.byPhase.get(p) ?? 0) > 0).map((p) => ({ label: STATUS_LABEL[p], value: m.byPhase.get(p) ?? 0 })))),
      h("div", { class: "scroll" }, h("table", { class: "grid results" },
        h("thead", {}, h("tr", {}, ...["Task", "Level", "First attempt", "Attempts", "Result", ""].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...run.rows.map((r) => {
          const last = r.attempts.at(-1);
          const details = h("details", {}, h("summary", {}, "attempts"), ...r.attempts.map((a, i) => attemptCard(a, r.task, openInCompiler, i > 0 ? r.attempts[i - 1].code : undefined)));
          return h("tr", {},
            h("td", {}, r.task.title), h("td", {}, r.task.level),
            h("td", {}, r.attempts[0] ? STATUS_LABEL[r.attempts[0].status] : "–"),
            h("td", { class: "num" }, r.attempts.length || "–"),
            h("td", { class: last?.status === "passed" ? "good" : "bad" }, r.error ? `Error: ${r.error}` : last?.status === "passed" ? "✓ Passed" : "✗ Failed"),
            h("td", {}, r.attempts.length ? details : ""));
        })))));
  }

  function renderCompare() {
    if (runs.length < 2) { clear(compare); return; }
    clear(compare,
      h("h3", {}, "Comparing runs"),
      h("p", { class: "muted" }, "Each row is one run. Compare different models, or the same model with short and detailed error messages."),
      h("div", { class: "scroll" }, h("table", { class: "grid" },
        h("thead", {}, h("tr", {}, ...["Run", "Tasks", "First attempt", "Within 5", "Avg attempts", "Easy", "Medium", "Hard"].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...runs.map((r, i) => {
          const m = metrics(r.rows);
          const lv = (k: (typeof LEVELS)[number]) => (m.byLevel[k].n ? `${m.byLevel[k].ok}/${m.byLevel[k].n}` : "–");
          return h("tr", {},
            h("td", {}, `${i + 1}. ${r.label}${r.finished ? "" : " (stopped)"}`),
            h("td", { class: "num" }, m.done.length),
            h("td", { class: "num" }, `${m.pct(m.firstOk)}%`),
            h("td", { class: "num" }, `${m.pct(m.finalOk)}%`),
            h("td", { class: "num" }, m.avg ? m.avg.toFixed(1) : "–"),
            h("td", { class: "num" }, lv("easy")), h("td", { class: "num" }, lv("medium")), h("td", { class: "num" }, lv("hard")));
        })))),
      groupedChart(runs.map((r, i) => {
        const m = metrics(r.rows);
        return { label: `Run ${i + 1}`, a: m.pct(m.firstOk), b: m.pct(m.finalOk) };
      })));
  }

  refreshButton();
  return h("section", { class: "eval-view" },
    h("div", { class: "col wide" },
      settingsPanel(),
      h("p", {}, `${TASKS.length} fixed tasks (10 easy, 10 medium, 10 hard), at most ${MAX_ATTEMPTS} attempts each. Our own solutions pass every test, so each task is fair.`),
      h("div", { class: "toolbar" }, setSelect, feedbackSelect, keywordSelect, runBtn, stopBtn),
      progress, current, compare));
}

function stat(big: string, small: string): HTMLElement {
  return h("div", { class: "stat" }, h("div", { class: "stat-big" }, big), h("div", { class: "stat-small" }, small));
}

function chartCard(title: string, axis: string, bars: { label: string; value: number }[], max?: number): HTMLElement {
  const W = 420, rowH = 30, left = 170, top = 8;
  const top2 = Math.max(1, max ?? Math.max(1, ...bars.map((b) => b.value)));
  const H = top + bars.length * rowH + 24;
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": title, class: "bars" });
  bars.forEach((b, i) => {
    const y = top + i * rowH;
    const w = ((W - left - 40) * b.value) / top2;
    chart.append(
      svg("text", { x: left - 8, y: y + 17, "text-anchor": "end", class: "bar-label" }, b.label),
      svg("rect", { x: left, y: y + 4, width: Math.max(w, 1), height: 18, rx: 3, class: "bar" }),
      svg("text", { x: left + w + 6, y: y + 17, class: "bar-value" }, String(b.value)));
  });
  chart.append(svg("text", { x: left, y: H - 4, class: "axis-label" }, axis));
  return h("div", { class: "chart-card" }, h("h3", {}, title), chart);
}

// Two bars per run: first-attempt success and success within 5 attempts (both in %).
function groupedChart(items: { label: string; a: number; b: number }[]): HTMLElement {
  const W = 460, left = 70, rowH = 46, top = 28;
  const H = top + items.length * rowH + 8;
  const plot = W - left - 50;
  const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Success rate by run", class: "bars" });
  chart.append(
    svg("rect", { x: left, y: 6, width: 10, height: 10, rx: 2, class: "bar light" }),
    svg("text", { x: left + 16, y: 15, class: "axis-label" }, "first attempt"),
    svg("rect", { x: left + 110, y: 6, width: 10, height: 10, rx: 2, class: "bar" }),
    svg("text", { x: left + 126, y: 15, class: "axis-label" }, `within ${MAX_ATTEMPTS} attempts`));
  items.forEach((it, i) => {
    const y = top + i * rowH;
    chart.append(
      svg("text", { x: left - 8, y: y + 22, "text-anchor": "end", class: "bar-label" }, it.label),
      svg("rect", { x: left, y: y + 2, width: Math.max((plot * it.a) / 100, 1), height: 16, rx: 3, class: "bar light" }),
      svg("text", { x: left + (plot * it.a) / 100 + 6, y: y + 15, class: "bar-value" }, `${it.a}%`),
      svg("rect", { x: left, y: y + 20, width: Math.max((plot * it.b) / 100, 1), height: 16, rx: 3, class: "bar" }),
      svg("text", { x: left + (plot * it.b) / 100 + 6, y: y + 33, class: "bar-value" }, `${it.b}%`));
  });
  return h("div", { class: "chart-card" }, h("h3", {}, "Success rate by run"), chart);
}
