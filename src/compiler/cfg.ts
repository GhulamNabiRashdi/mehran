// Control-flow graph: splits a function's bytecode into basic blocks (straight-line runs
// of instructions with one way in and one way out) and connects them with the jumps.
// A "leader" starts a new block: the first instruction, every jump target, and every
// instruction right after a jump or a return.

import type { Chunk } from "./codegen.ts";

export type EdgeKind = "next" | "jump" | "true" | "false";
export interface Edge { to: number; kind: EdgeKind; back: boolean }
export interface BasicBlock { id: number; start: number; end: number; succ: Edge[]; reachable: boolean; lines: number[] }

const JUMPS = new Set(["JUMP", "JUMP_IF_FALSE", "JUMP_IF_TRUE"]);
const ENDS = new Set(["RETURN", "RETURN_VOID", "HALT"]);

export function basicBlocks(chunk: Chunk): BasicBlock[] {
  const code = chunk.code;
  if (code.length === 0) return [];
  const leaders = new Set<number>([0]);
  code.forEach((ins, i) => {
    if (JUMPS.has(ins.op)) { leaders.add(ins.arg as number); if (i + 1 < code.length) leaders.add(i + 1); }
    if (ENDS.has(ins.op) && i + 1 < code.length) leaders.add(i + 1);
  });
  const starts = [...leaders].filter((i) => i < code.length).sort((a, b) => a - b);
  const blockAt = new Map<number, number>();
  const blocks: BasicBlock[] = starts.map((start, id) => {
    const end = (starts[id + 1] ?? code.length) - 1;
    for (let i = start; i <= end; i++) blockAt.set(i, id);
    const lines = [...new Set(code.slice(start, end + 1).map((c) => c.line))];
    return { id, start, end, succ: [], reachable: false, lines };
  });
  for (const b of blocks) {
    const last = code[b.end];
    const next = b.id + 1 < blocks.length ? b.id + 1 : -1;
    const edge = (to: number, kind: EdgeKind): Edge => ({ to, kind, back: to <= b.id });
    if (last.op === "JUMP") b.succ.push(edge(blockAt.get(last.arg as number)!, "jump"));
    else if (last.op === "JUMP_IF_FALSE") {
      if (next >= 0) b.succ.push(edge(next, "true"));
      b.succ.push(edge(blockAt.get(last.arg as number)!, "false"));
    } else if (last.op === "JUMP_IF_TRUE") {
      if (next >= 0) b.succ.push(edge(next, "false"));
      b.succ.push(edge(blockAt.get(last.arg as number)!, "true"));
    } else if (!ENDS.has(last.op) && next >= 0) b.succ.push(edge(next, "next"));
  }
  // Mark the blocks that can actually run.
  const stack = [0];
  while (stack.length) {
    const b = blocks[stack.pop()!];
    if (b.reachable) continue;
    b.reachable = true;
    b.succ.forEach((e) => stack.push(e.to));
  }
  return blocks;
}
