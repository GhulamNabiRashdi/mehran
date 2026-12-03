// The code editor: CodeMirror 6 with Mehran syntax highlighting and live error
// underlines from our own compiler (the lexer, parser and checker run as you type).

import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { EditorState, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder, type DecorationSet } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { compile } from "../compiler/index.ts";
import { KEYWORDS, SINDHI, SINDHI_BUILTINS, TO_SINDHI } from "../compiler/lexer.ts";

const TYPES = new Set(["int", "float", "bool", "string"]);
const BUILTINS = new Set(["print", "len", "push", "str", "substr", "split", ...Object.keys(SINDHI_BUILTINS)]);

const mehran = StreamLanguage.define<{ afterStruct: boolean }>({
  name: "mehran",
  startState: () => ({ afterStruct: false }),
  token(stream, state) {
    if (stream.eatSpace()) return null;
    if (stream.match("//")) { stream.skipToEnd(); return "comment"; }
    if (stream.peek() === '"') {
      stream.next();
      let escaped = false;
      for (let ch = stream.next(); ch !== undefined && ch !== null; ch = stream.next()) {
        if (ch === '"' && !escaped) break;
        escaped = !escaped && ch === "\\";
      }
      return "string";
    }
    if (stream.match(/^\d+(\.\d+)?/)) return "number";
    const word = stream.match(/^[A-Za-z_][A-Za-z0-9_]*/) as RegExpMatchArray | null;
    if (word) {
      const w = word[0];
      if (state.afterStruct) { state.afterStruct = false; return "typeName"; }
      if (w === "struct" || w === "dhancho") { state.afterStruct = true; return "keyword"; }
      if (w === "true" || w === "false" || w === "sachmen" || w === "koormen") return "atom";
      if (TYPES.has(w)) return "typeName";
      if (KEYWORDS.has(w) || w in SINDHI) return "keyword";
      if (BUILTINS.has(w)) return "builtin";
      if (/^[A-Z]/.test(w)) return "typeName";
      return "variableName";
    }
    if (stream.match(/^(->|==|!=|<=|>=|[+\-*/%<>=])/)) return "operator";
    stream.next();
    return "punctuation";
  },
});

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: "var(--syn-keyword)", fontWeight: "600" },
  { tag: t.typeName, color: "var(--syn-type)" },
  { tag: t.string, color: "var(--syn-string)" },
  { tag: t.number, color: "var(--syn-number)" },
  { tag: t.atom, color: "var(--syn-number)" },
  { tag: t.comment, color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: t.standard(t.variableName), color: "var(--syn-builtin)" },
  { tag: t.operator, color: "var(--syn-operator)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "var(--editor-bg)", color: "var(--ink)" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "20px" },
  ".cm-content": { caretColor: "var(--ink)", padding: "10px 0" },
  ".cm-cursor": { borderLeftColor: "var(--ink)" },
  ".cm-gutters": { backgroundColor: "var(--code-bg)", color: "var(--gutter-ink)", borderRight: "1px solid var(--line)" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-stepLine": { backgroundColor: "var(--blue-soft)", boxShadow: "inset 3px 0 0 var(--blue)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--active-line)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--selection) !important" },
  "&.cm-focused": { outline: "none" },
  ".cm-tooltip": { backgroundColor: "var(--panel)", color: "var(--ink)", border: "1px solid var(--line)" },
  ".cm-tooltip-lint": { fontFamily: "var(--mono)", fontSize: "12.5px" },
  ".cm-diagnostic-error": { borderLeftColor: "var(--bad)" },
  ".cm-diagnostic-warning": { borderLeftColor: "var(--warn)" },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "underline wavy var(--bad)", textUnderlineOffset: "3px" },
  ".cm-lintRange-warning": { backgroundImage: "none", textDecoration: "underline wavy var(--warn)", textUnderlineOffset: "3px" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--accent)", color: "var(--on-blue)" },
});

// Position of line:col in the document, and the end of the word that starts there.
export function rangeAt(doc: Text, line: number, col: number): { from: number; to: number } {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  const from = Math.min(l.from + Math.max(col - 1, 0), l.to);
  let to = from;
  const text = doc.sliceString(from, l.to);
  const m = text.match(/^("[^"]*"?|[A-Za-z0-9_.]+|->|==|!=|<=|>=|\S)/);
  to = from + (m ? m[0].length : 0);
  if (to > from) return { from, to };
  // At the end of a line (for example a missing '}'): underline the character before it.
  return { from: Math.max(l.from, from - 1), to: l.to };
}

const mehranLinter = linter((view) => {
  const doc = view.state.doc;
  const r = compile(doc.toString());
  return r.errors.filter((e) => e.line > 0).map((e): Diagnostic => {
    const { from, to } = rangeAt(doc, e.line, e.col);
    return { from, to, severity: e.severity, message: `${e.phase}: ${e.message}`, source: "Mehran" };
  });
}, { delay: 350 });

const WORDS = [...KEYWORDS, ...BUILTINS, ...Object.keys(SINDHI)].map((label) => ({
  label, type: BUILTINS.has(label) ? "function" : TYPES.has(label) ? "type" : "keyword",
  detail: SINDHI[label] ?? SINDHI_BUILTINS[label] ?? TO_SINDHI[label],
}));
function complete(ctx: CompletionContext) {
  const word = ctx.matchBefore(/[A-Za-z_]\w*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  return { from: word.from, options: WORDS };
}

// The line the step-by-step view is on, highlighted in the editor.
const setStepLine = StateEffect.define<number | null>();
const stepLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setStepLine)) continue;
      if (e.value === null || e.value < 1 || e.value > tr.state.doc.lines) return Decoration.none;
      const line = tr.state.doc.line(e.value);
      deco = Decoration.set([Decoration.line({ class: "cm-stepLine" }).range(line.from)]);
    }
    if (tr.docChanged) return Decoration.none;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export interface Editor {
  view: EditorView;
  getValue: () => string;
  setValue: (code: string) => void;
  jumpTo: (line: number, col: number) => void;
  markLine: (line: number | null) => void;
  /** Saves the editor's whole state (text, cursor, undo history), to come back to a file later. */
  snapshot: () => EditorState;
  /** Shows a saved state again, or a fresh one for new code (with its own undo history). */
  show: (state: EditorState | string) => void;
  /** Ctrl+S / Cmd+S calls this instead of the browser's "save page". */
  onSave: (fn: () => void) => void;
}

export function createEditor(parent: HTMLElement, initial: string, onRun: () => void, onChange: () => void): Editor {
  let save = () => {};
  const makeState = (doc: string) => EditorState.create({
      doc,
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), history(), drawSelection(), indentOnInput(),
        bracketMatching(), closeBrackets(), highlightActiveLine(), autocompletion({ override: [complete] }),
        mehran, syntaxHighlighting(highlight), theme, lintGutter(), mehranLinter, stepLineField,
        EditorState.tabSize.of(4),
        keymap.of([
          { key: "Mod-Enter", run: () => { onRun(); return true; } },
          { key: "Mod-s", run: () => { save(); return true; }, preventDefault: true },
          ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab,
        ]),
        EditorView.updateListener.of((u) => { if (u.docChanged) onChange(); }),
        EditorView.contentAttributes.of({ "aria-label": "Mehran code" }),
        placeholder("Write Mehran code here, for example: print(\"Hello, Mehran\")"),
      ],
    });
  const view = new EditorView({ parent, state: makeState(initial) });
  return {
    view,
    getValue: () => view.state.doc.toString(),
    setValue: (code) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code }, selection: { anchor: 0 } }),
    jumpTo: (line, col) => {
      if (line < 1) return;
      const { from, to } = rangeAt(view.state.doc, line, col);
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      view.focus();
    },
    markLine: (line) => {
      const effects: StateEffect<unknown>[] = [setStepLine.of(line)];
      if (line !== null && line >= 1 && line <= view.state.doc.lines) effects.push(EditorView.scrollIntoView(view.state.doc.line(line).from, { y: "nearest" }));
      view.dispatch({ effects });
    },
    snapshot: () => view.state,
    show: (state) => view.setState(typeof state === "string" ? makeState(state) : state),
    onSave: (fn) => { save = fn; },
  };
}
