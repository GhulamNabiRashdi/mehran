// The full pipeline: lexer -> parser -> semantic analysis -> optimizer -> code generation -> VM.
// The first phase that finds an error stops the pipeline.

import type { Program } from "./ast.ts";
import { check, type ScopeInfo, type SymbolEntry } from "./checker.ts";
import { generate, countInstructions, type Bytecode } from "./codegen.ts";
import type { CompileError } from "./errors.ts";
import { lex, type Token } from "./lexer.ts";
import { optimize } from "./optimizer.ts";
import { parse } from "./parser.ts";
import { run, type RunOptions, type RunResult } from "./vm.ts";

export interface CompileResult {
  ok: boolean;
  tokens: Token[];
  ast?: Program; // after semantic analysis: annotated with types, slots and resolved calls
  parsedAst?: Program; // exactly what the parser built, before semantic analysis
  scopes: ScopeInfo[];
  symbols: SymbolEntry[];
  errors: CompileError[]; // errors and warnings
  stoppedAt?: "lexer" | "parser" | "semantic";
  bytecode?: Bytecode;
  optimizedBytecode?: Bytecode;
  optimizations: string[];
  instructionCount?: { before: number; after: number };
}

export function compile(src: string): CompileResult {
  try {
    return compileUnsafe(src);
  } catch (e) {
    // A safety net: the phases have limits, but no input may ever crash the compiler.
    const message = e instanceof RangeError
      ? "this program is too large or too deeply nested to compile"
      : `internal compiler error: ${(e as Error).message}`;
    return { ok: false, tokens: [], symbols: [], scopes: [], optimizations: [], stoppedAt: "parser",
      errors: [{ phase: "parser", line: 1, col: 1, severity: "error", message }] };
  }
}

function compileUnsafe(src: string): CompileResult {
  const { tokens, errors: lexErrors } = lex(src);
  const result: CompileResult = { ok: false, tokens, symbols: [], scopes: [], errors: [...lexErrors], optimizations: [] };
  if (lexErrors.length) { result.stoppedAt = "lexer"; return result; }

  const { ast, errors: parseErrors } = parse(tokens);
  result.ast = ast;
  if (parseErrors.length) { result.errors.push(...parseErrors); result.stoppedAt = "parser"; return result; }

  result.parsedAst = structuredClone(ast);
  const checked = check(ast);
  result.symbols = checked.symbols;
  result.scopes = checked.scopes;
  result.errors.push(...[...checked.errors].sort((a, b) => a.line - b.line || a.col - b.col));
  if (checked.errors.some((e) => e.severity === "error")) { result.stoppedAt = "semantic"; return result; }

  result.bytecode = generate(ast, checked.mainLocals, checked.structs);
  const opt = optimize(ast);
  result.optimizations = opt.changes;
  result.optimizedBytecode = generate(opt.ast, checked.mainLocals, checked.structs);
  result.instructionCount = { before: countInstructions(result.bytecode), after: countInstructions(result.optimizedBytecode) };
  result.ok = true;
  return result;
}

export interface CompileAndRunResult extends CompileResult { run?: RunResult }

export function compileAndRun(src: string, opts?: RunOptions): CompileAndRunResult {
  const c: CompileAndRunResult = compile(src);
  if (c.ok && c.optimizedBytecode) c.run = run(c.optimizedBytecode, opts);
  return c;
}

/** Errors only (no warnings), including a runtime error if the program crashed. */
export function allErrors(r: CompileAndRunResult): CompileError[] {
  const errs = r.errors.filter((e) => e.severity === "error");
  if (r.run?.error) errs.push(r.run.error);
  return errs;
}

export { formatError } from "./errors.ts";
export type { CompileError } from "./errors.ts";
