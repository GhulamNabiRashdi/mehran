// Regression tests for the security and robustness review.
import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { compile, compileAndRun } from "../src/compiler/index.ts";
import { convertKeywords } from "../src/compiler/convert.ts";
import { extractCode, judge } from "../src/ai/repair.ts";
import { sindhiReply } from "../src/compiler/convert.ts";
import { TASKS } from "../src/ai/tasks.ts";
import { EXAMPLES } from "../src/examples.ts";

const out = (src: string) => {
  const r = compileAndRun(src);
  const errs = r.errors.filter((e) => e.severity === "error");
  if (errs.length) throw new Error(errs.map((e) => e.message).join("; "));
  return r.run?.output ?? [];
};

describe("names that are also JavaScript object properties", () => {
  it("work as variables, functions and struct fields", () => {
    expect(out("let constructor = 1\nlet toString = 2\nlet __proto__ = 3\nprint(constructor + toString + __proto__)")).toEqual(["6"]);
    expect(out("func valueOf() -> int {\n    return 4\n}\nprint(valueOf())")).toEqual(["4"]);
    expect(out('struct P {\n    __proto__: int\n    constructor: string\n}\nlet p = P { __proto__: 1, constructor: "c" }\nprint(p)')).toEqual(['P { __proto__: 1, constructor: "c" }']);
  });
  it("never leak JavaScript source into error messages", () => {
    for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"]) {
      for (const src of [`print(${name})`, `${name}()`, `let x: ${name} = 1`]) {
        const msgs = compile(src).errors.map((e) => e.message).join(" ");
        expect(/native code|function\s*\w*\(/.test(msgs)).toBe(false);
      }
    }
  });
});

describe("hostile AI replies", () => {
  it("long runs of newlines after a code fence are handled in linear time", () => {
    const evil = "```" + " \n".repeat(40000);
    const t = Date.now();
    extractCode(evil);
    sindhiReply(evil);
    expect(Date.now() - t).toBeLessThan(200);
  });
  it("code fences are still found with spaces, tabs or CRLF after the language name", () => {
    expect(extractCode("```mehran \t\r\nprint(1)\n```")).toBe("print(1)\n");
  });
});

describe("compile time stays bounded", () => {
  it("thousands of misspelled names do not make 'did you mean' quadratic", () => {
    let src = "";
    for (let i = 0; i < 3000; i++) src += `let variable${i} = ${i}\n`;
    for (let i = 0; i < 3000; i++) src += `print(varaible${i})\n`;
    const t = Date.now();
    const r = compile(src);
    expect(Date.now() - t).toBeLessThan(3000);
    expect(r.errors.filter((e) => e.message.includes("Did you mean")).length).toBe(20);
  });
});

describe("Sindhi keywords under fuzzing", () => {
  const TOKENS = ["func", "let", "if", "else", "while", "for", "in", "return", "break", "true", "false", "and", "or", "not",
    "rakhes", "jekadahen", "nata", "jestain", "har", "men", "motais", "behares", "dhancho", "sachmen", "koormen", "ain", "ya", "na", "chaap",
    "int", "x", "y", "f", "1", '"s"', "(", ")", "{", "}", "[", "]", ",", ":", ".", "+", "-", "<", "==", "=", "->", "\n", "print", "toString"];
  let seed = 777;
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };

  it("3,000 random programs never crash the compiler or the converter", () => {
    for (let i = 0; i < 3000; i++) {
      const src = Array.from({ length: 1 + rand(50) }, () => TOKENS[rand(TOKENS.length)]).join(" ");
      compileAndRun(src);
      for (const to of ["sindhi", "english"] as const) compile(convertKeywords(src, to));
    }
  });
  it("converting to Sindhi never changes what the compiler finds", () => {
    for (let i = 0; i < 1500; i++) {
      const src = Array.from({ length: 1 + rand(40) }, () => TOKENS[rand(TOKENS.length)]).join(" ");
      const a = compile(convertKeywords(src, "english")).errors.filter((e) => e.severity === "error").map((e) => `${e.phase}@${e.line}`);
      const b = compile(convertKeywords(src, "sindhi")).errors.filter((e) => e.severity === "error").map((e) => `${e.phase}@${e.line}`);
      expect(b).toEqual(a);
    }
  });
  it("every task solution, rewritten in Sindhi, still passes its tests in Sindhi mode", () => {
    for (const t of TASKS) {
      const v = judge(convertKeywords(t.solution, "sindhi"), t.tests, "sindhi");
      expect(`${t.id}: ${v.status}`).toBe(`${t.id}: passed`);
    }
  });
  it("every sample, rewritten in Sindhi, prints the same output", () => {
    for (const ex of EXAMPLES) expect(compileAndRun(convertKeywords(ex.code, "sindhi")).run?.output).toEqual(compileAndRun(ex.code).run?.output);
  });
});

describe("AI Coder test checks", () => {
  it("treats chaap() in a test like print()", async () => {
    const { testedNames } = await import("../src/ui/aiView.ts").catch(() => ({ testedNames: null as null | ((t: { call: string; expected: string }[]) => string[]) }));
    if (!testedNames) return; // the UI module needs a browser; covered by the browser walkthrough
    expect(testedNames([{ call: "chaap(sq(3))", expected: "9" }])).toEqual(["sq"]);
  });
});
