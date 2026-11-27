// The syntax tree, two ways (a drawn diagram or an indented outline), and in two states:
//  - "Parser": exactly what the parser built. Only structure: no types, no slots.
//  - "After semantic analysis": the same tree, annotated by the checker with each
//    expression's type, each variable's slot, and which function each call resolves to.
//    Semantic analysis does not build a new tree; it decorates this one.
// Nodes where the compiler reported an error are drawn in red.

import type { Expr, Program, Stmt } from "../compiler/ast.ts";
import { typeToString } from "../compiler/ast.ts";
import type { CompileError } from "../compiler/errors.ts";
import { clear, h, svg } from "./dom.ts";

export interface DNode {
  label: string;
  note?: string; // the annotation added by semantic analysis
  edge?: string; // the role of this child in its parent (cond, then, body...)
  leaf: boolean;
  error?: string;
  children: DNode[];
}

type ErrIndex = Map<string, string>;
const at = (n: { line: number; col: number }) => `${n.line}:${n.col}`;

export function buildTree(p: Program, annotated: boolean, errors: CompileError[]): DNode {
  const errs: ErrIndex = new Map();
  if (annotated) for (const e of errors) if (e.severity === "error" && e.phase === "semantic") errs.set(`${e.line}:${e.col}`, e.message);
  const fnNames = new Map<number, string>();
  p.body.forEach((s) => { if (s.kind === "FuncDecl" && s.index !== undefined) fnNames.set(s.index, s.name); });

  const node = (label: string, children: (DNode | null)[], extra: Partial<DNode> = {}): DNode => {
    const kids = children.filter((c): c is DNode => c !== null);
    return { label, children: kids, leaf: kids.length === 0, ...extra };
  };
  const role = (edge: string, d: DNode | null) => (d ? { ...d, edge } : null);
  const errOf = (n: { line: number; col: number }) => errs.get(at(n));
  const ty = (e: Expr) => (annotated && e.ty ? typeToString(e.ty) : undefined);
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(", ") || undefined;

  function stmt(s: Stmt): DNode {
    switch (s.kind) {
      case "FuncDecl":
        return node(`func ${s.name}`, s.body.body.map(stmt), {
          note: annotated ? `(${s.params.map((p) => typeToString(p.type)).join(", ")}) -> ${typeToString(s.returnType)}${s.nlocals !== undefined ? `, ${s.nlocals} slots` : ""}` : undefined,
          error: errOf(s),
        });
      case "StructDecl": return node(`struct ${s.name}`, s.fields.map((f) => node(`${f.name}: ${typeToString(f.type)}`, [])));
      case "Let": return node(`let ${s.name}${s.typeAnn ? `: ${typeToString(s.typeAnn)}` : ""}`, [expr(s.init)], {
        note: annotated && s.slot !== undefined ? join(`slot ${s.slot}`, s.unused ? "never used" : undefined) : undefined, error: errOf(s) });
      case "If": return node("if", [role("cond", expr(s.cond)), role("then", stmt(s.then)), s.else ? role("else", stmt(s.else)) : null]);
      case "While": return node("while", [role("cond", expr(s.cond)), role("body", stmt(s.body))]);
      case "For": return node(`for ${s.varName} in`, [role("iter", expr(s.iter)), role("body", stmt(s.body))], {
        note: annotated && s.slotVar !== undefined ? `slot ${s.slotVar}` : undefined, error: errOf(s) });
      case "Return": return node("return", [s.value ? expr(s.value) : null], { error: errOf(s) });
      case "Block": return node("block", s.body.map(stmt));
      case "ExprStmt": return expr(s.expr);
    }
  }

  function expr(e: Expr): DNode {
    const error = errOf(e);
    switch (e.kind) {
      case "IntLit": case "FloatLit": return node(String(e.value), [], { note: ty(e), error });
      case "StringLit": return node(JSON.stringify(e.value), [], { note: ty(e), error });
      case "BoolLit": return node(String(e.value), [], { note: ty(e), error });
      case "Ident": return node(e.name, [], { note: join(ty(e), annotated && e.slot !== undefined ? `slot ${e.slot}` : undefined), error });
      case "ArrayLit": return node("[ ]", e.elements.map(expr), { note: ty(e), error });
      case "Binary": return node(e.op, [expr(e.left), expr(e.right)], { note: ty(e), error });
      case "Unary": return node(e.op, [expr(e.operand)], { note: ty(e), error });
      case "Call": {
        const name = e.callee.kind === "Ident" ? e.callee.name : "?";
        const target = !annotated ? undefined : e.builtin ? "built-in" : e.fnIndex !== undefined ? `calls #${e.fnIndex} ${fnNames.get(e.fnIndex) ?? ""}`.trim() : undefined;
        return node(`${name}( )`, e.args.map(expr), { note: join(e.ty && e.ty.kind !== "void" ? ty(e) : undefined, target), error });
      }
      case "Index": return node("[ ] index", [role("array", expr(e.target)), role("index", expr(e.index))], { note: ty(e), error });
      case "Assign": return node("=", [role("target", expr(e.target)), role("value", expr(e.value))], { error });
      case "StructLit": return node(`${e.name} { }`, e.fields.map((f) => role(f.name, expr(f.value))), { note: ty(e), error });
      case "Field": return node(`.${e.field}`, [expr(e.target)], { note: join(ty(e), annotated && e.fieldIndex !== undefined ? `field ${e.fieldIndex}` : undefined), error });
    }
  }

  return node("program", p.body.map(stmt));
}

export function countErrors(n: DNode): number {
  return (n.error ? 1 : 0) + n.children.reduce((k, c) => k + countErrors(c), 0);
}

// ---------- outline ----------
export function outline(root: DNode): HTMLElement {
  const render = (n: DNode): HTMLElement => {
    const label = h("span", { class: n.error ? "node-label node-err" : "node-label" },
      n.edge ? h("span", { class: "edge-name" }, `${n.edge}: `) : null,
      n.label,
      n.note ? h("span", { class: "node-type" }, `  ${n.note}`) : null);
    const tip = n.error ? { title: n.error } : {};
    if (n.leaf) return h("div", { class: "leaf", ...tip }, label);
    return h("details", { open: true, ...tip }, h("summary", {}, label), h("div", { class: "kids" }, ...n.children.map(render)));
  };
  return h("div", { class: "ast" }, ...root.children.map(render));
}

// ---------- diagram ----------
// A simple tidy-tree layout: every subtree gets the width it needs, a parent sits centred
// over its children. Inner nodes are rectangles and leaves are rounded, as in railroad
// diagrams (non-terminals and terminals). Click a node to fold or unfold it.
const CHAR = 7.4, PAD = 20, GAP_X = 14, LEVEL = 74, H1 = 28, H2 = 42;

interface Placed { n: DNode; x: number; y: number; w: number; hgt: number; kids: Placed[]; folded: boolean }

export function diagram(root: DNode): HTMLElement {
  const folded = new Set<DNode>();
  let zoom = 1;
  const host = h("div", { class: "tree-canvas" });
  const zoomLabel = h("span", { class: "muted small" });
  const tools = h("div", { class: "tree-tools" },
    h("button", { onclick: () => setZoom(zoom - 0.15), "aria-label": "Zoom out" }, "−"),
    zoomLabel,
    h("button", { onclick: () => setZoom(zoom + 0.15), "aria-label": "Zoom in" }, "+"),
    h("button", { onclick: () => fit() }, "Fit"),
    h("button", { onclick: () => toggleLarge() }, "Enlarge"),
    h("button", { onclick: () => { folded.clear(); draw(); } }, "Unfold all"),
    h("span", { class: "muted small" }, "Click a node to fold it. Hover a red node to see its error."));

  let rootX = 0, natural = 0;
  function setZoom(z: number) { zoom = Math.min(2, Math.max(0.4, z)); draw(); }
  // Shrink a wide tree to fit the panel (not below 45%), then centre the root.
  function fit() {
    const avail = host.clientWidth - 4;
    if (avail <= 0) return;
    zoom = Math.min(1, Math.max(0.45, avail / natural));
    draw();
    host.scrollLeft = Math.max(0, rootX * zoom - avail / 2);
  }

  const labelW = (n: DNode) => Math.max(n.label.length, (n.note ?? "").length * 0.92, (n.edge ?? "").length) * CHAR + PAD;

  function place(n: DNode, depth: number): Placed {
    const isFolded = folded.has(n) && !n.leaf;
    const kids = isFolded ? [] : n.children.map((c) => place(c, depth + 1));
    const own = labelW(n);
    const kidsW = kids.reduce((s, k) => s + k.w, 0) + GAP_X * Math.max(0, kids.length - 1);
    const w = Math.max(own, kidsW);
    return { n, x: 0, y: depth * LEVEL, w, hgt: n.note ? H2 : H1, kids, folded: isFolded };
  }
  function position(p: Placed, left: number) {
    const kidsW = p.kids.reduce((s, k) => s + k.w, 0) + GAP_X * Math.max(0, p.kids.length - 1);
    let x = left + (p.w - kidsW) / 2;
    for (const k of p.kids) { position(k, x); x += k.w + GAP_X; }
    p.x = left + p.w / 2;
  }

  function draw() {
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    const top = place(root, 0);
    position(top, 0);
    let maxY = 0;
    const walk = (p: Placed) => { maxY = Math.max(maxY, p.y + p.hgt); p.kids.forEach(walk); };
    walk(top);
    const W = top.w + 32, H = maxY + 32;
    natural = W;
    rootX = top.x + 16;
    const g = svg("g", { transform: "translate(16,16)" });
    const edges = svg("g", { class: "t-edges" });
    const nodes = svg("g", {});
    const visit = (p: Placed) => {
      for (const k of p.kids) {
        const y1 = p.y + p.hgt, y2 = k.y, my = (y1 + y2) / 2;
        edges.append(svg("path", { d: `M${p.x} ${y1} C${p.x} ${my} ${k.x} ${my} ${k.x} ${y2}`, class: k.n.error ? "t-edge err" : "t-edge" }));
        if (k.n.edge) edges.append(svg("text", { x: k.x, y: y2 - 6, "text-anchor": "middle", class: "t-role" }, k.n.edge));
        visit(k);
      }
      const w = labelW(p.n) - 6;
      const cls = `t-node${p.n.leaf ? " leaf" : ""}${p.n.error ? " err" : ""}${p.folded ? " folded" : ""}`;
      const grp = svg("g", { class: cls, transform: `translate(${p.x - w / 2},${p.y})`, tabindex: p.n.leaf ? "-1" : "0", role: p.n.leaf ? "img" : "button", "aria-label": `${p.n.label}${p.n.note ? `, ${p.n.note}` : ""}${p.n.error ? `, error: ${p.n.error}` : ""}` });
      grp.append(svg("rect", { width: w, height: p.hgt, rx: p.n.leaf ? p.hgt / 2 : 3 }));
      grp.append(svg("text", { x: w / 2, y: 18, "text-anchor": "middle", class: "t-label" }, p.n.label + (p.folded ? ` (+${p.n.children.length})` : "")));
      if (p.n.note) grp.append(svg("text", { x: w / 2, y: 33, "text-anchor": "middle", class: "t-note" }, p.n.note));
      if (p.n.error) grp.append(svg("title", {}, p.n.error));
      if (!p.n.leaf) {
        const toggle = () => { if (folded.has(p.n)) folded.delete(p.n); else folded.add(p.n); draw(); };
        grp.addEventListener("click", toggle);
        grp.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " ") { e.preventDefault(); toggle(); } });
      }
      nodes.append(grp);
    };
    visit(top);
    g.append(edges, nodes);
    const s = svg("svg", { width: W * zoom, height: H * zoom, viewBox: `0 0 ${W} ${H}`, class: "tree-svg", role: "group", "aria-label": "Syntax tree diagram" }, g);
    clear(host, s);
  }

  // "Enlarge" shows the tree over the whole page, for a projector; Esc or the button closes it.
  const wrap = h("div", { class: "tree-diagram" }, tools, host);
  const enlargeBtn = tools.querySelectorAll("button")[3] as HTMLButtonElement;
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") toggleLarge(false); };
  function toggleLarge(force?: boolean) {
    const on = force ?? !wrap.classList.contains("large");
    wrap.classList.toggle("large", on);
    enlargeBtn.textContent = on ? "Close" : "Enlarge";
    if (on) document.addEventListener("keydown", onKey); else document.removeEventListener("keydown", onKey);
    zoom = 1;
    requestAnimationFrame(() => fit());
  }
  draw();
  requestAnimationFrame(() => { if (host.isConnected) fit(); });
  return wrap;
}
