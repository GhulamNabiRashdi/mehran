// Step through the program one VM instruction at a time: the current instruction, the
// operand stack, the local variables of the current function, and the output so far.
// The matching source line is highlighted in the editor.

import type { Bytecode } from "../compiler/codegen.ts";
import { disassemble } from "../compiler/codegen.ts";
import { run, type TraceStep } from "../compiler/vm.ts";
import { clear, h } from "./dom.ts";

const MAX_TRACE = 3000;

export function stepper(program: Bytecode, onLine: (line: number) => void): HTMLElement {
  const trace: TraceStep[] = [];
  const result = run(program, { trace, maxTrace: MAX_TRACE, maxSteps: 200_000 });
  const chunks = new Map([program.main, ...program.functions].map((c) => [c.name, c]));
  const listings = new Map([...chunks].map(([name, c]) => [name, disassemble(c)]));
  // slot -> variable name, read from the notes on LOAD and STORE
  const slotNames = new Map([...chunks].map(([name, c]) => {
    const m = new Map<number, string>();
    c.code.forEach((ins) => { if ((ins.op === "LOAD" || ins.op === "STORE") && ins.note) m.set(ins.arg as number, ins.note); });
    return [name, m];
  }));

  let i = 0;
  let timer: number | undefined;
  const counter = h("span", { class: "step-count" });
  const slider = h("input", { type: "range", min: "0", max: String(Math.max(0, trace.length - 1)), value: "0", "aria-label": "Step" }) as HTMLInputElement;
  const playBtn = h("button", { class: "primary" }, "Play");
  const code = h("div", { class: "step-code mono" });
  const stack = h("div", { class: "step-stack" });
  const locals = h("div", {});
  const out = h("pre", { class: "console step-out" });
  const where = h("div", { class: "step-where" });

  const go = (n: number) => { i = Math.max(0, Math.min(trace.length - 1, n)); show(); };
  const stop = () => { if (timer !== undefined) { clearInterval(timer); timer = undefined; playBtn.textContent = "Play"; } };
  playBtn.addEventListener("click", () => {
    if (timer !== undefined) { stop(); return; }
    if (i >= trace.length - 1) go(0);
    playBtn.textContent = "Pause";
    timer = window.setInterval(() => { if (i >= trace.length - 1 || !view.isConnected) stop(); else go(i + 1); }, 260);
  });
  slider.addEventListener("input", () => { stop(); go(Number(slider.value)); });

  function show() {
    const t = trace[i];
    if (!t) return;
    slider.value = String(i);
    counter.textContent = `Step ${(i + 1).toLocaleString("en-US")} of ${trace.length.toLocaleString("en-US")}${trace.length >= MAX_TRACE ? " (first steps only)" : ""}`;
    where.textContent = `${t.chunk === "main" ? "Top-level code" : `Inside func ${t.chunk}`}, call depth ${t.depth}, source line ${t.line}`;
    const lines = listings.get(t.chunk) ?? [];
    clear(code, ...lines.map((l, k) => h("div", { class: k === t.ip ? "step-ins current" : "step-ins" }, l)));
    // Keep the current instruction in view without scrolling the page itself.
    const cur = code.querySelector(".current") as HTMLElement | null;
    if (cur && (cur.offsetTop < code.scrollTop || cur.offsetTop + cur.offsetHeight > code.scrollTop + code.clientHeight)) {
      code.scrollTop = cur.offsetTop - code.clientHeight / 2;
    }
    clear(stack, t.stack.length
      ? [...t.stack].reverse().map((v, k) => h("div", { class: k === 0 ? "stack-cell top" : "stack-cell" }, v))
      : h("p", { class: "muted small" }, "The stack is empty."));
    const names = slotNames.get(t.chunk) ?? new Map();
    clear(locals, t.locals.length
      ? h("table", { class: "grid" }, h("tbody", {}, ...t.locals.map((v, k) => h("tr", {},
        h("td", { class: "num" }, k), h("td", { class: "mono" }, names.get(k) ?? ""), h("td", { class: "mono" }, v)))))
      : h("p", { class: "muted small" }, "No local variables."));
    out.textContent = (result.output.slice(0, t.output).join("\n")) || " ";
    onLine(t.line);
  }

  const view = trace.length === 0
    ? h("p", { class: "muted" }, "Nothing to step through.")
    : h("div", {},
      h("div", { class: "step-controls" },
        h("button", { onclick: () => { stop(); go(0); }, "aria-label": "First step" }, "First"),
        h("button", { onclick: () => { stop(); go(i - 1); }, "aria-label": "Previous step" }, "Back"),
        h("button", { onclick: () => { stop(); go(i + 1); }, "aria-label": "Next step" }, "Next"),
        playBtn,
        h("button", { onclick: () => { stop(); go(trace.length - 1); }, "aria-label": "Last step" }, "Last"),
        counter),
      slider,
      where,
      h("div", { class: "step-grid" },
        h("div", {}, h("h3", {}, "Bytecode"), code),
        h("div", {}, h("h3", {}, "Stack"), h("p", { class: "muted small" }, "Top of the stack first."), stack,
          h("h3", {}, "Local variables"), locals,
          h("h3", {}, "Output so far"), out)));
  if (trace.length) requestAnimationFrame(show);
  return view;
}
