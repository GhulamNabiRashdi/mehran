// The "AI fix" panel in the Compiler tab. It sends the editor's code and our compiler's
// errors to the AI, lets our compiler check every attempt, and then shows a report:
// each error with its line and reason, exactly what changed, and the AI's explanation.

import { changeAt, diffLines, fixLoop, type FixAttempt, type FixResult } from "../ai/fixer.ts";
import { formatError } from "../compiler/errors.ts";
import { clear, h } from "./dom.ts";
import { fixProviderFor, modeLabel, settingsPanel } from "./settings.ts";

export interface FixPanel { el: HTMLElement; start: (code: string) => void; busy: () => boolean }

export function createFixPanel(apply: (code: string, title: string) => void): FixPanel {
  const status = h("div", { class: "status-line" });
  const body = h("div", {});
  let running = false;
  let controller: AbortController | null = null;

  const intro = () => clear(body, h("div", { class: "empty" },
    h("strong", {}, "Let the AI fix your errors."),
    h("p", { class: "muted" }, "When the compiler finds errors, click \"Fix with AI\" under Problems. You will see every error, why it happened, the exact lines the AI changed and its explanation. Our compiler checks the fix before you apply it.")));
  intro();

  async function start(code: string) {
    if (running) return;
    running = true;
    controller = new AbortController();
    status.className = "status-line";
    status.textContent = `Sending the code and our compiler's errors to ${modeLabel()}...`;
    const timeline = h("div", { class: "timeline" });
    clear(body, timeline);
    try {
      const provider = await fixProviderFor(code);
      const result = await fixLoop(code, provider, {
        signal: controller.signal,
        onAttempt: (a) => {
          timeline.append(attemptStep(a));
          if (a.errors.length) status.textContent = `Attempt ${a.n}: our compiler still found ${a.errors.length} error${a.errors.length === 1 ? "" : "s"}. Sending them back to the AI...`;
        },
      });
      renderReport(result);
    } catch (e) {
      status.className = "status-line bad";
      status.textContent = `Could not reach the AI: ${(e as Error).message}`;
    } finally {
      running = false;
    }
  }

  function renderReport(r: FixResult) {
    const lines = new Set(r.originalErrors.map((e) => e.line)).size;
    if (!r.fixed) {
      status.className = "status-line bad";
      status.textContent = `The AI could not fix every error in ${r.attempts.length} attempts. The attempts are below.`;
      clear(body, h("h3", {}, "Attempts"), h("div", { class: "timeline" }, ...r.attempts.map(attemptStep)));
      return;
    }
    status.className = "status-line good";
    status.textContent = `Fixed in ${r.attempts.length} attempt${r.attempts.length === 1 ? "" : "s"}: ${r.originalErrors.length} error${r.originalErrors.length === 1 ? "" : "s"} on ${lines} line${lines === 1 ? "" : "s"}. Our compiler checked the fix and found no errors.`;

    const diff = diffLines(r.original, r.fixed);
    const errorLines = new Set(r.originalErrors.map((e) => e.line));
    let applied = false;
    const applyBtn = h("button", { class: "primary" }, "Apply the fix to the editor");
    const undoBtn = h("button", { disabled: true }, "Undo");
    applyBtn.addEventListener("click", () => {
      apply(r.fixed!, "Fixed by AI");
      applied = true;
      applyBtn.toggleAttribute("disabled", true);
      undoBtn.toggleAttribute("disabled", false);
    });
    undoBtn.addEventListener("click", () => {
      if (!applied) return;
      apply(r.original, "Original code (before the AI fix)");
      applied = false;
      applyBtn.toggleAttribute("disabled", false);
      undoBtn.toggleAttribute("disabled", true);
    });

    const cards = r.originalErrors.map((e) => {
      const change = changeAt(diff, e.line);
      const explanation = r.explanations.find((x) => x.line === e.line)
        ?? r.explanations.find((x) => x.line !== null && Math.abs(x.line - e.line) === 1);
      return h("article", { class: "fix-card" },
        h("header", {},
          h("span", { class: "fix-line" }, `Line ${e.line}`),
          h("span", { class: "badge bad" }, e.phase === "semantic" ? "type / semantic" : e.phase)),
        h("div", { class: "fix-row" }, h("span", { class: "fix-label" }, "Error"), h("span", { class: "fix-text mono" }, e.message)),
        h("div", { class: "fix-row" }, h("span", { class: "fix-label" }, "Change"),
          change
            ? h("div", { class: "fix-change mono" },
              ...change.before.map((l) => h("div", { class: "line-del" }, `− ${l.trim()}`)),
              ...change.after.map((l) => h("div", { class: "line-add" }, `+ ${l.trim()}`)),
              change.after.length === 0 ? h("div", { class: "muted" }, "(line removed)") : null)
            : h("span", { class: "fix-text muted" }, "This line was kept; the fix is on a nearby line (see all changes below).")),
        h("div", { class: "fix-row" }, h("span", { class: "fix-label" }, "AI's note"),
          h("span", { class: "fix-text" }, explanation ? explanation.text : "The AI gave no explanation for this line.")));
    });
    const extra = r.explanations.filter((x) => x.line === null || !errorLines.has(x.line));

    clear(body,
      h("div", { class: "toolbar" }, applyBtn, undoBtn),
      h("h3", {}, "Errors and how the AI fixed them"),
      h("div", { class: "fix-cards" }, ...cards),
      extra.length ? h("div", { class: "fix-extra" }, h("strong", {}, "Other notes from the AI"),
        h("ul", {}, ...extra.map((x) => h("li", {}, x.line ? `Line ${x.line}: ${x.text}` : x.text)))) : null,
      h("h3", {}, "All changes"),
      h("p", { class: "muted small" }, "Left: line numbers before. Right: after. Struck-out red lines were removed, blue lines were added, and ● marks a line where our compiler found an error."),
      diffView(diff, errorLines),
      r.attempts.length > 1
        ? h("details", { class: "fix-attempts" }, h("summary", {}, `How the AI got there (${r.attempts.length} attempts)`), h("div", { class: "timeline" }, ...r.attempts.map(attemptStep)))
        : null);
  }

  const el = h("div", { class: "fix-panel" }, settingsPanel(), status, body);
  return { el, start, busy: () => running };
}

function attemptStep(a: FixAttempt): HTMLElement {
  const ok = a.errors.length === 0;
  return h("div", { class: "step" },
    h("div", { class: `dot ${ok ? "good" : "bad"}`, "aria-hidden": "true" }, ok ? "✓" : String(a.n)),
    h("article", { class: "attempt" },
      h("header", {}, h("span", { class: "attempt-n" }, `Attempt ${a.n}`),
        h("span", { class: `badge ${ok ? "good" : "bad"}` }, ok ? "✓ No errors" : `✗ ${a.errors.length} error${a.errors.length === 1 ? "" : "s"} left`)),
      h("pre", { class: "code" }, a.code),
      a.errors.length ? h("div", { class: "errors" }, ...a.errors.map((e) => h("div", { class: "err-line mono" }, formatError(e)))) : null,
      a.feedback ? h("details", { class: "feedback" }, h("summary", {}, "Message sent back to the AI"), h("pre", { class: "code small" }, a.feedback)) : null));
}

export function diffView(diff: ReturnType<typeof diffLines>, errorLines: Set<number>): HTMLElement {
  return h("div", { class: "diff mono", role: "table", "aria-label": "Changes made by the AI" },
    ...diff.map((d) => {
      const a = d.type === "add" ? "" : String(d.a);
      const b = d.type === "del" ? "" : String(d.b);
      const marked = d.type !== "add" && errorLines.has(d.a);
      return h("div", { class: `diff-row ${d.type}`, role: "row" },
        h("span", { class: "diff-mark", "aria-label": marked ? "error line" : undefined }, marked ? "●" : ""),
        h("span", { class: "diff-n" }, a),
        h("span", { class: "diff-n" }, b),
        h("span", { class: "diff-sign" }, d.type === "add" ? "+" : d.type === "del" ? "−" : " "),
        h("span", { class: "diff-text" }, d.text || " "));
    }));
}
