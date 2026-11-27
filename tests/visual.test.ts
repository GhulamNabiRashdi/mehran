import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { basicBlocks } from "../src/compiler/cfg.ts";
import { compile } from "../src/compiler/index.ts";
import { run, type TraceStep } from "../src/compiler/vm.ts";

describe("control-flow graph", () => {
  it("splits a while loop into blocks with a back edge", () => {
    const r = compile("let i = 0\nwhile i < 3 {\n i = i + 1\n}\nprint(i)");
    const blocks = basicBlocks(r.optimizedBytecode!.main);
    // entry, loop test, loop body, exit
    expect(blocks).toHaveLength(4);
    expect(blocks[1].succ.map((e) => e.kind)).toEqual(["true", "false"]);
    expect(blocks[2].succ).toEqual([{ to: 1, kind: "jump", back: true }]);
    expect(blocks.every((b) => b.reachable)).toBe(true);
  });
  it("finds unreachable code before optimization", () => {
    const r = compile("func f() -> int {\n return 1\n print(2)\n}\nprint(f())");
    const blocks = basicBlocks(r.bytecode!.functions[0]);
    expect(blocks.some((b) => !b.reachable)).toBe(true);
  });
});

describe("VM trace", () => {
  it("records each step with the stack and locals", () => {
    const r = compile("let x = 2 + 3\nprint(x)");
    const trace: TraceStep[] = [];
    run(r.bytecode!, { trace });
    expect(trace.map((t) => t.op)).toEqual(["CONST", "CONST", "ADD", "STORE", "LOAD", "PRINT", "HALT"]);
    expect(trace[2].stack).toEqual(["2", "3"]);
    expect(trace[4].locals).toEqual(["5"]);
    expect(trace[6].output).toBe(1);
  });
});

describe("scopes", () => {
  it("records nested scopes with their parents", () => {
    const r = compile("func f(a: int) -> int {\n if a > 0 {\n  let b = a\n  return b\n }\n return 0\n}\nprint(f(1))");
    const labels = r.scopes.map((s) => `${s.kind}:${s.label}:${s.parent}`);
    expect(labels).toEqual(["global:global (top-level code):null", "function:func f:0", "block:if in func f:1"]);
    expect(r.symbols.find((s) => s.name === "b")!.scopeId).toBe(2);
  });
});
