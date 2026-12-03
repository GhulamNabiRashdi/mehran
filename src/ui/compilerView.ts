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
import type { EditorState } from "@codemirror/state";
import { activeFile, addFile, cleanName, FILES_KEY, loadFiles, MAX_FILE_CHARS, MAX_FILES, removeFile, renameFile, restoreFile, saveFiles, type KeyValueStore, type MFile } from "./files.ts";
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

export interface CompilerView {
  el: HTMLElement;
  /** Replaces the code of the file that is open now. */
  load: (code: string, title?: string) => void;
  /** Opens code in a new file tab. */
  open: (code: string, name: string) => void;
}

// localStorage, or null where the browser does not allow it (some private modes and embeds).
function browserStore(): KeyValueStore | null {
  try {
    const s = window.localStorage;
    const k = "mehran-test";
    s.setItem(k, "1");
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}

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

  // Files: every program is a tab, saved in this browser as you type.
  const store = browserStore();
  const files = loadFiles(store, EXAMPLES[0].code);
  const editorStates = new Map<string, EditorState>(); // each file keeps its own cursor and undo history
  let saveTimer = 0;
  let warnedStorage = false;
  let renamingId = ""; // the tab whose name is being edited in place
  let lastClosed: { file: MFile; index: number } | null = null;
  const fileTabs = h("div", { class: "file-tabs", role: "tablist", "aria-label": "Open files" });
  const fileStatus = h("span", { class: "file-status", role: "status" });
  const picker = h("input", { type: "file", accept: ".mehran,.mhr,.txt,text/plain", multiple: true, hidden: true }) as HTMLInputElement;

  const editorHost = h("div", { class: "editor-wrap" });
  const editor = createEditor(editorHost, activeFile(files).code, () => compileNow(), () => {
    activeFile(files).code = editor.getValue();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(persist, 400);
  });
  editor.onSave(downloadFile);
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
  // The fix goes back into the file it was made for, even if another tab is open now.
  let fixFileId = "";
  const fixPanel = createFixPanel((code, title) => {
    if (files.active !== fixFileId) {
      if (files.files.some((f) => f.id === fixFileId)) switchTo(fixFileId, false);
      else { open(code, title); return; }
    }
    load(code, title);
  });
  const fixBtn = h("button", { class: "primary fix-btn", hidden: true }, "Fix with AI");
  fixBtn.addEventListener("click", () => {
    fixFileId = files.active;
    view = "AI fix";
    renderTabs();
    renderPanel();
    fixPanel.start(editor.getValue());
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  const panel = h("div", { class: "phase-panel" });

  select.addEventListener("change", () => {
    const ex = EXAMPLES[Number(select.value)];
    select.value = "";
    if (!ex) return;
    // A sample opens in its own tab; if that sample is already open and unchanged, go to it.
    const same = files.files.find((f) => f.name === cleanName(ex.name) && f.code === ex.code);
    if (same) switchTo(same.id);
    else open(ex.code, ex.name);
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
    if (title) say(title);
    compileNow();
  }

  // ---- files ----
  function say(text: string, bad = false, action?: [string, () => void]) {
    clear(fileStatus, text, action ? h("button", { class: "link status-action", onclick: action[1] }, action[0]) : null);
    fileStatus.classList.toggle("bad", bad);
  }

  function persist() {
    clearTimeout(saveTimer);
    activeFile(files).code = editor.getValue();
    if (saveFiles(store, files) || warnedStorage) return;
    warnedStorage = true;
    say(store ? "This browser's storage is full, so changes are not being saved. Use Save to download your files." : "This browser does not allow saving here. Use Save to download your files.", true);
  }

  function renderFiles() {
    clear(fileTabs, ...files.files.map((f) => {
      const on = f.id === files.active;
      if (f.id === renamingId) return h("div", { class: "file-tab on renaming" }, renameBox(f));
      return h("div", { class: on ? "file-tab on" : "file-tab" },
        h("button", { class: "file-name", role: "tab", "aria-selected": String(on), title: on ? "Double-click to rename" : f.name,
          onclick: () => { if (!on) switchTo(f.id); }, ondblclick: () => { if (on) renameActive(); } }, f.name),
        h("button", { class: "file-close", "aria-label": `Close ${f.name}`, title: "Close", onclick: () => closeFile(f.id) }, "×"));
    }));
    const box = fileTabs.querySelector(".rename-box") as HTMLInputElement | null;
    if (box) { box.focus(); box.select(); }
    (fileTabs.querySelector(".file-tab.on") as HTMLElement | null)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  // Rename in place: the tab's name becomes a text box. Enter or clicking away saves, Escape cancels.
  function renameBox(f: MFile): HTMLElement {
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      renamingId = "";
      const wanted = input.value.trim();
      if (keep && wanted && wanted + ".mehran" !== f.name) {
        const name = renameFile(files, f.id, wanted);
        persist();
        say(`Renamed to ${name}`);
      }
      renderFiles();
    };
    const input = h("input", { class: "rename-box", type: "text", value: f.name.replace(/\.mehran$/, ""), maxlength: 52, "aria-label": "New file name", spellcheck: "false",
      onkeydown: (e: Event) => {
        const k = (e as KeyboardEvent).key;
        if (k === "Enter") { e.preventDefault(); finish(true); editor.view.focus(); }
        else if (k === "Escape") { e.preventDefault(); finish(false); editor.view.focus(); }
      },
      onblur: () => finish(true) }) as HTMLInputElement;
    input.style.width = `${Math.max(8, input.value.length + 2)}ch`;
    input.addEventListener("input", () => { input.style.width = `${Math.max(8, input.value.length + 2)}ch`; });
    return input;
  }

  function switchTo(id: string, run = true) {
    if (id === files.active) return;
    activeFile(files).code = editor.getValue();
    editorStates.set(files.active, editor.snapshot());
    files.active = id;
    const f = activeFile(files);
    editor.show(editorStates.get(id) ?? f.code);
    persist();
    renderFiles();
    say("");
    if (run) compileNow();
  }

  function open(code: string, name: string) {
    activeFile(files).code = editor.getValue();
    editorStates.set(files.active, editor.snapshot());
    const f = addFile(files, name, code);
    if (!f) { say(`You can have up to ${MAX_FILES} files open. Close one first.`, true); return; }
    editor.show(f.code);
    persist();
    renderFiles();
    say("");
    compileNow();
  }

  function newFile() {
    open("", "untitled");
    editor.view.focus();
  }

  function renameActive() {
    renamingId = files.active;
    say("Type the new name, then press Enter (Escape cancels).");
    renderFiles();
  }

  function closeFile(id: string) {
    const f = files.files.find((x) => x.id === id);
    if (!f) return;
    // No "are you sure?" box (browsers can block those): closing is instant, and Undo brings the file back.
    const wasActive = id === files.active;
    activeFile(files).code = editor.getValue();
    lastClosed = { file: { ...f }, index: files.files.indexOf(f) };
    editorStates.delete(id);
    const before = files.active;
    const next = removeFile(files, id);
    if (files.active !== before || wasActive) editor.show(editorStates.get(next.id) ?? next.code);
    persist();
    renderFiles();
    say(`Closed ${f.name}.`, false, f.code.trim() ? ["Undo", undoClose] : undefined);
    if (wasActive) compileNow();
  }

  function undoClose() {
    if (!lastClosed) return;
    activeFile(files).code = editor.getValue();
    editorStates.set(files.active, editor.snapshot());
    const f = restoreFile(files, lastClosed.file, lastClosed.index);
    lastClosed = null;
    editor.show(f.code);
    persist();
    renderFiles();
    say(`Opened ${f.name} again`);
    compileNow();
  }

  function downloadFile() {
    const f = activeFile(files);
    f.code = editor.getValue();
    const url = URL.createObjectURL(new Blob([f.code], { type: "text/plain;charset=utf-8" }));
    const a = h("a", { href: url, download: f.name }) as HTMLAnchorElement;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    persist();
    say(`Saved ${f.name} to your Downloads folder`);
  }

  picker.addEventListener("change", async () => {
    const chosen = Array.from(picker.files ?? []);
    picker.value = ""; // so the same file can be opened again
    const skipped: string[] = [];
    let opened = 0;
    for (const file of chosen) {
      if (file.size > MAX_FILE_CHARS * 4) { skipped.push(`${file.name} (too big)`); continue; }
      const text = await file.text().catch(() => null);
      if (text === null || text.includes("\u0000")) { skipped.push(`${file.name} (not a text file)`); continue; }
      if (text.length > MAX_FILE_CHARS) { skipped.push(`${file.name} (too big)`); continue; }
      if (files.files.length >= MAX_FILES) { skipped.push(`${file.name} (too many files open)`); continue; }
      open(text, file.name);
      opened++;
    }
    if (skipped.length) say(`Could not open: ${skipped.join(", ")}`, true);
    else if (opened) say(opened === 1 ? `Opened ${activeFile(files).name}` : `Opened ${opened} files`);
  });

  window.addEventListener("beforeunload", persist);

  // The site open in two browser tabs: when the other tab saves, take its files, so neither
  // tab overwrites the other's work with an old copy.
  window.addEventListener("storage", (e) => {
    if (e.key !== FILES_KEY || !e.newValue) return;
    const fresh = loadFiles(store, "");
    const keep = files.active;
    files.files = fresh.files;
    files.active = files.files.some((f) => f.id === keep) ? keep : fresh.active;
    for (const [id, st] of editorStates) {
      const f = files.files.find((x) => x.id === id);
      if (!f || f.code !== st.doc.toString()) editorStates.delete(id);
    }
    const f = activeFile(files);
    const changed = f.code !== editor.getValue();
    if (changed || files.active !== keep) editor.show(f.code);
    renderFiles();
    if (changed || files.active !== keep) compileNow();
  });

  // Ctrl+S anywhere on this page (not only inside the editor) saves the file instead of the web page.
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s" && el.isConnected) {
      e.preventDefault();
      if (!editorHost.contains(e.target as Node)) downloadFile();
    }
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") persist(); });

  const fileBar = h("div", { class: "file-bar" },
    fileTabs,
    h("div", { class: "file-actions" },
      h("button", { onclick: newFile, title: "Start a new, empty file" }, "New"),
      h("button", { onclick: () => picker.click(), title: "Open .mehran or .txt files from your computer" }, "Open"),
      h("button", { onclick: downloadFile, title: "Download this file (Ctrl+S)" }, "Save"),
      h("button", { onclick: renameActive, title: "Rename this file" }, "Rename")),
    picker);

  renderTabs();
  renderFiles();

  const el = h("section", { class: "compiler-view" },
    pipeline,
    h("div", { class: "col" },
      h("div", { class: "toolbar" }, select, runBtn, stopBtn, kwHost),
      fileBar,
      editorHost,
      h("p", { class: "hint" }, "Errors are underlined as you type. Ctrl+Enter compiles and runs; Ctrl+S saves the file to your computer. Your files are also kept in this browser automatically. ", fileStatus),
      h("div", { class: "problems-head" }, h("h3", {}, "Problems"), fixBtn), problems,
      h("h3", {}, "Output"), output),
    h("div", { class: "col" }, tabs, panel));

  compileNow();
  return { el, load, open };
}

function bytecodeView(b: Bytecode, title: string): HTMLElement[] {
  const chunks = [b.main, ...b.functions];
  return [h("p", { class: "muted" }, title),
    ...chunks.map((c) => h("details", { open: true, class: "chunk" },
      h("summary", {}, c.name === "main" ? "main (top-level code)" : `func ${c.name}`, h("span", { class: "muted" }, `, ${c.code.length} instructions, ${c.nlocals} local slots`)),
      h("pre", { class: "code" }, disassemble(c).join("\n"))))];
}
