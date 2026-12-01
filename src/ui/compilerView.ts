// The "Compiler" tab: an editor, the pipeline, the program output and a view of every
// phase's result: tokens, the syntax tree (before and after semantic analysis), scopes,
// bytecode, the control-flow graph, a step-by-step run, optimizations and AI fixes.

import { disassemble, type Bytecode } from "../compiler/codegen.ts";
import { convertKeywords, keywordStyle, type KeywordLanguage } from "../compiler/convert.ts";
import { compileAndRun, formatError, type CompileAndRunResult } from "../compiler/index.ts";
import { EXAMPLES } from "../examples.ts";
import VmWorker from "../compiler/worker.ts?worker&inline";
import { clear, h } from "./dom.ts";
import { createEditor } from "./editor.ts";
import { createFixPanel } from "./fixView.ts";
import { cfgDiagram } from "./cfgView.ts";
import { scopeBoxes } from "./scopeView.ts";
import { stepper } from "./stepView.ts";
import { buildTree, countErrors, diagram, outline } from "./treeView.ts";

const PHASES = [
  { key: "lexer", label: "Lexer", what: "splits the code into tokens" },
  { key: "parser", label: "Parser", what: "builds the syntax tree" },
  { key: "semantic", label: "Semantic", what: "checks types and scopes" },
  { key: "codegen", label: "Codegen", what: "writes bytecode" },
  { key: "optimizer", label: "Optimizer", what: "shrinks the bytecode" },
  { key: "vm", label: "VM", what: "runs the program" },
];

// Counts the nodes of the syntax tree (types are not nodes).
function countNodes(o: unknown): number {
  if (Array.isArray(o)) return o.reduce((n, x) => n + countNodes(x), 0);
  if (!o || typeof o !== "object") return 0;
  let n = "kind" in (o as object) ? 1 : 0;
  for (const [k, v] of Object.entries(o as object)) {
    if (k === "ty" || k === "typeAnn" || k === "returnType" || k === "type") continue;
    n += countNodes(v);
  }
  return n;
}

function stageMetric(r: CompileAndRunResult, key: string, state: string): [string, string] {
  const count = (phase: string) => r.errors.filter((e) => e.phase === phase && e.severity === "error").length;
  if (state === "skip") return ["", "not reached"];
  if (state === "fail") {
    if (key === "vm") return ["✗", "runtime error"];
    const n = count(key);
    return [String(n), n === 1 ? "error" : "errors"];
  }
  switch (key) {
    case "lexer": return [String(r.tokens.length), "tokens"];
    case "parser": return [String(countNodes(r.ast?.body)), "nodes"];
    case "semantic": return [String(r.symbols.length), "symbols"];
    case "codegen": return [String(r.instructionCount?.before ?? 0), "instructions"];
    case "optimizer": {
      const c = r.instructionCount!;
      return [String(c.after), c.before > c.after ? `instructions, ${c.before - c.after} removed` : "instructions"];
    }
    default: return [(r.run?.steps ?? 0).toLocaleString("en-US"), "steps"];
  }
}

const VIEWS = ["Tokens", "Tree", "Scopes", "Bytecode", "Control flow", "Step through", "Optimizations", "AI fix"] as const;

// A small two-or-three-way switch.
function segmented<T extends string>(label: string, options: [T, string][], current: T, pick: (v: T) => void): HTMLElement {
  return h("div", { class: "seg-switch", role: "group", "aria-label": label },
    ...options.map(([v, text]) => h("button", { class: v === current ? "on" : "", "aria-pressed": String(v === current), onclick: () => pick(v) }, text)));
}
type View = (typeof VIEWS)[number];

export interface CompilerView { el: HTMLElement; load: (code: string, title?: string) => void }

// Runs compile + VM in a Web Worker. If workers are unavailable, runs on the page instead.
class Runner {
  worker: Worker | null = null;
  nextId = 1;
  pending = new Map<number, (r: CompileAndRunResult) => void>();
  lastSrc = new Map<number, string>();

  local(src: string): CompileAndRunResult {
    return compileAndRun(src);
  }

  start() {
    try {
      this.worker = new VmWorker();
      this.worker.onmessage = (e: MessageEvent<{ id: number; result?: CompileAndRunResult; failed?: string }>) => {
        const done = this.pending.get(e.data.id);
        this.pending.delete(e.data.id);
        done?.(e.data.result ?? this.local(this.lastSrc.get(e.data.id) ?? ""));
      };
      // If the worker itself crashes, finish every waiting run on the page instead of hanging.
      this.worker.onerror = () => {
        for (const [id, done] of this.pending) done(this.local(this.lastSrc.get(id) ?? ""));
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      };
    } catch {
      this.worker = null;
    }
  }
  run(src: string): Promise<CompileAndRunResult> {
    if (!this.worker) this.start();
    if (!this.worker) return Promise.resolve(compileAndRun(src));
    const id = this.nextId++;
    this.lastSrc.clear();
    this.lastSrc.set(id, src);
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.worker!.postMessage({ id, src, maxSteps: 20_000_000 });
    });
  }
  // Ends a running program by throwing the worker away.
  stop(src: string): CompileAndRunResult {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
    const r = compileAndRun(src, { maxSteps: 0 });
    r.run = { output: [], steps: 0, error: { phase: "runtime", line: 0, col: 0, severity: "error", message: "stopped by the user" } };
    return r;
  }
}

export function createCompilerView(): CompilerView {
  let view: View = "Tree";
  let treeMode: "diagram" | "outline" = "diagram";
  let treeStage: "parser" | "semantic" = "semantic";
  let scopeMode: "boxes" | "table" = "boxes";
  let codeStage: "after" | "before" = "after";
  let cfgChunk = "main";
  let last: CompileAndRunResult | null = null;
  const runner = new Runner();
  let running = false;

  const editorHost = h("div", { class: "editor-wrap" });
  const editor = createEditor(editorHost, EXAMPLES[0].code, () => compileNow(), () => {});
  const sourceLabel = h("span", { class: "file-label" });
  const select = h("select", { "aria-label": "Sample programs" },
    h("option", { value: "" }, "Load a sample program..."),
    ...EXAMPLES.map((ex, i) => h("option", { value: String(i) }, ex.name))) as HTMLSelectElement;
  const runBtn = h("button", { class: "primary" }, "Compile and run");
  // Keywords: English or Roman Sindhi. Both always compile; this rewrites the program in one style.
  const kwHost = h("span", { class: "kw-host" });
  const renderKw = () => {
    const current = keywordStyle(editor.getValue());
    clear(kwHost, segmented<KeywordLanguage>("Keywords", [["english", "English"], ["sindhi", "Sindhi"]], current, (to) => {
      const next = convertKeywords(editor.getValue(), to);
      if (next !== editor.getValue()) editor.setValue(next);
      renderKw();
      compileNow();
    }));
    kwHost.title = "Rewrite the keywords in English or Roman Sindhi. Both kinds always compile.";
  };
  const stopBtn = h("button", { disabled: true }, "Stop");
  const pipeline = h("div", { class: "rail-wrap span-all" });
  const problems = h("div", { class: "problems" });
  const output = h("pre", { class: "console" });
  const tabs = h("div", { class: "subtabs", role: "tablist" });
  const fixPanel = createFixPanel((code, title) => load(code, title));
  const fixBtn = h("button", { class: "primary fix-btn", hidden: true }, "Fix with AI");
  fixBtn.addEventListener("click", () => {
    view = "AI fix";
    renderTabs();
    renderPanel();
    fixPanel.start(editor.getValue());
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  const panel = h("div", { class: "phase-panel" });

  select.addEventListener("change", () => {
    const ex = EXAMPLES[Number(select.value)];
    if (ex) load(ex.code, ex.name);
    select.value = "";
  });
  runBtn.addEventListener("click", compileNow);
  stopBtn.addEventListener("click", () => {
    if (!running) return;
    last = runner.stop(editor.getValue());
    setRunning(false);
    render();
  });

  function setRunning(on: boolean) {
    running = on;
    runBtn.toggleAttribute("disabled", on);
    stopBtn.toggleAttribute("disabled", !on);
    if (on) output.textContent = "Running in a background worker...";
  }

  async function compileNow() {
    if (running) return;
    setRunning(true);
    const src = editor.getValue();
    const r = await runner.run(src);
    if (!running) return; // stopped meanwhile
    last = r;
    setRunning(false);
    render();
    renderKw();
  }

  function phaseState(r: CompileAndRunResult, key: string): "ok" | "fail" | "skip" {
    const order = ["lexer", "parser", "semantic", "codegen", "optimizer", "vm"];
    const failedAt = r.stoppedAt ?? (r.run?.error ? "vm" : undefined);
    if (!failedAt) return "ok";
    const fi = order.indexOf(failedAt), ki = order.indexOf(key);
    return ki < fi ? "ok" : ki === fi ? "fail" : "skip";
  }

  function render() {
    const r = last;
    if (!r) return;
    renderRail(r);

    const errs = [...r.errors];
    if (r.run?.error && r.run.error.message !== "stopped by the user") errs.push(r.run.error);
    fixBtn.hidden = !errs.some((e) => e.severity === "error");
    clear(problems, errs.length === 0
      ? h("div", { class: "ok-line" }, "No errors or warnings.")
      : errs.map((e) => h("button", { class: `problem ${e.severity}`, onclick: () => editor.jumpTo(e.line, e.col), title: "Jump to this line" },
        h("span", { class: "loc" }, e.line > 0 ? `${e.line}:${e.col}` : ""),
        h("span", { class: "msg" }, e.message),
        h("span", { class: "phase" }, e.severity === "warning" ? "warning" : e.phase))));

    const lines = r.run ? r.run.output : [];
    clear(output, r.run
      ? [lines.length ? lines.join("\n") : "(the program printed nothing)", h("span", { class: "dim" }, `\n\n— ${r.run.error ? "stopped" : "finished"} after ${r.run.steps.toLocaleString("en-US")} VM steps`)]
      : h("span", { class: "dim" }, r.ok ? "" : "Not run: fix the errors first."));
    renderPanel();
  }

  // The pipeline drawn as a railroad (syntax) diagram: source -> six stations -> output.
  function renderRail(r: CompileAndRunResult) {
    const states = PHASES.map((p) => phaseState(r, p.key));
    const failAt = states.indexOf("fail");
    const seg = (cls: string) => h("span", { class: `seg ${cls}`, "aria-hidden": "true" });
    const stations = PHASES.map((p, i) => {
      const st = states[i];
      const [big, unit] = stageMetric(r, p.key, st);
      return h("li", { class: `rail-stop ${st}` },
        h("div", { class: "rail-line" }, seg("in"), h("span", { class: "station" }, p.label), seg("out")),
        h("div", { class: "rail-count" }, big ? h("strong", {}, big) : null, big ? " " : null, unit),
        h("div", { class: "rail-what" }, p.what));
    });
    const endState = failAt < 0 ? "ok" : "skip";
    const start = h("li", { class: "rail-term ok" }, h("div", { class: "rail-line" }, h("span", { class: "term" }, "source"), seg("out")));
    const end = h("li", { class: `rail-term ${endState}` }, h("div", { class: "rail-line" }, seg("in"), h("span", { class: "term" }, "output")),
      h("div", { class: "rail-count" }, failAt < 0 ? `${r.run?.output.length ?? 0} lines printed` : "no output"));
    const train = h("span", { class: `train ${failAt < 0 ? "ok" : "fail"}`, "aria-hidden": "true" });
    const ol = h("ol", { class: "rail", "aria-label": `Compiler pipeline: ${failAt < 0 ? "every phase passed" : `stopped at ${PHASES[failAt].label}`}` }, start, ...stations, end);
    clear(pipeline, ol, train);

    // One motion: a marker runs along the track to where the code got to.
    requestAnimationFrame(() => {
      const target = (failAt < 0 ? end : stations[failAt]).querySelector(".term, .station") as HTMLElement;
      const from = start.querySelector(".term") as HTMLElement;
      const box = pipeline.getBoundingClientRect();
      const a = from.getBoundingClientRect(), b = target.getBoundingClientRect();
      const y = a.top + a.height / 2 - box.top;
      // Park on the track just before the station it reached, so its name stays readable.
      const x0 = a.right - box.left + 6, x1 = b.left - box.left - 12;
      train.style.top = `${y}px`;
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches || window.matchMedia("(max-width: 900px)").matches;
      if (still) { train.style.transform = `translateX(${x1}px)`; return; }
      train.animate([{ transform: `translateX(${x0}px)` }, { transform: `translateX(${x1}px)` }],
        { duration: 300 + 110 * (failAt < 0 ? 7 : failAt + 1), easing: "cubic-bezier(.3,.7,.2,1)", fill: "forwards" });
    });
  }

  function renderTabs() {
    clear(tabs, ...VIEWS.map((v) => h("button", {
      class: v === view ? "subtab active" : "subtab", role: "tab", "aria-selected": String(v === view),
      onclick: () => { view = v; renderTabs(); renderPanel(); },
    }, v)));
  }

  // A view that fails to draw shows a message instead of breaking the page.
  function renderPanel() {
    try {
      renderPanelUnsafe();
    } catch (e) {
      clear(panel, h("p", { class: "status-line bad" }, `This view could not be drawn: ${(e as Error).message}`));
    }
  }

  function renderPanelUnsafe() {
    const r = last;
    panel.classList.remove("tall");
    if (view !== "Step through") editor.markLine(null);
    if (!r && view !== "AI fix") { clear(panel, h("p", { class: "muted" }, "Compile a program to see each phase.")); return; }
    if (!r) { clear(panel, fixPanel.el); panel.classList.add("tall"); return; }
    switch (view) {
      case "Tokens": {
        const shown = r.tokens.slice(0, 600);
        clear(panel, h("p", { class: "muted" }, `${r.tokens.length} tokens. The lexer adds a newline token where a statement can end.`),
          h("table", { class: "grid" },
            h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "Type"), h("th", {}, "Value"), h("th", {}, "Line:col"))),
            h("tbody", {}, ...shown.map((t, i) => h("tr", {}, h("td", { class: "num" }, i), h("td", {}, t.type), h("td", { class: "mono" }, t.value), h("td", { class: "num" }, `${t.line}:${t.col}`))))));
        return;
      }
      case "Tree": {
        const switches = h("div", { class: "view-switches" },
          segmented("Tree style", [["diagram", "Diagram"], ["outline", "Outline"]], treeMode, (v) => { treeMode = v; renderPanel(); }),
          segmented("Which tree", [["parser", "Parser's tree"], ["semantic", "After semantic analysis"]], treeStage, (v) => { treeStage = v; renderPanel(); }));
        const base = treeStage === "parser" ? (r.parsedAst ?? r.ast) : r.ast;
        if (!base) { clear(panel, switches, h("p", { class: "muted" }, "No tree: the lexer found errors, so the parser did not run.")); return; }
        if (treeStage === "semantic" && !r.parsedAst) {
          clear(panel, switches, h("p", { class: "muted" }, "Semantic analysis did not run, because the parser found syntax errors. Fix them first, or look at the parser's tree."));
          return;
        }
        const tree = buildTree(base, treeStage === "semantic", r.errors);
        const bad = countErrors(tree);
        const about = treeStage === "parser"
          ? "Exactly what the parser built from the tokens: structure only. Nothing has a type yet, and names are not linked to declarations."
          : `Semantic analysis does not build a new tree. It annotates the parser's tree: the blue text is what it adds (each expression's type, each variable's slot, and which function a call goes to).${bad ? ` ${bad} node${bad === 1 ? " has" : "s have"} a semantic error and ${bad === 1 ? "is" : "are"} drawn in red.` : ""}`;
        clear(panel, switches, h("p", { class: "muted" }, about), treeMode === "diagram" ? diagram(tree) : outline(tree));
        return;
      }
      case "Scopes": {
        const switches = h("div", { class: "view-switches" },
          segmented("Scope view", [["boxes", "Nested scopes"], ["table", "Symbol table"]], scopeMode, (v) => { scopeMode = v; renderPanel(); }));
        if (r.symbols.length === 0 && r.scopes.length === 0) {
          clear(panel, switches, h("p", { class: "muted" }, r.stoppedAt === "lexer" || r.stoppedAt === "parser" ? "Semantic analysis did not run." : "No symbols."));
          return;
        }
        clear(panel, switches, scopeMode === "boxes"
          ? [h("p", { class: "muted" }, "Each box is a scope. A name can be used in its own box and in the boxes inside it. Functions have a double border because they cannot see global variables."),
            scopeBoxes(r.scopes, r.symbols)]
          : [h("p", { class: "muted" }, "Every name the program declares, with its scope and the slot it uses in the VM."),
            h("table", { class: "grid" },
              h("thead", {}, h("tr", {}, ...["Name", "Kind", "Type", "Scope", "Line", "Slot"].map((x) => h("th", {}, x)))),
              h("tbody", {}, ...r.symbols.map((s) => h("tr", {}, h("td", { class: "mono" }, s.name), h("td", {}, s.kind), h("td", { class: "mono" }, s.type), h("td", {}, s.scope), h("td", { class: "num" }, s.line), h("td", { class: "num" }, s.slot ?? "")))))]);
        return;
      }
      case "Bytecode": {
        const b = codeStage === "after" ? r.optimizedBytecode : r.bytecode;
        clear(panel,
          h("div", { class: "view-switches" }, segmented("Which bytecode", [["after", "After optimization"], ["before", "Before optimization"]], codeStage, (v) => { codeStage = v; renderPanel(); })),
          b ? bytecodeView(b, codeStage === "after" ? "This is what the VM runs." : "Straight from code generation, before the optimizer.") : notCompiled(r));
        return;
      }
      case "Control flow": {
        const b = codeStage === "after" ? r.optimizedBytecode : r.bytecode;
        if (!b) { clear(panel, notCompiled(r)); return; }
        const chunks = [b.main, ...b.functions];
        const chunk = chunks.find((c) => c.name === cfgChunk) ?? b.main;
        const pick = h("select", { "aria-label": "Function", onchange: (e: Event) => { cfgChunk = (e.target as HTMLSelectElement).value; renderPanel(); } },
          ...chunks.map((c) => h("option", { value: c.name, selected: c === chunk }, c.name === "main" ? "Top-level code" : `func ${c.name}`)));
        clear(panel,
          h("div", { class: "view-switches" }, pick,
            segmented("Which bytecode", [["after", "After optimization"], ["before", "Before optimization"]], codeStage, (v) => { codeStage = v; renderPanel(); })),
          h("p", { class: "muted" }, "The bytecode split into basic blocks: straight runs of instructions that always execute together. Arrows are the jumps between them."),
          cfgDiagram(chunk));
        return;
      }
      case "Step through": {
        if (!r.ok || !r.optimizedBytecode) { clear(panel, notCompiled(r)); return; }
        clear(panel, h("p", { class: "muted" }, "Run the program one VM instruction at a time. The current source line is highlighted in the editor."),
          stepper(r.optimizedBytecode, (line) => editor.markLine(line)));
        return;
      }
      case "AI fix":
        clear(panel, fixPanel.el);
        panel.classList.add("tall");
        return;
      case "Optimizations":
        clear(panel, !r.ok ? notCompiled(r) : [
          h("p", { class: "big-compare" }, h("strong", {}, `${r.instructionCount!.before} to ${r.instructionCount!.after}`), " instructions after optimization"),
          r.optimizations.length
            ? h("ul", { class: "opt-list" }, ...r.optimizations.map((o) => h("li", {}, o)))
            : h("p", { class: "muted" }, "Nothing to optimize in this program. Try the \"Optimizer demo\" sample."),
        ]);
        return;
    }
  }

  function notCompiled(r: CompileAndRunResult) {
    return h("p", { class: "muted" }, `No bytecode: compilation stopped in the ${r.stoppedAt} phase.`);
  }

  function load(code: string, title?: string) {
    editor.setValue(code);
    sourceLabel.textContent = title ? title : "";
    compileNow();
  }

  renderTabs();
  sourceLabel.textContent = EXAMPLES[0].name;

  const el = h("section", { class: "compiler-view" },
    pipeline,
    h("div", { class: "col" },
      h("div", { class: "toolbar" }, select, runBtn, stopBtn, kwHost, sourceLabel),
      editorHost,
      h("p", { class: "hint" }, "Errors are underlined as you type. Press Ctrl+Enter to compile and run."),
      h("div", { class: "problems-head" }, h("h3", {}, "Problems"), fixBtn), problems,
      h("h3", {}, "Output"), output),
    h("div", { class: "col" }, tabs, panel));

  compileNow();
  return { el, load };
}

function bytecodeView(b: Bytecode, title: string): HTMLElement[] {
  const chunks = [b.main, ...b.functions];
  return [h("p", { class: "muted" }, title),
    ...chunks.map((c) => h("details", { open: true, class: "chunk" },
      h("summary", {}, c.name === "main" ? "main (top-level code)" : `func ${c.name}`, h("span", { class: "muted" }, `, ${c.code.length} instructions, ${c.nlocals} local slots`)),
      h("pre", { class: "code" }, disassemble(c).join("\n"))))];
}
