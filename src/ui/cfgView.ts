// The control-flow graph of one function, drawn top to bottom. Blocks appear in bytecode
// order; the path to the next block is a short arrow down, and every other jump is routed
// in its own lane on the right. Loops (back edges) are drawn in blue.

import { basicBlocks, type BasicBlock } from "../compiler/cfg.ts";
import { disassemble, type Chunk } from "../compiler/codegen.ts";
import { h, svg } from "./dom.ts";

const BOX_W = 360, LINE_H = 17, HEAD = 26, GAP = 34, LEFT = 8;

export function cfgDiagram(chunk: Chunk): HTMLElement {
  const blocks = basicBlocks(chunk);
  const text = disassemble(chunk);
  const heights = blocks.map((b) => HEAD + (b.end - b.start + 1) * LINE_H + 8);
  const tops: number[] = [];
  let y = 8;
  for (const hgt of heights) { tops.push(y); y += hgt + GAP; }

  // The first edge to the very next block is drawn straight down; every other edge is routed.
  const straight = new Map<number, string>();
  const routed: { from: BasicBlock; to: number; kind: string; back: boolean }[] = [];
  for (const b of blocks) for (const e of b.succ) {
    if (e.to === b.id + 1 && !straight.has(b.id)) straight.set(b.id, e.kind);
    else routed.push({ from: b, ...e });
  }
  const lanes = routed.length;
  const W = LEFT + BOX_W + 24 + lanes * 16 + 40;
  const H = y;
  const root = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: "cfg-svg", role: "img",
    "aria-label": `Control-flow graph of ${chunk.name}: ${blocks.length} basic blocks` });
  root.append(svg("defs", {},
    svg("marker", { id: "cfg-arrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" },
      svg("path", { d: "M0 0L10 5L0 10z", class: "cfg-head" })),
    svg("marker", { id: "cfg-arrow-back", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" },
      svg("path", { d: "M0 0L10 5L0 10z", class: "cfg-head back" }))));

  // straight arrows to the next block
  for (const [id, kind] of straight) {
    const x = LEFT + BOX_W / 2, y1 = tops[id] + heights[id], y2 = tops[id + 1];
    root.append(svg("path", { d: `M${x} ${y1}V${y2 - 1}`, class: "cfg-edge", "marker-end": "url(#cfg-arrow)" }));
    if (kind !== "next") root.append(svg("text", { x: x + 8, y: (y1 + y2) / 2 + 4, class: "cfg-elabel" }, kind));
  }
  // routed jumps on the right
  routed.forEach((r, i) => {
    const lane = LEFT + BOX_W + 24 + i * 16;
    const y1 = tops[r.from.id] + heights[r.from.id] - 12;
    const y2 = tops[r.to] + 14;
    const x0 = LEFT + BOX_W;
    root.append(svg("path", { d: `M${x0} ${y1}H${lane}V${y2}H${x0 + 2}`, class: r.back ? "cfg-edge back" : "cfg-edge jump", "marker-end": r.back ? "url(#cfg-arrow-back)" : "url(#cfg-arrow)" }));
    if (r.kind !== "jump") root.append(svg("text", { x: x0 + 4, y: y1 - 4, class: "cfg-elabel" }, r.kind));
  });
  // blocks
  for (const b of blocks) {
    const g = svg("g", { class: `cfg-block${b.reachable ? "" : " dead"}`, transform: `translate(${LEFT},${tops[b.id]})` });
    g.append(svg("rect", { width: BOX_W, height: heights[b.id], rx: 3 }));
    g.append(svg("text", { x: 10, y: 17, class: "cfg-title" },
      `B${b.id}${b.lines.length ? `  source line${b.lines.length > 1 ? "s" : ""} ${b.lines.join(", ")}` : ""}${b.reachable ? "" : "  (never runs)"}`));
    for (let i = b.start; i <= b.end; i++) {
      const t = text[i].replace(/\s+/g, " ");
      g.append(svg("text", { x: 10, y: HEAD + 12 + (i - b.start) * LINE_H, class: "cfg-ins" }, t.length > 46 ? t.slice(0, 45) + "…" : t));
    }
    root.append(g);
  }
  const loops = routed.filter((r) => r.back).length;
  const dead = blocks.filter((b) => !b.reachable).length;
  return h("div", { class: "cfg" },
    h("p", { class: "muted small" }, `${blocks.length} basic block${blocks.length === 1 ? "" : "s"}, ${loops} loop${loops === 1 ? "" : "s"} (blue back edges)${dead ? `, ${dead} block${dead === 1 ? "" : "s"} that never run` : ""}.`),
    h("div", { class: "cfg-canvas" }, root));
}
