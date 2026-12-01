import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { compileAndRun } from "../src/compiler/index.ts";
import { lex } from "../src/compiler/lexer.ts";
import { convertKeywords, englishKeywordsIn, keywordStyle } from "../src/compiler/convert.ts";
import { closest } from "../src/compiler/suggest.ts";
import { firstPrompt, judge, repairLoop } from "../src/ai/repair.ts";
import { fixPrompt } from "../src/ai/fixer.ts";
import { EXAMPLES } from "../src/examples.ts";
import { DEMO_TASK } from "../src/ai/tasks.ts";

const out = (src: string) => {
  const r = compileAndRun(src);
  const errs = r.errors.filter((e) => e.severity === "error");
  if (errs.length) throw new Error(errs.map((e) => e.message).join("; "));
  return r.run?.output ?? [];
};

describe("Roman Sindhi keywords", () => {
  it("lexes each Sindhi word into the English token and keeps the original", () => {
    const t = lex("rakhes x = sachmen").tokens;
    expect(t[0]).toMatchObject({ type: "keyword", value: "let", raw: "rakhes" });
    expect(t[3]).toMatchObject({ type: "keyword", value: "true", raw: "sachmen" });
  });

  it("runs a whole program in Sindhi", () => {
    expect(out(`func wado(a: int, b: int) -> int {
    jekadahen a > b { motais a } nata { motais b }
}
dhancho P { naalo: string }
rakhes p = P { naalo: "Ali" }
chaap(wado(3, 9))
chaap(p.naalo)
har c men "ab" { chaap(c) }
jekadahen na koormen ain (sachmen ya koormen) { chaap("theek") }
`)).toEqual(["9", "Ali", "a", "b", "theek"]);
  });

  it("allows English and Sindhi mixed in one program", () => {
    expect(out("let a = 2\njekadahen a == 2 {\n    print(\"ha\")\n} else {\n    chaap(\"na\")\n}\n")).toEqual(["ha"]);
  });

  it("Sindhi words are reserved, other names are not", () => {
    expect(compileAndRun("rakhes nata = 1").errors.length).toBeGreaterThan(0);
    expect(out("rakhes natija = 5\nchaap(natija)")).toEqual(["5"]);
  });
});

describe("break / behares", () => {
  it("leaves a while loop", () => {
    expect(out("rakhes i = 0\njestain sachmen {\n    i = i + 1\n    jekadahen i == 3 { behares }\n}\nchaap(i)")).toEqual(["3"]);
  });
  it("leaves only the inner loop", () => {
    expect(out("for a in [1, 2] {\n    for b in [10, 20, 30] {\n        if b == 20 { break }\n        print(a * b)\n    }\n}")).toEqual(["10", "20"]);
  });
  it("is an error outside a loop", () => {
    const r = compileAndRun("behares");
    expect(r.errors[0].message).toContain("only be used inside a while or for loop");
  });
  it("warns about code after it and the optimizer removes it", () => {
    const r = compileAndRun("while true {\n    break\n    print(1)\n}");
    expect(r.errors.some((e) => e.severity === "warning" && e.message.includes("after a break"))).toBe(true);
    expect(r.optimizations.some((c) => c.includes("after break"))).toBe(true);
  });
});

describe("did you mean", () => {
  it("finds the closest keyword or name", () => {
    expect(closest("jekdahen", ["jekadahen", "jestain"])).toBe("jekadahen");
    expect(closest("xyz", ["jekadahen"])).toBe(undefined);
  });
  it("suggests a keyword for a misspelled statement word", () => {
    const r = compileAndRun("rakhes x = 1\njekdahen x > 0 {\n    chaap(x)\n}");
    expect(r.errors[0].message).toContain("Did you mean 'jekadahen' (if)?");
  });
  it("suggests a variable or function name", () => {
    const r = compileAndRun("rakhes ginti = 1\nchaap(ginty)\nchap(ginti)");
    const msgs = r.errors.map((e) => e.message).join("\n");
    expect(msgs).toContain("Did you mean 'ginti'?");
    expect(msgs).toContain("Did you mean 'chaap'?");
  });
});

describe("English / Sindhi converter", () => {
  it("round-trips every sample with the same output", () => {
    for (const ex of EXAMPLES) {
      const sd = convertKeywords(ex.code, "sindhi");
      expect(convertKeywords(sd, "english")).toBe(convertKeywords(ex.code, "english"));
      expect(compileAndRun(sd).run?.output).toEqual(compileAndRun(ex.code).run?.output);
    }
  });
  it("leaves strings, comments and longer names alone", () => {
    const src = 'let if_count = 1 // if you like\nprint("if while")\n';
    expect(convertKeywords(src, "sindhi")).toBe('rakhes if_count = 1 // if you like\nchaap("if while")\n');
  });
  it("detects the style of a program", () => {
    expect(keywordStyle("rakhes x = 1\njekadahen x > 0 { chaap(x) }")).toBe("sindhi");
    expect(keywordStyle("let x = 1")).toBe("english");
    expect(englishKeywordsIn("rakhes x = 1\nif x > 0 { print(x) }").map((w) => w.word)).toEqual(["if", "print"]);
  });
});

describe("Sindhi mode for the AI", () => {
  it("tells the AI the Sindhi keywords and shows tests in Sindhi", () => {
    const p = firstPrompt(DEMO_TASK, "sindhi");
    expect(p).toContain("jekadahen");
    expect(p).toContain("chaap(");
  });
  it("fails code that compiles but uses English keywords", () => {
    const v = judge("func sq(n: int) -> int {\n    return n * n\n}\n", [{ call: "print(sq(3))", expected: "9" }], "sindhi");
    expect(v.status).toBe("keywords");
    expect(v.errors[0].message).toContain("'motais' instead of 'return'");
  });
  it("passes Sindhi code, and the loop sends the keyword error back", async () => {
    const replies = ["```mehran\nfunc sq(n: int) -> int {\n    return n * n\n}\n```", "```mehran\nfunc sq(n: int) -> int {\n    motais n * n\n}\n```"];
    let i = 0;
    const task = { ...DEMO_TASK, tests: [{ call: "print(sq(3))", expected: "9" }] };
    const attempts = await repairLoop(task, async () => replies[i++], { keywords: "sindhi" });
    expect(attempts.map((a) => a.status)).toEqual(["keywords", "passed"]);
    expect(attempts[0].feedback).toContain("Roman Sindhi keywords");
  });
  it("Fix with AI keeps a Sindhi program in Sindhi", () => {
    expect(fixPrompt("rakhes x = 1\njekadahen x > 0 { chaap(y) }", [])).toContain("keep them");
  });
});
