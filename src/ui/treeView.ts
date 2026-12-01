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

export type NodeKind = "root" | "decl" | "ctrl" | "op" | "lit" | "name";

export interface DNode {
  label: string;
  kind?: NodeKind; // colours the diagram: declarations, control flow, operations, values, names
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
    return { label, children: kids, leaf: kids.length === 0, kind: "op", ...extra };
  };
  const role = (edge: string, d: DNode | null) => (d ? { ...d, edge } : null);
  const errOf = (n: { line: number; col: number }) => errs.get(at(n));
  const ty = (e: Expr) => (annotated && e.ty ? typeToString(e.ty) : undefined);
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(", ") || undefined;

  function stmt(s: Stmt): DNode {
    switch (s.kind) {
      case "FuncDecl":
        return node(`func ${s.name}`, s.body.body.map(stmt), { kind: "decl",
          note: annotated ? `(${s.params.map((p) => typeToString(p.type)).join(", ")}) -> ${typeToString(s.returnType)}${s.nlocals !== undefined ? `, ${s.nlocals} slots` : ""}` : undefined,
          error: errOf(s),
        });
      case "StructDecl": return node(`struct ${s.name}`, s.fields.map((f) => node(`${f.name}: ${typeToString(f.type)}`, [], { kind: "name" })), { kind: "decl" });
      case "Let": return node(`let ${s.name}${s.typeAnn ? `: ${typeToString(s.typeAnn)}` : ""}`, [expr(s.init)], { kind: "decl",
        note: annotated && s.slot !== undefined ? join(`slot ${s.slot}`, s.unused ? "never used" : undefined) : undefined, error: errOf(s) });
      case "If": return node("if", [role("cond", expr(s.cond)), role("then", stmt(s.then)), s.else ? role("else", stmt(s.else)) : null], { kind: "ctrl" });
      case "While": return node("while", [role("cond", expr(s.cond)), role("body", stmt(s.body))], { kind: "ctrl" });
      case "For": return node(`for ${s.varName} in`, [role("iter", expr(s.iter)), role("body", stmt(s.body))], { kind: "ctrl",
        note: annotated && s.slotVar !== undefined ? `slot ${s.slotVar}` : undefined, error: errOf(s) });
      case "Return": return node("return", [s.value ? expr(s.value) : null], { kind: "ctrl", error: errOf(s) });
      case "Break": return node("break", [], { kind: "ctrl", error: errOf(s) });
      case "Block": return node("block", s.body.map(stmt), { kind: "ctrl" });
      case "ExprStmt": return expr(s.expr);
    }
  }

  function expr(e: Expr): DNode {
    const error = errOf(e);
    switch (e.kind) {
      case "IntLit": case "FloatLit": return node(String(e.value), [], { kind: "lit", note: ty(e), error });
      case "StringLit": return node(JSON.stringify(e.value), [], { kind: "lit", note: ty(e), error });
      case "BoolLit": return node(String(e.value), [], { kind: "lit", note: ty(e), error });
      case "Ident": return node(e.name, [], { kind: "name", note: join(ty(e), annotated && e.slot !== undefined ? `slot ${e.slot}` : undefined), error });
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

  return node("program", p.body.map(stmt), { kind: "root" });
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
// A tidy-tree layout: every subtree gets the room it needs and a parent sits centred
// on its children. It can grow downwards (the textbook picture) or to the right (text
// stays full size and the tree scrolls down, better for long programs on a projector).
// Colours say what each node is: declarations, control flow, operations, values, names.
// Text in amber is what semantic analysis added. Click a node to fold or unfold it.
const CHAR = 7.5, PAD = 26, H1 = 30, H2 = 46;
type Direction = "down" | "right";

interface Placed { n: DNode; x: number; y: number; w: number; hgt: number; span: number; depth: number; kids: Placed[]; folded: boolean }

const LEGEND: [NodeKind | "note" | "err", string][] = [
  ["decl", "declaration"], ["ctrl", "control flow"], ["op", "operation or call"],
  ["name", "name"], ["lit", "value"], ["note", "added by semantic analysis"], ["err", "error"],
];

export function diagram(root: DNode): HTMLElement {
  const folded = new Set<DNode>();
  let zoom = 1;
  let dir: Direction = "down";
  const host = h("div", { class: "tree-canvas" });
  const zoomLabel = h("span", { class: "muted small" });
  const dirBtns = (["down", "right"] as Direction[]).map((d) =>
    h("button", { class: d === dir ? "on" : "", "aria-pressed": String(d === dir), onclick: () => { dir = d; dirBtns.forEach((b, k) => { const on = (["down", "right"] as Direction[])[k] === dir; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }); zoom = 1; draw(); requestAnimationFrame(() => fit()); } },
      d === "down" ? "Top-down" : "Left-to-right"));
  const tools = h("div", { class: "tree-tools" },
    h("div", { class: "seg-switch", role: "group", "aria-label": "Tree direction" }, ...dirBtns),
    h("button", { onclick: () => setZoom(zoom - 0.15), "aria-label": "Zoom out" }, "−"),
    zoomLabel,
    h("button", { onclick: () => setZoom(zoom + 0.15), "aria-label": "Zoom in" }, "+"),
    h("button", { onclick: () => fit() }, "Fit"),
    h("button", { class: "enlarge", onclick: () => toggleLarge() }, "Enlarge"),
    h("button", { onclick: () => { folded.clear(); draw(); } }, "Unfold all"));
  const legend = h("div", { class: "tree-legend" },
    ...LEGEND.map(([k, text]) => h("span", { class: `lg lg-${k}` }, h("i", {}), text)),
    h("span", { class: "muted small" }, "Click a node to fold it; hover a red one for its error."));

  let rootX = 0, rootY = 0, naturalW = 0;
  function setZoom(z: number) { zoom = Math.min(2, Math.max(0.4, z)); draw(); }
  // Top-down: shrink a wide tree to fit (not below 55%) and centre the root.
  // Left-to-right: keep the text full size where possible; the tree scrolls down.
  function fit() {
    const avail = host.clientWidth - 4;
    if (avail <= 0) return;
    zoom = Math.min(1, Math.max(dir === "down" ? 0.55 : 0.7, avail / naturalW));
    draw();
    if (dir === "down") host.scrollLeft = Math.max(0, rootX * zoom - avail / 2);
    else { host.scrollLeft = 0; host.scrollTop = Math.max(0, rootY * zoom - host.clientHeight / 2); }
  }

  const labelW = (n: DNode) => Math.round(Math.max(n.label.length + 1, (n.note ?? "").length * 0.86) * CHAR + PAD);
  const nodeH = (n: DNode) => (n.note ? H2 : H1);

  function place(n: DNode, depth: number): Placed {
    const isFolded = folded.has(n) && !n.leaf;
    const kids = isFolded ? [] : n.children.map((c) => place(c, depth + 1));
    const w = labelW(n) + (isFolded ? 34 : 0), hgt = nodeH(n);
    const own = dir === "down" ? w : hgt;
    const gap = dir === "down" ? 16 : 12;
    const kidsSpan = kids.reduce((t, k) => t + k.span, 0) + gap * Math.max(0, kids.length - 1);
    return { n, x: 0, y: 0, w, hgt, span: Math.max(own, kidsSpan), depth, kids, folded: isFolded };
  }

  function draw() {
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    const top = place(root, 0);
    const gap = dir === "down" ? 16 : 12;
    // Depth positions: fixed rows going down; going right, each column is as wide as its widest node.
    const colW: number[] = [];
    const measure = (p: Placed) => { colW[p.depth] = Math.max(colW[p.depth] ?? 0, p.w); p.kids.forEach(measure); };
    measure(top);
    const depthAt = (d: number) => dir === "down" ? d * 92 : colW.slice(0, d).reduce((t, w) => t + w + 64, 0);
    const position = (p: Placed, start: number) => {
      const kidsSpan = p.kids.reduce((t, k) => t + k.span, 0) + gap * Math.max(0, p.kids.length - 1);
      let at = start + (p.span - kidsSpan) / 2;
      for (const k of p.kids) { position(k, at); at += k.span + gap; }
      const mid = start + p.span / 2;
      if (dir === "down") { p.x = mid - p.w / 2; p.y = depthAt(p.depth); }
      else { p.x = depthAt(p.depth); p.y = mid - p.hgt / 2; }
    };
    position(top, 0);
    let maxX = 0, maxY = 0;
    const walk = (p: Placed) => { maxX = Math.max(maxX, p.x + p.w); maxY = Math.max(maxY, p.y + p.hgt); p.kids.forEach(walk); };
    walk(top);
    const M = 24;
    const W = maxX + 2 * M, H = maxY + 2 * M;
    naturalW = W;
    rootX = top.x + top.w / 2 + M;
    rootY = top.y + top.hgt / 2 + M;

    const g = svg("g", { transform: `translate(${M},${M})` });
    const edges = svg("g", { class: "t-edges" });
    const roles = svg("g", {});
    const nodes = svg("g", {});
    const visit = (p: Placed) => {
      for (const k of p.kids) {
        let d: string, rx: number, ry: number;
        if (dir === "down") {
          const x1 = p.x + p.w / 2, y1 = p.y + p.hgt, x2 = k.x + k.w / 2, y2 = k.y, my = (y1 + y2) / 2;
          d = `M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
          rx = x2; ry = y2 - 12;
        } else {
          const x1 = p.x + p.w, y1 = p.y + p.hgt / 2, x2 = k.x, y2 = k.y + k.hgt / 2, mx = (x1 + x2) / 2;
          d = `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
          rx = x2 - 30; ry = y2;
        }
        edges.append(svg("path", { d, class: `t-edge${k.n.error ? " err" : ""}` }));
        if (k.n.edge) {
          const tw = k.n.edge.length * 6.2 + 12;
          const cx = dir === "down" ? rx : rx - tw / 2 + 18;
          roles.append(svg("g", { class: "t-role", transform: `translate(${cx - tw / 2},${ry - 8})` },
            svg("rect", { width: tw, height: 16, rx: 8 }),
            svg("text", { x: tw / 2, y: 11.5, "text-anchor": "middle" }, k.n.edge)));
        }
        visit(k);
      }
      const cls = `t-node k-${p.n.kind ?? "op"}${p.n.leaf ? " leaf" : ""}${p.n.error ? " err" : ""}${p.folded ? " folded" : ""}`;
      const grp = svg("g", { class: cls, transform: `translate(${p.x},${p.y})`, tabindex: p.n.leaf ? "-1" : "0", role: p.n.leaf ? "img" : "button", "aria-label": `${p.n.label}${p.n.note ? `, ${p.n.note}` : ""}${p.n.error ? `, error: ${p.n.error}` : ""}` });
      grp.append(svg("rect", { width: p.w, height: p.hgt, rx: p.n.leaf ? p.hgt / 2 : 9 }));
      grp.append(svg("text", { x: p.w / 2, y: 19.5, "text-anchor": "middle", class: "t-label" }, p.n.label));
      if (p.folded) {
        grp.append(svg("rect", { x: p.w - 32, y: 7, width: 26, height: 16, rx: 8, class: "t-badge" }));
        grp.append(svg("text", { x: p.w - 19, y: 18.5, "text-anchor": "middle", class: "t-badge-text" }, `+${p.n.children.length}`));
      }
      if (p.n.note) grp.append(svg("text", { x: p.w / 2, y: 36, "text-anchor": "middle", class: "t-note" }, p.n.note));
      if (p.n.error) grp.append(svg("title", {}, p.n.error));
      if (!p.n.leaf) {
        const toggle = () => { if (folded.has(p.n)) folded.delete(p.n); else folded.add(p.n); draw(); };
        grp.addEventListener("click", toggle);
        grp.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " ") { e.preventDefault(); toggle(); } });
      }
      nodes.append(grp);
    };
    visit(top);
    g.append(edges, nodes, roles);
    const s = svg("svg", { width: W * zoom, height: H * zoom, viewBox: `0 0 ${W} ${H}`, class: `tree-svg dir-${dir}`, role: "group", "aria-label": "Syntax tree diagram" }, g);
    clear(host, s);
  }

  // "Enlarge" shows the tree over the whole page, for a projector; Esc or the button closes it.
  const wrap = h("div", { class: "tree-diagram" }, tools, legend, host);
  const enlargeBtn = tools.querySelector("button.enlarge") as HTMLButtonElement;
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") toggleLarge(false); };
  // The panels are frosted glass (backdrop-filter), which traps position: fixed inside them,
  // so the enlarged tree is moved to <body> and put back afterwards.
  const placeholder = document.createComment("tree");
  function toggleLarge(force?: boolean) {
    const on = force ?? !wrap.classList.contains("large");
    if (on && !wrap.classList.contains("large")) { wrap.replaceWith(placeholder); document.body.append(wrap); }
    if (!on && placeholder.parentNode) placeholder.replaceWith(wrap);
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
