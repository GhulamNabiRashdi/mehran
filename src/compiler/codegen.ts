// Phase 4: Code generation. Compiles the checked AST into bytecode for our stack machine.
// Every function becomes a Chunk; the top-level statements become the "main" chunk.
//
// Example:  let x = a + 2   becomes   LOAD a / CONST 2 / ADD / STORE x

import type { Block, Expr, Program, Stmt, Type } from "./ast.ts";
import { typeToString } from "./ast.ts";

export type Op =
  | "CONST" | "LOAD" | "STORE" | "POP" | "DUP"
  | "ADD" | "SUB" | "MUL" | "DIV_INT" | "DIV_FLOAT" | "MOD" | "NEG" | "NOT" | "CONCAT"
  | "EQ" | "NEQ" | "LT" | "LTE" | "GT" | "GTE"
  | "JUMP" | "JUMP_IF_FALSE" | "JUMP_IF_TRUE"
  | "MAKE_ARRAY" | "INDEX_GET" | "INDEX_SET" | "LEN" | "PUSH" | "STR" | "PRINT"
  | "MAKE_STRUCT" | "FIELD_GET" | "FIELD_SET" | "SUBSTR" | "SPLIT"
  | "CALL" | "RETURN" | "RETURN_VOID" | "HALT";

export interface Instr {
  op: Op;
  arg?: number | string | boolean;
  argc?: number;
  note?: string; // shown in the bytecode view: variable or function name
  line: number;
}

export interface Chunk {
  name: string;
  nparams: number;
  nlocals: number;
  code: Instr[];
}

/** Field names and types of each struct, so the VM can print struct values. */
export type StructLayouts = Record<string, { name: string; type: string }[]>;

export interface Bytecode { main: Chunk; functions: Chunk[]; structs: StructLayouts }

export function generate(program: Program, mainLocals: number, structs: StructLayouts = {}): Bytecode {
  const funcs = program.body.filter((s): s is Extract<Stmt, { kind: "FuncDecl" }> => s.kind === "FuncDecl");
  const names = new Map<number, string>();
  funcs.forEach((f) => { if (f.index !== undefined) names.set(f.index, f.name); });

  const functions: Chunk[] = [];
  for (const f of funcs) {
    if (f.index === undefined) continue;
    const g = new ChunkGen(names);
    g.block(f.body);
    g.emit("RETURN_VOID", f.line); // reached only by functions that return nothing
    functions[f.index] = { name: f.name, nparams: f.params.length, nlocals: f.nlocals ?? f.params.length, code: g.code };
  }

  const g = new ChunkGen(names);
  for (const s of program.body) if (s.kind !== "FuncDecl" && s.kind !== "StructDecl") g.stmt(s);
  const lastLine = program.body.length ? program.body[program.body.length - 1].line : 1;
  g.emit("HALT", lastLine);
  return { main: { name: "main", nparams: 0, nlocals: mainLocals, code: g.code }, functions, structs };
}

class ChunkGen {
  code: Instr[] = [];
  fnNames: Map<number, string>;
  constructor(fnNames: Map<number, string>) { this.fnNames = fnNames; }

  emit(op: Op, line: number, arg?: Instr["arg"], extra: Partial<Instr> = {}): number {
    this.code.push({ op, line, ...(arg !== undefined ? { arg } : {}), ...extra });
    return this.code.length - 1;
  }
  // Fill in a jump's target once we know where it lands.
  patch(at: number) { this.code[at].arg = this.code.length; }
  // One list per loop we are inside: the break jumps to patch when the loop ends.
  breaks: number[][] = [];

  block(b: Block) { for (const s of b.body) this.stmt(s); }

  stmt(s: Stmt): void {
    switch (s.kind) {
      case "FuncDecl": case "StructDecl": return; // only at top level; handled separately
      case "Let":
        this.expr(s.init);
        this.emit("STORE", s.line, s.slot, { note: s.name });
        return;
      case "ExprStmt":
        this.expr(s.expr);
        if (s.expr.ty && s.expr.ty.kind !== "void") this.emit("POP", s.line);
        return;
      case "Block": this.block(s); return;
      case "Break":
        this.breaks[this.breaks.length - 1]?.push(this.emit("JUMP", s.line, -1, { note: "break" }));
        return;
      case "Return":
        if (s.value) { this.expr(s.value); this.emit("RETURN", s.line); }
        else this.emit("RETURN_VOID", s.line);
        return;
      case "If": {
        this.expr(s.cond);
        const toElse = this.emit("JUMP_IF_FALSE", s.line, -1);
        this.block(s.then);
        if (s.else) {
          const toEnd = this.emit("JUMP", s.line, -1);
          this.patch(toElse);
          if (s.else.kind === "Block") this.block(s.else); else this.stmt(s.else);
          this.patch(toEnd);
        } else {
          this.patch(toElse);
        }
        return;
      }
      case "While": {
        const start = this.code.length;
        this.expr(s.cond);
        const toEnd = this.emit("JUMP_IF_FALSE", s.line, -1);
        this.breaks.push([]);
        this.block(s.body);
        this.emit("JUMP", s.line, start);
        this.patch(toEnd);
        for (const b of this.breaks.pop()!) this.patch(b);
        return;
      }
      case "For": {
        // Hidden locals: the array being looped over and the current index.
        this.expr(s.iter);
        this.emit("STORE", s.line, s.slotArr, { note: "(for array)" });
        this.emit("CONST", s.line, 0);
        this.emit("STORE", s.line, s.slotIdx, { note: "(for index)" });
        const start = this.code.length;
        this.emit("LOAD", s.line, s.slotIdx, { note: "(for index)" });
        this.emit("LOAD", s.line, s.slotArr, { note: "(for array)" });
        this.emit("LEN", s.line);
        this.emit("LT", s.line);
        const toEnd = this.emit("JUMP_IF_FALSE", s.line, -1);
        this.emit("LOAD", s.line, s.slotArr, { note: "(for array)" });
        this.emit("LOAD", s.line, s.slotIdx, { note: "(for index)" });
        this.emit("INDEX_GET", s.line);
        this.emit("STORE", s.line, s.slotVar, { note: s.varName });
        this.breaks.push([]);
        this.block(s.body);
        this.emit("LOAD", s.line, s.slotIdx, { note: "(for index)" });
        this.emit("CONST", s.line, 1);
        this.emit("ADD", s.line);
        this.emit("STORE", s.line, s.slotIdx, { note: "(for index)" });
        this.emit("JUMP", s.line, start);
        this.patch(toEnd);
        for (const b of this.breaks.pop()!) this.patch(b);
        return;
      }
    }
  }

  expr(e: Expr): void {
    switch (e.kind) {
      case "IntLit": case "FloatLit": case "StringLit": case "BoolLit":
        this.emit("CONST", e.line, e.value);
        return;
      case "ArrayLit":
        e.elements.forEach((el) => this.expr(el));
        this.emit("MAKE_ARRAY", e.line, e.elements.length);
        return;
      case "Ident":
        this.emit("LOAD", e.line, e.slot, { note: e.name });
        return;
      case "Unary":
        this.expr(e.operand);
        this.emit(e.op === "not" ? "NOT" : "NEG", e.line);
        return;
      case "Binary": {
        if (e.op === "and" || e.op === "or") {
          // Short-circuit: skip the right side when the left side decides the answer.
          this.expr(e.left);
          this.emit("DUP", e.line);
          const skip = this.emit(e.op === "and" ? "JUMP_IF_FALSE" : "JUMP_IF_TRUE", e.line, -1);
          this.emit("POP", e.line);
          this.expr(e.right);
          this.patch(skip);
          return;
        }
        this.expr(e.left);
        this.expr(e.right);
        const lt = e.left.ty!, rt = e.right.ty!;
        const ops: Record<string, Op> = {
          "-": "SUB", "*": "MUL", "%": "MOD",
          "==": "EQ", "!=": "NEQ", "<": "LT", "<=": "LTE", ">": "GT", ">=": "GTE",
        };
        if (e.op === "+") this.emit(lt.kind === "string" ? "CONCAT" : "ADD", e.line);
        else if (e.op === "/") this.emit(lt.kind === "int" && rt.kind === "int" ? "DIV_INT" : "DIV_FLOAT", e.line);
        else this.emit(ops[e.op], e.line);
        return;
      }
      case "Index":
        this.expr(e.target);
        this.expr(e.index);
        this.emit("INDEX_GET", e.line);
        return;
      case "StructLit":
        // Values go on the stack in the struct's declared field order.
        (e.order ?? []).forEach((i) => this.expr(e.fields[i].value));
        this.emit("MAKE_STRUCT", e.line, e.order?.length ?? 0, { note: e.name });
        return;
      case "Field":
        this.expr(e.target);
        this.emit("FIELD_GET", e.line, e.fieldIndex, { note: e.field });
        return;
      case "Assign": {
        const t = e.target;
        if (t.kind === "Ident") {
          this.expr(e.value);
          this.emit("STORE", e.line, t.slot, { note: t.name });
        } else if (t.kind === "Index") {
          this.expr(t.target);
          this.expr(t.index);
          this.expr(e.value);
          this.emit("INDEX_SET", e.line);
        } else if (t.kind === "Field") {
          this.expr(t.target);
          this.expr(e.value);
          this.emit("FIELD_SET", e.line, t.fieldIndex, { note: t.field });
        }
        return;
      }
      case "Call": {
        e.args.forEach((a) => this.expr(a));
        switch (e.builtin) {
          case "print": this.emit("PRINT", e.line, typeToString(e.args[0].ty as Type)); return;
          case "str": this.emit("STR", e.line, typeToString(e.args[0].ty as Type)); return;
          case "len": this.emit("LEN", e.line); return;
          case "push": this.emit("PUSH", e.line); return;
          case "substr": this.emit("SUBSTR", e.line); return;
          case "split": this.emit("SPLIT", e.line); return;
        }
        this.emit("CALL", e.line, e.fnIndex, { argc: e.args.length, note: this.fnNames.get(e.fnIndex!) });
        return;
      }
    }
  }
}

export function countInstructions(b: Bytecode): number {
  return b.main.code.length + b.functions.reduce((n, f) => n + f.code.length, 0);
}

export function disassemble(chunk: Chunk): string[] {
  return chunk.code.map((ins, i) => {
    let text = `${String(i).padStart(4, "0")}  ${ins.op.padEnd(14)}`;
    if (ins.arg !== undefined) {
      text += ins.op === "CONST" && typeof ins.arg === "string" ? JSON.stringify(ins.arg) : String(ins.arg);
    }
    if (ins.argc !== undefined) text += ` (${ins.argc} args)`;
    if (ins.note) text += `   ; ${ins.note}`;
    return text;
  });
}
