import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { changeAt, diffLines, findErrors, fixLoop, parseExplanations } from "../src/ai/fixer.ts";
import { recordedFixProvider } from "../src/ai/providers.ts";
import { EXAMPLES } from "../src/examples.ts";

const sample = (name: string) => EXAMPLES.find((e) => e.name === name)!.code;

describe("Fix with AI", () => {
  it("parses the AI's explanations by line", () => {
    expect(parseExplanations("```mehran\nx\n```\nFIXES:\n- Line 7: bad type -> fixed\n- Line 12: added str()\nAlso tidied up")).toEqual([
      { line: 7, text: "bad type -> fixed" }, { line: 12, text: "added str()" }, { line: null, text: "Also tidied up" }]);
  });

  it("diffs two programs line by line", () => {
    const d = diffLines("a\nb\nc\n", "a\nB\nc\nd\n");
    expect(d.map((x) => x.type)).toEqual(["same", "del", "add", "same", "add"]);
    expect(changeAt(d, 2)).toEqual({ before: ["b"], after: ["B"] });
  });

  it("type-checker sample: compiler catches the missed error, AI fixes it on attempt 2", async () => {
    const code = sample("Errors: type checker");
    expect(findErrors(code).map((e) => e.line)).toEqual([7, 12, 13]);
    const r = await fixLoop(code, recordedFixProvider(code));
    expect(r.attempts).toHaveLength(2);
    expect(r.attempts[0].errors[0].message).toMatch(/undeclared variable 'count'/);
    expect(r.fixed).toBeDefined();
    expect(findErrors(r.fixed!)).toEqual([]);
    expect(r.explanations.map((e) => e.line)).toEqual([7, 12, 13]);
    const d = diffLines(code, r.fixed!);
    expect(changeAt(d, 13)).toEqual({ before: ["print(count)"], after: ["print(len(scores))"] });
  });

  it("Python-style sample is fixed on the first attempt", async () => {
    const code = sample("Errors: syntax (Python style)");
    const r = await fixLoop(code, recordedFixProvider(code));
    expect(r.attempts).toHaveLength(1);
    expect(r.fixed).toContain("-> bool {");
  });
});
