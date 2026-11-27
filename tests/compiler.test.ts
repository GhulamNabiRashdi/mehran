import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { compile, compileAndRun } from "../src/compiler/index.ts";
import { lex } from "../src/compiler/lexer.ts";
import { EXAMPLES } from "../src/examples.ts";

const out = (src: string) => {
  const r = compileAndRun(src);
  const errs = r.errors.filter((e) => e.severity === "error");
  if (errs.length) throw new Error(errs.map((e) => `${e.phase} ${e.line}:${e.col} ${e.message}`).join("\n"));
  if (r.run?.error) throw new Error(r.run.error.message);
  return r.run!.output;
};
const errorsOf = (src: string) => {
  const r = compileAndRun(src);
  const list = r.errors.filter((e) => e.severity === "error");
  if (r.run?.error) list.push(r.run.error);
  return list;
};

describe("lexer", () => {
  it("makes tokens with positions", () => {
    const { tokens, errors } = lex("let x = 42");
    expect(errors).toEqual([]);
    expect(tokens.map((t) => t.type)).toEqual(["keyword", "ident", "symbol", "int", "newline", "eof"]);
    expect(tokens[3]).toMatchObject({ value: "42", line: 1, col: 9 });
  });
  it("inserts newlines only after tokens that can end a statement", () => {
    const { tokens } = lex("let x = 1 +\n 2");
    expect(tokens.filter((t) => t.type === "newline")).toHaveLength(1);
  });
  it("reports bad input", () => {
    expect(lex("let s = \"oops").errors[0].message).toMatch(/unclosed string/);
    expect(lex("let n = 12.3.4").errors[0].message).toMatch(/invalid number/);
    expect(lex("if a && b {}").errors[0].message).toMatch(/'and'/);
    expect(lex("x++").errors[0].message).toMatch(/no '\+\+'/);
  });
});

describe("parser", () => {
  it("respects precedence", () => {
    expect(out("print(2 + 3 * 4)")).toEqual(["14"]);
    expect(out("print((2 + 3) * 4)")).toEqual(["20"]);
    expect(out("print(not true or true)")).toEqual(["true"]);
    expect(out("print(-2 * 3)")).toEqual(["-6"]);
  });
  it("handles if without else and else on the next line", () => {
    expect(out("let x = 5\nif x > 3 {\n print(\"big\")\n}\nelse {\n print(\"small\")\n}")).toEqual(["big"]);
    expect(out("if false { print(1) }\nprint(2)")).toEqual(["2"]);
    expect(out("let n = 0\nif n > 0 { print(\"pos\") } else if n < 0 { print(\"neg\") } else { print(\"zero\") }")).toEqual(["zero"]);
  });
  it("gives a helpful message for Python-style code", () => {
    const e = errorsOf("func f(n: int) -> int:\n    return n");
    expect(e[0]).toMatchObject({ phase: "parser", line: 1 });
    expect(e[0].message).toMatch(/'\{ \}'/);
  });
  it("recovers and reports several errors", () => {
    const r = compile("let = 5\nprint(1 +)\nprint(2)\nlet z 3");
    expect(r.errors.length).toBeGreaterThanOrEqual(3);
  });
  it("explains a missing parameter type", () => {
    expect(errorsOf("func f(n) -> int { return n }")[0].message).toMatch(/expected ':' and a type after parameter 'n'/);
  });
});

describe("semantic analysis", () => {
  it("catches undeclared variables and type mismatches", () => {
    expect(errorsOf("print(y)")[0].message).toMatch(/undeclared variable 'y'/);
    expect(errorsOf("let x: int = 2.5")[0].message).toMatch(/cannot assign float to variable 'x' of type int/);
    expect(errorsOf("print(\"a\" + 1)")[0].message).toMatch(/str\(x\)/);
    expect(errorsOf("if 1 { print(1) }")[0].message).toMatch(/condition must be bool/);
  });
  it("checks function calls", () => {
    expect(errorsOf("func f(a: int) -> int { return a }\nprint(f(1, 2))")[0].message).toMatch(/takes 1 argument, but 2 were given/);
    expect(errorsOf("func f(a: int) -> int { return a }\nprint(f(\"x\"))")[0].message).toMatch(/must be int, found string/);
    expect(errorsOf("print(range(5))")[0].message).toMatch(/no 'range'/);
  });
  it("requires a return on every path", () => {
    expect(errorsOf("func f(n: int) -> int {\n if n > 0 { return 1 }\n}")[0].message).toMatch(/must return int on every path/);
    expect(errorsOf("func f(n: int) -> int {\n if n > 0 { return 1 } else { return 2 }\n}\nprint(f(1))")).toEqual([]);
  });
  it("scopes variables to their block", () => {
    expect(errorsOf("while false {\n let inner = 1\n}\nprint(inner)")[0].message).toMatch(/undeclared variable 'inner'/);
    expect(errorsOf("let x = 1\nlet x = 2")[0].message).toMatch(/already declared/);
    expect(out("let x = 1\nif true {\n let x = 2\n print(x)\n}\nprint(x)")).toEqual(["2", "1"]);
  });
  it("keeps functions from using top-level variables", () => {
    expect(errorsOf("let g = 1\nfunc f() -> int { return g }\nprint(f())")[0].message).toMatch(/cannot use top-level variable 'g'/);
  });
  it("allows calls before the declaration", () => {
    expect(out("print(double(4))\nfunc double(n: int) -> int { return n * 2 }")).toEqual(["8"]);
  });
  it("builds a symbol table", () => {
    const r = compile("func f(a: int) -> int {\n let b = a\n return b\n}\nlet c = f(1)");
    const names = r.symbols.map((s) => `${s.kind}:${s.name}:${s.type}`);
    expect(names).toEqual(["function:f:(int) -> int", "variable:c:int", "parameter:a:int", "variable:b:int"]);
  });
});

describe("optimizer", () => {
  it("folds constants and removes dead code", () => {
    const r = compile("let x = 2 * 3 + 1\nif false { print(1) }\nprint(x)");
    expect(r.optimizations.join("\n")).toMatch(/folded 2 \* 3 into 6/);
    expect(r.optimizations.join("\n")).toMatch(/always false/);
    expect(r.instructionCount!.after).toBeLessThan(r.instructionCount!.before);
    expect(compileAndRun("let x = 2 * 3 + 1\nprint(x)").run!.output).toEqual(["7"]);
  });
  it("does not fold division by zero", () => {
    expect(errorsOf("print(1 / 0)")[0]).toMatchObject({ phase: "runtime", message: "division by zero" });
  });
});

describe("virtual machine", () => {
  it("does int and float math", () => {
    expect(out("print(7 / 2)\nprint(7.0 / 2)\nprint(7 % 3)\nprint(1.5 + 1)\nprint(2.0)")).toEqual(["3", "3.5", "1", "2.5", "2.0"]);
  });
  it("handles arrays, strings and for loops", () => {
    expect(out("let a = [1, 2]\npush(a, 3)\nprint(a)\nprint(len(a))")).toEqual(["[1, 2, 3]", "3"]);
    expect(out("let v = 0\nfor c in \"education\" {\n if c == \"a\" or c == \"e\" or c == \"i\" or c == \"o\" or c == \"u\" { v = v + 1 }\n}\nprint(v)")).toEqual(["5"]);
    expect(out("print([\"a\", \"b\"])")).toEqual(['["a", "b"]']);
  });
  it("short-circuits and/or", () => {
    expect(out("let a: [int] = []\nprint(len(a) > 0 and a[0] == 1)")).toEqual(["false"]);
  });
  it("reports runtime errors with a line number", () => {
    expect(errorsOf("let a = [1]\nprint(a[3])")[0]).toMatchObject({ phase: "runtime", line: 2 });
    expect(errorsOf("while true { }")[0].message).toMatch(/infinite loop/);
    expect(errorsOf("func f(n: int) -> int { return f(n + 1) }\nprint(f(0))")[0].message).toMatch(/too many nested calls/);
  });
});

describe("structs", () => {
  it("creates, reads, changes and prints struct values", () => {
    const src = `struct Point {
    x: int
    y: int
}
struct Line { from: Point, to: Point, name: string }
func lengthSq(l: Line) -> int {
    let dx = l.to.x - l.from.x
    let dy = l.to.y - l.from.y
    return dx * dx + dy * dy
}
let a = Point { x: 1, y: 2 }
let l = Line { name: "diag", from: a, to: Point { x: 4, y: 6 } }
a.x = 0
print(lengthSq(l))
print(l.from)
print(l)
let pts: [Point] = []
push(pts, Point { y: 9, x: 8 })
print(pts[0].y)
print(str(a))
`;
    expect(out(src)).toEqual(["32", "Point { x: 0, y: 2 }", 'Line { from: Point { x: 0, y: 2 }, to: Point { x: 4, y: 6 }, name: "diag" }', "9", "Point { x: 0, y: 2 }"]);
  });
  it("is not confused by a block after an if condition", () => {
    expect(out("let ok = true\nif ok { print(1) }\nlet n = 3\nwhile n > 0 { n = n - 1 }\nprint(n)")).toEqual(["1", "0"]);
  });
  it("checks struct errors", () => {
    expect(errorsOf("struct P { x: int }\nlet p = P { x: 1 }\nprint(p.y)")[0].message).toMatch(/has no field 'y'/);
    expect(errorsOf("struct P { x: int, y: int }\nlet p = P { x: 1 }\nprint(p.x)")[0].message).toMatch(/missing field 'y'/);
    expect(errorsOf("struct P { x: int }\nlet p = P { x: \"a\" }\nprint(p.x)")[0].message).toMatch(/must be int, found string/);
    expect(errorsOf("func f(p: Pt) -> int { return 1 }")[0].message).toMatch(/unknown type 'Pt'/);
    expect(errorsOf("let a = [1]\nprint(a.length)")[0].message).toMatch(/use len\(x\)/);
    expect(errorsOf("let s = \"hi\"\nprint(s.upper())")[0].message).toMatch(/no methods/);
  });
});

describe("string functions", () => {
  it("substr and split", () => {
    expect(out('print(substr("compiler", 0, 4))\nprint(split("a,b,c", ","))\nprint(len(split("one two", " ")))')).toEqual(["comp", '["a", "b", "c"]', "2"]);
    expect(errorsOf('print(substr("abc", 2, 9))')[0]).toMatchObject({ phase: "runtime" });
  });
});

describe("unused variables", () => {
  it("warns and removes them when it is safe", () => {
    const r = compile("let unused = 5\nunused = 6\nlet kept = 2\nprint(kept)");
    expect(r.errors.find((e) => e.severity === "warning")!.message).toMatch(/'unused' is never used/);
    expect(r.optimizations.join("\n")).toMatch(/removed unused variable 'unused'/);
    expect(r.optimizations.join("\n")).toMatch(/removed assignment to unused variable 'unused'/);
  });
  it("keeps an unused variable whose value comes from a call", () => {
    const r = compileAndRun("func f() -> int {\n print(\"side effect\")\n return 1\n}\nlet x = f()");
    expect(r.run!.output).toEqual(["side effect"]);
  });
});

describe("sample programs", () => {
  for (const ex of EXAMPLES.filter((e) => e.expected)) {
    it(ex.name, () => expect(out(ex.code)).toEqual(ex.expected));
  }
  it("error samples really have errors", () => {
    for (const ex of EXAMPLES.filter((e) => !e.expected)) expect(errorsOf(ex.code).length).toBeGreaterThan(0);
  });
});
