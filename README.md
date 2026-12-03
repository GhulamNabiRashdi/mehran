# Mehran: an AI writes the code, our compiler checks it

*Mehran is the old name of Sindh and of the Indus river. The language can be written with English or casual Roman Sindhi keywords.*

**Compiler Construction (BSCS) semester project**

Mehran is a small, statically typed programming language that we designed, with a complete compiler written by hand in TypeScript. On top of the compiler, an AI model writes Mehran programs. The model has never seen Mehran before, so it makes mistakes. Our compiler catches each mistake and sends the exact error back to the AI, which fixes its code. This repeats until the program compiles and passes its tests.

The compiler is the core of the project, and the AI is an add-on. Remove the AI and the full compiler still works on its own in the **Compiler** tab.

## Run it

**Quickest:** open `mehran.html` (the whole app in one file) in Chrome. You don't need to install anything. Gemini and Groq keys work there.

**From the source code:** you need Node.js 20 or newer. Check with `node --version`.

```bash
npm install
npm run dev        # opens the web app at http://localhost:5173
npm test           # runs 93 tests, including 4,000+ random and hostile programs
npm run build      # builds everything into one file: dist/index.html
npm run mehran -- examples/fibonacci-recursion.mehran   # compile and run a file from the command line
```

## The language

```
func fib(n: int) -> int {
    if n <= 1 { return n }
    return fib(n - 1) + fib(n - 2)
}

let nums: [int] = [1, 2, 3, 4, 5]
for x in nums {
    print(fib(x))
}
```

- **Types:** `int`, `float`, `bool`, `string`, arrays such as `[int]`, and structs.
- **Statements:** `let`, `func`, `struct`, `if / else`, `while`, `for x in array`, `return`.
- **Built-ins:** `print`, `len`, `push`, `str`, `substr`, `split`.
- **Structs:** `struct Point { x: int, y: int }`, created with `Point { x: 1, y: 2 }`, fields read and changed with `p.x`. Structs and arrays are passed by reference.
- Statements end at the end of a line. As in Go, the lexer inserts the end-of-statement token after an identifier, a literal, `)`, `]`, `}` or `return`.

The full grammar (EBNF) is in the app's **Language** tab and in `src/main.ts`.

## Roman Sindhi keywords

Every keyword can be written in English or in casual Roman Sindhi, even mixed in one program:

| English | Roman Sindhi | | English | Roman Sindhi |
|---|---|---|---|---|
| `let` | `rakhes` | | `break` | `behares` |
| `if` / `else` | `jekadahen` / `nata` | | `struct` | `dhancho` |
| `while` | `jestain` | | `true` / `false` | `sachmen` / `koormen` |
| `for x in a` | `har x men a` | | `and` / `or` / `not` | `ain` / `ya` / `na` |
| `return` | `motais` | | `print(x)` | `chaap(x)` |

`func` and the types `int`, `float`, `bool`, `string` are the same in both.

- **Only the lexer knows about Sindhi** (`src/compiler/lexer.ts`). It turns `jekadahen` into the same `if` token, so the parser, type checker, optimizer, code generator and VM are unchanged, and the syntax tree is the same in both languages.
- **English / Sindhi switch** above the editor rewrites a program in one style (`src/compiler/convert.ts`). It works on tokens, so strings, comments and names such as `if_count` are never changed.
- **Did you mean?** Roman Sindhi has no fixed spelling, so misspelled keywords and names get a suggestion by edit distance (`src/compiler/suggest.ts`): `unknown word 'jekdahen'. Did you mean 'jekadahen' (if)?`
- **`break` (`behares`)** was added for this: the parser has a Break statement, the checker allows it only inside loops, and code generation patches each break's jump to the end of its loop.
- **AI in Sindhi:** the AI Coder and Evaluation tabs can require Roman Sindhi keywords. Code that compiles but uses English keywords fails with a `keywords` error that goes back to the AI, so the Evaluation tab can compare how well the AI writes English and Sindhi Mehran.
- The Sindhi words are reserved, so they cannot be variable names (`rakhes nata = 1` is an error).

## The six compiler phases

| Phase | File | What it does |
| --- | --- | --- |
| 1. Lexer | `src/compiler/lexer.ts` | Turns the source into tokens with their line and column, and gives specific errors for code copied from other languages (`&&`, `++`, `+=`, single quotes) |
| 2. Parser | `src/compiler/parser.ts` | Hand-written recursive descent, one method per grammar rule. Builds the AST, and uses panic-mode error recovery so it can report several errors in one run |
| 3. Semantic analysis | `src/compiler/checker.ts` | Symbol table with nested scopes, type checking (including structs and their fields), argument counts, checking that every path returns a value, and warnings for unreachable code and unused variables |
| 4. Code generation | `src/compiler/codegen.ts` | Compiles the AST to bytecode for a stack machine (`CONST`, `LOAD`, `ADD`, `JUMP_IF_FALSE`, `CALL`, and so on) |
| 5. Optimization | `src/compiler/optimizer.ts` | Constant folding (`60 * 60 * 24` becomes `86400`), dead-code removal (code after `return`, `if false`, `while false`) and removal of unused variables |
| 6. Virtual machine | `src/compiler/vm.ts` | Runs the bytecode with a call stack. A step limit stops infinite loops and a depth limit stops runaway recursion. In the web app it runs in a Web Worker (`src/compiler/worker.ts`), so the page never freezes and Stop works |

`src/compiler/index.ts` connects the phases. The first phase that finds an error stops the pipeline.

## The AI repair loop

`src/ai/repair.ts`

1. We send the AI a short Mehran reference (`src/ai/reference.ts`), the task and the test calls.
2. Our compiler checks the reply. If it compiles, our VM runs each test and compares the output.
3. If anything fails, the exact error goes back to the AI, for example `[semantic] Line 8:12: function 'maxOf' must return int, but this returns float`.
4. This repeats for at most 5 attempts. The AI never judges its own code.

Tests are optional for your own task. With no tests, the AI writes a whole program, and it passes when it compiles, runs without errors and prints something (the output is shown). The compiler can only check what the tests ask for, so if your tests call a function your task never mentions (for example old `square` tests left under a new task), the app warns you before running. Otherwise an AI could pass by writing `square` and ignoring the task.

AI options (`src/ai/providers.ts`):

- **Claude built into the published page:** no API key needed.
- **Your own API key:** Google Gemini, Groq, Anthropic, or any OpenAI-compatible API. The **List models** button shows the exact model names your key can use. This works when you run the project yourself (`npm run dev`); the hosted claude.ai page blocks connections to other websites, so there use the built-in Claude.
- **Recorded demo:** replies saved in advance, for a demo with no internet. Every check is still done live by our compiler.

## Visualizations (Compiler tab)

| View | What it shows |
| --- | --- |
| Tree | The syntax tree as a diagram or an outline, in two states: **the parser's tree** (structure only) and **after semantic analysis** (the same tree annotated with types, variable slots and resolved calls; nodes with semantic errors in red). Semantic analysis does not build a second tree; it decorates the parser's tree. |
| Scopes | Nested boxes for the global scope, functions, blocks and structs, with every name, its type and its slot. Also available as a symbol table. |
| Bytecode | The generated instructions, before and after optimization. |
| Control flow | The control-flow graph: bytecode split into basic blocks, with jumps, loops (back edges) and blocks that never run (`src/compiler/cfg.ts`). |
| Step through | Runs the VM one instruction at a time, showing the stack, local variables, output and the current source line. |

## Fix with AI

When the compiler finds errors in the editor, the **Fix with AI** button appears under Problems (`src/ai/fixer.ts`, `src/ui/fixView.ts`):

1. The AI gets the code with line numbers and our compiler's exact errors.
2. It replies with the corrected program and one explanation per error line.
3. Our compiler checks the fix. If errors remain, they go back to the AI, up to 5 attempts.
4. The report shows, for each error: its line, its phase, the reason, the exact line before and after, and the AI's explanation. A full before-and-after diff marks the lines that had errors.
5. **Apply** puts the fix in the editor. **Undo** brings the original back.

In the AI Coder tab, each attempt also shows what the AI changed since the previous attempt.

## Evaluation

`src/ai/tasks.ts` holds 30 tasks: 10 easy, 10 medium and 10 hard, including struct and string tasks. Each task has test cases and our own solution, and the tests check that our solution passes, so every task is fair. The **Evaluation** tab runs every task through the loop and reports:

- the first-attempt success rate
- the final success rate within 5 attempts
- the average number of attempts
- which phase caught each mistake

Every finished run is kept, so you can compare runs side by side: two different models, or the same model with **detailed** error messages against **short** ones (phase and line only). This shows how much our compiler's error messages help the AI.

## Safety and limits

- **No program can crash or freeze the compiler.** Code nested more than 100 levels deep, or with more than 500 operators in a row, gets a normal error. The VM stops after 1,000,000 steps or 500 nested calls, refuses strings longer than 1,000,000 characters, and stops a program that prints more than 200,000 characters. A struct that contains itself prints as `<cycle>`. `tests/stress.test.ts` checks this against thousands of random and hostile programs.
- **AI output is never run as JavaScript or HTML.** It is only compiled by our compiler and run in our VM, which can do nothing except print. Everything on screen is set as plain text.
- **API keys stay in the browser tab's memory.** They are never saved, logged or sent anywhere except the provider you choose, over HTTPS (plain HTTP is allowed only for a model server on your own computer).
- **Names like `constructor` or `toString` are safe.** Every lookup table keyed by words from a program has no JavaScript prototype (`src/compiler/table.ts`), so these are ordinary names and can never pull JavaScript internals into an error message.
- **A hostile or broken AI endpoint cannot freeze the page.** Replies over 100 KB are refused, and the pattern that finds the code block runs in linear time.
- **"Did you mean" stays fast:** only the first 20 errors in a compile get a suggestion, so thousands of typos still compile in well under a second.
- **Dependencies:** `npm audit` reports 0 vulnerabilities. Tests use Node's built-in test runner. `tests/security.test.ts` holds a regression test for each of these.

## Files in the editor

The Compiler tab works like a small code editor (`src/ui/files.ts`, `src/ui/compilerView.ts`):

- **Tabs:** several programs can be open at once. Each tab keeps its own cursor and undo history. Double-click a tab to rename it; × closes it.
- **New / Open / Save / Rename:** Open reads `.mehran` or `.txt` files from your computer; Save (or Ctrl+S) downloads the open file as `.mehran`, which also runs from the command line (`npm run mehran -- file.mehran`).
- **Auto-save:** every file is kept in this browser (localStorage) as you type, so a refresh or a closed tab does not lose work. If the browser's storage is full or switched off, the editor says so and Save still works.
- Samples open in their own tab, and a fix from **Fix with AI** always goes back into the file it was made for.
- Each file is its own program: Mehran has no `import`, so files do not use each other.

## Project structure

```
src/compiler/   lexer, parser, checker, optimizer, codegen, vm, ast, errors, index
src/ai/         language reference, providers, repair loop, evaluation tasks
src/ui/         web interface (no UI framework; CodeMirror editor with live error underlines; light and dark themes)
src/examples.ts sample programs
examples/       the same samples as .mehran files
tests/          tests for Node's built-in test runner (compiler, AI loop, fixer, visualizations, stress, files)
```
