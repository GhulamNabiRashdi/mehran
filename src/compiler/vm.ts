// Phase 6: Virtual machine. A stack machine that runs our bytecode.
// Each function call gets a frame with its own local variable slots.
// A step limit stops infinite loops (AI-written code sometimes has them),
// and a depth limit stops runaway recursion.

import type { Bytecode, Chunk, StructLayouts } from "./codegen.ts";
import type { CompileError } from "./errors.ts";

export type Value = number | string | boolean | Value[];

export interface RunResult {
  output: string[];
  error?: CompileError;
  steps: number;
}

/** One recorded VM step, for the step-by-step view. Values are already formatted as text. */
export interface TraceStep {
  chunk: string; // "main" or a function name
  ip: number;
  op: string;
  line: number;
  depth: number;
  stack: string[];
  locals: string[];
  output: number; // how many lines were printed before this step
}

export interface RunOptions { maxSteps?: number; maxDepth?: number; trace?: TraceStep[]; maxTrace?: number }

function show(v: Value, depth = 0): string {
  if (Array.isArray(v)) {
    if (depth > 3) return "[...]";
    const inner = v.slice(0, 8).map((x) => show(x, depth + 1)).join(", ");
    return `[${inner}${v.length > 8 ? ", ..." : ""}]`;
  }
  return typeof v === "string" ? JSON.stringify(v) : String(v);
}

class RuntimeError extends Error {}

const MAX_STRING = 1_000_000; // characters in one string
const MAX_OUTPUT = 200_000; // characters printed in total

// Formats a value for print() and str(), using its static type from the compiler.
// Arrays and structs are both stored as JS arrays; the type says which one it is.
// A value that contains itself (a struct pushed into its own array) prints as <cycle>.
export function formatValue(v: Value, type: string, nested = false, structs: StructLayouts = {}, seen: Set<Value[]> = new Set()): string {
  if (Array.isArray(v)) {
    if (seen.has(v)) return "<cycle>";
    seen = new Set(seen).add(v);
  }
  if (type.startsWith("[")) {
    const elemType = type.slice(1, -1);
    return "[" + (v as Value[]).map((x) => formatValue(x, elemType, true, structs, seen)).join(", ") + "]";
  }
  const layout = structs[type];
  if (layout) {
    const vals = v as Value[];
    return `${type} { ${layout.map((f, i) => `${f.name}: ${formatValue(vals[i], f.type, true, structs, seen)}`).join(", ")} }`;
  }
  if (type === "float") {
    const n = v as number;
    return Number.isInteger(n) ? n.toFixed(1) : String(n);
  }
  if (type === "string" && nested) return JSON.stringify(v);
  return String(v);
}

interface Frame { chunk: Chunk; ip: number; locals: Value[] }

export function run(program: Bytecode, opts: RunOptions = {}): RunResult {
  const maxSteps = opts.maxSteps ?? 1_000_000;
  const maxDepth = opts.maxDepth ?? 500;
  const output: string[] = [];
  const stack: Value[] = [];
  const frames: Frame[] = [{ chunk: program.main, ip: 0, locals: new Array(program.main.nlocals).fill(0) }];
  let steps = 0;
  let line = 0;
  let printed = 0;
  const emit = (text: string) => {
    printed += text.length + 1;
    if (printed > MAX_OUTPUT) fail(`the program printed too much (more than ${MAX_OUTPUT.toLocaleString("en-US")} characters); it may be printing in an endless loop`);
    output.push(text);
  };

  const pop = () => stack.pop() as Value;
  const fail = (message: string): never => { throw new RuntimeError(message); };

  try {
    for (;;) {
      const frame = frames[frames.length - 1];
      if (opts.trace && opts.trace.length < (opts.maxTrace ?? 3000)) {
        const ins0 = frame.chunk.code[frame.ip];
        opts.trace.push({
          chunk: frame.chunk.name, ip: frame.ip, op: ins0.op, line: ins0.line, depth: frames.length,
          stack: stack.map(show), locals: frame.locals.map(show), output: output.length,
        });
      }
      const ins = frame.chunk.code[frame.ip++];
      line = ins.line;
      if (++steps > maxSteps) {
        fail(`the program ran more than ${maxSteps.toLocaleString("en-US")} steps; it probably has an infinite loop`);
      }

      switch (ins.op) {
        case "CONST": stack.push(ins.arg as Value); break;
        case "LOAD": stack.push(frame.locals[ins.arg as number]); break;
        case "STORE": frame.locals[ins.arg as number] = pop(); break;
        case "POP": pop(); break;
        case "DUP": stack.push(stack[stack.length - 1]); break;

        case "ADD": { const b = pop() as number, a = pop() as number; stack.push(a + b); break; }
        case "SUB": { const b = pop() as number, a = pop() as number; stack.push(a - b); break; }
        case "MUL": { const b = pop() as number, a = pop() as number; stack.push(a * b); break; }
        case "DIV_INT": {
          const b = pop() as number, a = pop() as number;
          if (b === 0) fail("division by zero");
          stack.push(Math.trunc(a / b));
          break;
        }
        case "DIV_FLOAT": {
          const b = pop() as number, a = pop() as number;
          if (b === 0) fail("division by zero");
          stack.push(a / b);
          break;
        }
        case "MOD": {
          const b = pop() as number, a = pop() as number;
          if (b === 0) fail("modulo by zero");
          stack.push(a % b);
          break;
        }
        case "NEG": stack.push(-(pop() as number)); break;
        case "NOT": stack.push(!(pop() as boolean)); break;
        case "CONCAT": {
          const b = pop() as string, a = pop() as string;
          if (a.length + b.length > MAX_STRING) fail(`a string became longer than ${MAX_STRING.toLocaleString("en-US")} characters`);
          stack.push(a + b);
          break;
        }

        case "EQ": { const b = pop(), a = pop(); stack.push(a === b); break; }
        case "NEQ": { const b = pop(), a = pop(); stack.push(a !== b); break; }
        case "LT": { const b = pop() as number, a = pop() as number; stack.push(a < b); break; }
        case "LTE": { const b = pop() as number, a = pop() as number; stack.push(a <= b); break; }
        case "GT": { const b = pop() as number, a = pop() as number; stack.push(a > b); break; }
        case "GTE": { const b = pop() as number, a = pop() as number; stack.push(a >= b); break; }

        case "JUMP": frame.ip = ins.arg as number; break;
        case "JUMP_IF_FALSE": if (!pop()) frame.ip = ins.arg as number; break;
        case "JUMP_IF_TRUE": if (pop()) frame.ip = ins.arg as number; break;

        case "MAKE_STRUCT":
        case "MAKE_ARRAY": {
          const n = ins.arg as number;
          stack.push(stack.splice(stack.length - n, n));
          break;
        }
        case "INDEX_GET": {
          const idx = pop() as number, target = pop();
          const length = (target as Value[] | string).length;
          if (idx < 0 || idx >= length) fail(`index ${idx} is out of range (length ${length})`);
          stack.push((target as Value[] | string)[idx] as Value);
          break;
        }
        case "INDEX_SET": {
          const value = pop(), idx = pop() as number, arr = pop() as Value[];
          if (idx < 0 || idx >= arr.length) fail(`index ${idx} is out of range (length ${arr.length})`);
          arr[idx] = value;
          break;
        }
        case "LEN": stack.push((pop() as Value[] | string).length); break;
        case "PUSH": { const v = pop(); (pop() as Value[]).push(v); break; }
        case "FIELD_GET": stack.push((pop() as Value[])[ins.arg as number]); break;
        case "FIELD_SET": { const v = pop(); (pop() as Value[])[ins.arg as number] = v; break; }
        case "SUBSTR": {
          const end = pop() as number, start = pop() as number, str = pop() as string;
          if (start < 0 || end > str.length || start > end) fail(`substr(s, ${start}, ${end}) is out of range for a string of length ${str.length}`);
          stack.push(str.slice(start, end));
          break;
        }
        case "SPLIT": { const sep = pop() as string, str = pop() as string; stack.push(str.split(sep)); break; }
        case "STR": {
          const text = formatValue(pop(), ins.arg as string, false, program.structs);
          if (text.length > MAX_STRING) fail(`a string became longer than ${MAX_STRING.toLocaleString("en-US")} characters`);
          stack.push(text);
          break;
        }
        case "PRINT": emit(formatValue(pop(), ins.arg as string, false, program.structs)); break;

        case "CALL": {
          if (frames.length >= maxDepth) fail(`too many nested calls (more than ${maxDepth}); the recursion may never stop`);
          const chunk = program.functions[ins.arg as number];
          const argc = ins.argc ?? 0;
          const locals: Value[] = new Array(chunk.nlocals).fill(0);
          const args = stack.splice(stack.length - argc, argc);
          args.forEach((a, k) => { locals[k] = a; });
          frames.push({ chunk, ip: 0, locals });
          break;
        }
        case "RETURN": frames.pop(); break; // the return value stays on the stack
        case "RETURN_VOID": frames.pop(); break;
        case "HALT": return { output, steps };
      }
    }
  } catch (e) {
    // Our own runtime errors, and anything unexpected (out of memory...), end the run with a message.
    const message = e instanceof RuntimeError ? e.message
      : e instanceof RangeError ? `the program ran out of memory or stack (${e.message})`
      : `internal VM error: ${(e as Error).message}`;
    return { output, steps, error: { phase: "runtime", line, col: 1, message, severity: "error" } };
  }
}
