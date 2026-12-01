import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { RECORDINGS, recordedProvider } from "../src/ai/providers.ts";
import { extractCode, feedbackPrompt, firstPrompt, judge, repairLoop } from "../src/ai/repair.ts";
import { DEMO_TASK, TASKS } from "../src/ai/tasks.ts";

describe("evaluation tasks", () => {
  it("has 30 tasks, 10 per level", () => {
    expect(TASKS).toHaveLength(30);
    for (const level of ["easy", "medium", "hard"]) expect(TASKS.filter((t) => t.level === level)).toHaveLength(10);
  });
  for (const task of [...TASKS, DEMO_TASK]) {
    it(`our own solution passes: ${task.title}`, () => {
      const v = judge(task.solution, task.tests);
      expect(v.errors).toEqual([]);
      expect(v.status).toBe("passed");
    });
  }
});

describe("judge", () => {
  it("extracts code from a fenced reply", () => {
    expect(extractCode("Here:\n```mehran\nfunc f() { }\n```\nDone")).toBe("func f() { }\n");
  });
  it("reports a failing test with expected and actual output", () => {
    const v = judge("func isEven(n: int) -> bool { return n % 2 == 1 }", TASKS.find((t) => t.id === "even")!.tests);
    expect(v.status).toBe("test");
    expect(v.errors[0].message).toMatch(/expected output true but got false/);
  });
  it("allows a demo under the function and judges tests on the output after it", () => {
    const code = "func sq(n: int) -> int {\n    return n * n\n}\n\n// demo\nprint(sq(2))\nprint(sq(5))\n";
    const v = judge(code, [{ call: "print(sq(3))", expected: "9" }]);
    expect(v.status).toBe("passed");
    expect(v.tests[0].actual).toBe("9");
    expect(v.compiled?.run?.output).toEqual(["4", "25"]);
  });

  it("asks for a demo when the AI Coder requires one", () => {
    const code = "func sq(n: int) -> int {\n    return n * n\n}\n";
    const tests = [{ call: "print(sq(3))", expected: "9" }];
    expect(judge(code, tests).status).toBe("passed");
    const v = judge(code, tests, "english", true);
    expect(v.status).toBe("test");
    expect(v.errors[0].message).toContain("no demo");
  });
});

describe("repair loop with the recorded demo", () => {
  it("max of array: parser error, type error, failed test, then passes", async () => {
    const attempts = await repairLoop(DEMO_TASK, recordedProvider("maxof"));
    expect(attempts.map((a) => a.status)).toEqual(["parser", "semantic", "test", "passed"]);
    expect(attempts[0].errors[0].message).toMatch(/'func', not 'def'/);
    expect(attempts[1].errors[0].message).toMatch(/must return int, but this returns float/);
    expect(attempts[2].errors[0].message).toMatch(/expected output -2 but got 0/);
  });
  it("average and FizzBuzz recordings end in a pass", async () => {
    for (const id of ["average", "fizzbuzz"]) {
      const task = TASKS.find((t) => t.id === id)!;
      const attempts = await repairLoop(task, recordedProvider(id));
      expect(attempts.at(-1)!.status).toBe("passed");
      expect(attempts.length).toBe(RECORDINGS[id].length);
    }
  });
});

describe("tasks without tests (whole programs)", () => {
  const task = { id: "custom", level: "easy" as const, title: "Custom task", prompt: "Print Yes 3 times", tests: [], solution: "" };

  it("passes a program that compiles, runs and prints", () => {
    const v = judge('let i = 0\nwhile i < 3 {\n    print("Yes")\n    i = i + 1\n}\n', []);
    expect(v.status).toBe("passed");
    expect(v.compiled?.run?.output.length).toBe(3);
  });

  it("fails a program that prints nothing", () => {
    const v = judge("func f() -> int {\n    return 1\n}\n", []);
    expect(v.status).toBe("test");
    expect(v.errors[0].message).toContain("printed nothing");
  });

  it("asks for a whole program, not functions only", () => {
    const p = firstPrompt(task);
    expect(p).toContain("There are no separate tests");
    expect(p.includes("we call your functions ourselves")).toBe(false);
  });

  it("loops until the program prints", async () => {
    const replies = ["```mehran\nlet x = 1\n```", '```mehran\nprint("Yes")\n```'];
    let i = 0;
    const attempts = await repairLoop(task, async () => replies[i++]);
    expect(attempts.length).toBe(2);
    expect(attempts[0].feedback).toContain("top-level statements run");
    expect(attempts[1].status).toBe("passed");
  });

  it("tells the AI not to drop the task to pass a test", () => {
    const withTests = { ...task, tests: [{ call: "print(square(4))", expected: "16" }] };
    const v = judge('func other() -> int {\n    return 1\n}\n', withTests.tests);
    expect(feedbackPrompt(v, false)).toContain("Do not change what the code does just to match a test");
  });
});
