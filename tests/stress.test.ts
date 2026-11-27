// Hostile and random programs. The compiler must never crash, never hang, and always
// answer with a normal error message instead.
import { describe, it } from "node:test";
import { compile, compileAndRun } from "../src/compiler/index.ts";
import { EXAMPLES } from "../src/examples.ts";
import { expect } from "./expect.ts";

function safely(src: string) {
  const t0 = Date.now();
  const r = compileAndRun(src); // must not throw
  const ms = Date.now() - t0;
  expect(ms).toBeLessThan(4000);
  return r;
}
const firstError = (src: string) => {
  const r = safely(src);
  return r.errors.find((e) => e.severity === "error") ?? r.run?.error;
};

describe("hostile programs", () => {
  it("deeply nested parentheses", () => {
    expect(firstError(`print(${"(".repeat(5000)}1${")".repeat(5000)})`)!.message).toMatch(/nested too deeply/);
  });
  it("deeply nested blocks", () => {
    expect(firstError("if true {\n".repeat(3000) + "}\n".repeat(3000))!.message).toMatch(/nested too deeply/);
  });
  it("a very long expression", () => {
    expect(firstError(`print(1${" + 1".repeat(20000)})`)!.message).toMatch(/too long|nested too deeply/);
  });
  it("thousands of minus signs", () => {
    expect(firstError(`print(${"- ".repeat(10000)}1)`)!.message).toMatch(/nested too deeply/);
  });
  it("a struct that contains itself through an array", () => {
    const r = safely("struct Node { kids: [Node] }\nlet n = Node { kids: [] }\npush(n.kids, n)\nprint(n)\nprint(str(n))");
    expect(r.run!.error).toBe(undefined);
    expect(r.run!.output[0]).toMatch(/cycle/);
  });
  it("a string that doubles until memory runs out", () => {
    expect(firstError('let s = "ab"\nwhile true { s = s + s }')!.message).toMatch(/longer than/);
  });
  it("printing forever", () => {
    expect(firstError('while true { print("spam") }')!.message).toMatch(/printed too much/);
  });
  it("endless recursion", () => {
    expect(firstError("func f(n: int) -> int { return f(n) }\nprint(f(1))")!.message).toMatch(/too many nested calls/);
  });
  it("a huge program", () => {
    safely("let x = 1\n".repeat(1) + "x = x + 1\n".repeat(30000) + "print(x)");
  });
  it("odd characters and empty input", () => {
    for (const src of ["", " ", "\n\n", "\0", "😀", "\"", "//", "{", "}", "]]]]", "func", "let", "struct", "x.y.z(", "print(", "\\", "‮", "a".repeat(100000)]) safely(src);
  });
});

describe("random programs (fuzzing)", () => {
  const TOKENS = ["func", "let", "struct", "if", "else", "while", "for", "in", "return", "true", "false", "and", "or", "not",
    "int", "float", "bool", "string", "x", "y", "f", "Point", "1", "2.5", '"s"', "(", ")", "{", "}", "[", "]", ",", ":", ";", ".",
    "+", "-", "*", "/", "%", "==", "!=", "<", ">", "=", "->", "\n", "print", "len", "push", "str", "substr", "split"];
  let seed = 12345;
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };

  it("2,000 programs made of random tokens", () => {
    for (let i = 0; i < 2000; i++) {
      const n = 1 + rand(60);
      safely(Array.from({ length: n }, () => TOKENS[rand(TOKENS.length)]).join(" "));
    }
  });
  it("2,000 random edits of the sample programs", () => {
    for (let i = 0; i < 2000; i++) {
      let src = EXAMPLES[rand(EXAMPLES.length)].code;
      for (let k = 0, edits = 1 + rand(4); k < edits; k++) {
        const at = rand(src.length + 1);
        const op = rand(3);
        if (op === 0) src = src.slice(0, at) + src.slice(at + 1 + rand(5));
        else if (op === 1) src = src.slice(0, at) + TOKENS[rand(TOKENS.length)] + src.slice(at);
        else src = src.slice(0, at) + src.slice(at, at + 1 + rand(20)) + src.slice(at);
      }
      safely(src);
    }
  });
  it("compile() alone never throws on any sample prefix", () => {
    for (const ex of EXAMPLES) for (let k = 0; k <= ex.code.length; k += 7) compile(ex.code.slice(0, k));
  });
});
