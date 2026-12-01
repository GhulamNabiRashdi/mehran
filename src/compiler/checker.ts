// Phase 3: Semantic analysis. Builds the symbol table (nested scopes) and type-checks
// every expression. It also gives every variable a numbered slot for code generation.
//
// Rules worth knowing for the viva:
//  - Functions are declared at the top level and may be called before their declaration.
//  - A function can only use its parameters and its own local variables (no globals).
//  - A block opens a new scope; a variable is visible from its declaration to the end of its block.
//  - A function that returns a value must return on every path.

import { table } from "./table.ts";
import { closest } from "./suggest.ts";
import type { Block, Expr, Program, Stmt, Type } from "./ast.ts";
import { T, isNumeric, typeEquals, typeToString } from "./ast.ts";
import type { CompileError } from "./errors.ts";

export interface SymbolEntry {
  scopeId: number;
  name: string;
  kind: "function" | "parameter" | "variable" | "loop variable" | "struct" | "field";
  type: string;
  scope: string;
  line: number;
  slot?: number;
}

interface VarInfo {
  type: Type; slot: number; line: number;
  kind: SymbolEntry["kind"];
  used: boolean;
  decl?: Extract<Stmt, { kind: "Let" }>;
  writes: Extract<Expr, { kind: "Assign" }>[];
}
interface StructInfo { name: string; fields: { name: string; type: Type }[]; line: number }
interface FuncInfo { name: string; params: Type[]; paramNames: string[]; returnType: Type; index: number; line: number }

/** One scope, for the Scopes view: where it sits in the program and its parent scope. */
export interface ScopeInfo { id: number; parent: number | null; label: string; kind: "global" | "function" | "block" | "struct"; line: number }

class Scope {
  vars = new Map<string, VarInfo>();
  parent: Scope | null;
  label: string;
  id = -1;
  constructor(parent: Scope | null, label: string) { this.parent = parent; this.label = label; }
  lookup(name: string): VarInfo | undefined {
    return this.vars.get(name) ?? this.parent?.lookup(name);
  }
  names(): string[] {
    return [...this.vars.keys(), ...(this.parent?.names() ?? [])];
  }
}

interface FuncContext { name: string; returnType: Type; nextSlot: number; isMain: boolean }

const BUILTINS = ["print", "len", "push", "str", "substr", "split"];

const CALL_HINTS = table<string>({
  range: "Mehran has no 'range'; use a while loop with a counter",
  println: "use print(x)", printf: "use print(x)", console: "use print(x)", log: "use print(x)",
  length: "use len(x)", size: "use len(x)", count: "use len(x)",
  append: "use push(array, value)", add: "use push(array, value)",
  toString: "use str(x)", string: "use str(x)", to_string: "use str(x)",
  substring: "use substr(s, start, end)", slice: "use substr(s, start, end)", charAt: "use s[i]",
  join: "Mehran has no join; build the string with + in a loop",
  input: "Mehran programs take no input; use values in the code",
  max: "Mehran has no built-in max; write it with if", min: "Mehran has no built-in min; write it with if",
  abs: "Mehran has no built-in abs; write it with if", sqrt: "Mehran has no built-in sqrt",
});

const NAME_HINTS = table<string>({
  True: "did you mean 'true'?", False: "did you mean 'false'?",
  null: "Mehran has no null", None: "Mehran has no None", nil: "Mehran has no nil", undefined: "Mehran has no undefined",
});

export interface CheckResult {
  errors: CompileError[];
  symbols: SymbolEntry[];
  mainLocals: number;
  functionCount: number;
  structs: Record<string, { name: string; type: string }[]>;
  scopes: ScopeInfo[];
}

export function check(program: Program): CheckResult {
  return new Checker().run(program);
}

class Checker {
  errors: CompileError[] = [];
  symbols: SymbolEntry[] = [];
  functions = new Map<string, FuncInfo>();
  structs = new Map<string, StructInfo>();
  structScopes = new Map<string, number>();
  globalScope = new Scope(null, "global");
  scope: Scope = this.globalScope;
  scopes: ScopeInfo[] = [{ id: 0, parent: null, label: "global (top-level code)", kind: "global", line: 1 }];
  constructor() { this.globalScope.id = 0; }

  // Registers a scope for the Scopes view. `displayParent` is where it is drawn,
  // which for a function is the global scope even though it cannot see global variables.
  register(scope: Scope, displayParent: number | null, kind: ScopeInfo["kind"], line: number) {
    scope.id = this.scopes.length;
    this.scopes.push({ id: scope.id, parent: displayParent, label: scope.label, kind, line });
  }
  fn: FuncContext = { name: "main", returnType: T.void, nextSlot: 0, isMain: true };
  loopDepth = 0; // > 0 inside a while or for body, where break is allowed
  suggestionsLeft = 20; // "did you mean" compares against every name, so only the first 20 errors get one
  suggest(word: string, candidates: () => string[]): string | undefined {
    if (this.suggestionsLeft <= 0) return undefined;
    this.suggestionsLeft--;
    return closest(word, candidates());
  }

  error(node: { line: number; col: number }, message: string) {
    this.errors.push({ phase: "semantic", line: node.line, col: node.col, message, severity: "error" });
  }
  warn(node: { line: number; col: number }, message: string) {
    this.errors.push({ phase: "semantic", line: node.line, col: node.col, message, severity: "warning" });
  }

  run(program: Program): CheckResult {
    // Pass 0: collect struct types, so any code can use them.
    for (const s of program.body) {
      if (s.kind !== "StructDecl") continue;
      if (["int", "float", "bool", "string"].includes(s.name) || this.structs.has(s.name)) {
        this.error(s, `type '${s.name}' is already declared`);
        continue;
      }
      this.structs.set(s.name, { name: s.name, fields: [], line: s.line });
      this.structScopes.set(s.name, this.scopes.length);
      this.scopes.push({ id: this.scopes.length, parent: 0, label: `struct ${s.name}`, kind: "struct", line: s.line });
    }
    for (const s of program.body) {
      if (s.kind !== "StructDecl") continue;
      const info = this.structs.get(s.name);
      if (!info || info.line !== s.line) continue;
      this.symbols.push({ scopeId: 0, name: s.name, kind: "struct", type: `struct (${s.fields.length} field${s.fields.length === 1 ? "" : "s"})`, scope: "global", line: s.line });
      for (const f of s.fields) {
        if (info.fields.some((x) => x.name === f.name)) { this.error(f, `field '${f.name}' is declared twice in struct '${s.name}'`); continue; }
        if (!this.validType(f.type, f)) continue;
        if (f.type.kind === "struct" && f.type.name === s.name) { this.error(f, `struct '${s.name}' cannot contain itself directly; use an array such as [${s.name}]`); continue; }
        info.fields.push({ name: f.name, type: f.type });
        this.symbols.push({ scopeId: this.structScopes.get(s.name) ?? 0, name: f.name, kind: "field", type: typeToString(f.type), scope: `struct ${s.name}`, line: f.line });
      }
      if (s.fields.length === 0) this.error(s, `struct '${s.name}' needs at least one field`);
    }

    // Pass 1: collect every top-level function, so calls can come before declarations.
    let index = 0;
    for (const s of program.body) {
      if (s.kind !== "FuncDecl") continue;
      s.params.forEach((p) => this.validType(p.type, p));
      this.validType(s.returnType, s);
      if (BUILTINS.includes(s.name)) { this.error(s, `'${s.name}' is a built-in function and cannot be redefined`); continue; }
      const prev = this.functions.get(s.name);
      if (prev) { this.error(s, `function '${s.name}' is already declared at line ${prev.line}`); continue; }
      s.index = index++;
      this.functions.set(s.name, {
        name: s.name, params: s.params.map((p) => p.type), paramNames: s.params.map((p) => p.name),
        returnType: s.returnType, index: s.index, line: s.line,
      });
      const sig = `(${s.params.map((p) => typeToString(p.type)).join(", ")}) -> ${typeToString(s.returnType)}`;
      this.symbols.push({ scopeId: 0, name: s.name, kind: "function", type: sig, scope: "global", line: s.line });
    }

    // Pass 2: top-level statements, in order. They run as the "main" function.
    this.checkStatements(program.body.filter((s) => s.kind !== "FuncDecl" && s.kind !== "StructDecl"));
    this.closeScope(this.globalScope);
    const mainLocals = this.fn.nextSlot;

    // Pass 3: function bodies. Each gets a fresh scope with only its parameters.
    for (const s of program.body) {
      if (s.kind === "FuncDecl" && s.index !== undefined) this.checkFunction(s);
    }
    const structs: CheckResult["structs"] = {};
    for (const [name, info] of this.structs) structs[name] = info.fields.map((f) => ({ name: f.name, type: typeToString(f.type) }));
    return { errors: this.errors, symbols: this.symbols, mainLocals, functionCount: index, structs, scopes: this.scopes };
  }

  // Does this type name only types that exist?
  validType(t: Type, node: { line: number; col: number }): boolean {
    if (t.kind === "array") return this.validType(t.elem, node);
    if (t.kind === "struct" && !this.structs.has(t.name)) {
      const hint = t.name === "str" ? " (did you mean 'string'?)" : "";
      this.error(node, `unknown type '${t.name}'${hint}`);
      return false;
    }
    return true;
  }

  // At the end of a scope: warn about variables that are written but never read,
  // and mark them so the optimizer can remove them.
  closeScope(scope: Scope) {
    for (const [name, v] of scope.vars) {
      if (v.used || v.kind !== "variable" || !v.decl) continue;
      this.warn(v.decl, `variable '${name}' is never used`);
      v.decl.unused = true;
      v.writes.forEach((w) => { w.deadStore = true; });
    }
  }

  checkFunction(f: Extract<Stmt, { kind: "FuncDecl" }>) {
    const savedScope = this.scope, savedFn = this.fn;
    this.fn = { name: f.name, returnType: f.returnType, nextSlot: 0, isMain: false };
    this.scope = new Scope(null, `func ${f.name}`);
    this.register(this.scope, 0, "function", f.line);
    for (const p of f.params) {
      if (this.scope.vars.has(p.name)) { this.error(p, `parameter '${p.name}' is declared twice`); continue; }
      const slot = this.fn.nextSlot++;
      this.scope.vars.set(p.name, { type: p.type, slot, line: p.line, kind: "parameter", used: true, writes: [] });
      this.symbols.push({ scopeId: this.scope.id, name: p.name, kind: "parameter", type: typeToString(p.type), scope: `func ${f.name}`, line: p.line, slot });
    }
    this.checkStatements(f.body.body);
    this.closeScope(this.scope);
    if (f.returnType.kind !== "void" && !alwaysReturns(f.body)) {
      this.error(f, `function '${f.name}' must return ${typeToString(f.returnType)} on every path; add a return at the end`);
    }
    f.nlocals = this.fn.nextSlot;
    this.scope = savedScope;
    this.fn = savedFn;
  }

  declare(name: string, type: Type, node: { line: number; col: number }, kind: SymbolEntry["kind"], decl?: Extract<Stmt, { kind: "Let" }>): number {
    const existing = this.scope.vars.get(name);
    if (existing) this.error(node, `'${name}' is already declared in this scope (line ${existing.line})`);
    if (this.functions.has(name)) this.error(node, `'${name}' is already the name of a function`);
    const slot = this.fn.nextSlot++;
    this.scope.vars.set(name, { type, slot, line: node.line, kind, used: false, decl, writes: [] });
    this.symbols.push({ scopeId: this.scope.id, name, kind, type: typeToString(type), scope: this.scope.label, line: node.line, slot });
    return slot;
  }

  withScope(label: string, body: () => void, line = 0) {
    const saved = this.scope;
    this.scope = new Scope(saved, label);
    this.register(this.scope, saved.id, "block", line);
    body();
    this.closeScope(this.scope);
    this.scope = saved;
  }

  checkStatements(stmts: Stmt[]) {
    let warned = false;
    for (let i = 0; i < stmts.length; i++) {
      this.checkStmt(stmts[i]);
      if (!warned && i < stmts.length - 1 && (alwaysReturns(stmts[i]) || stmts[i].kind === "Break")) {
        this.warn(stmts[i + 1], `unreachable code: this line comes after a ${stmts[i].kind === "Break" ? "break" : "return"}`);
        warned = true;
      }
    }
  }

  checkBlock(b: Block, label: string) {
    this.withScope(label, () => this.checkStatements(b.body), b.line);
  }

  blockLabel(what: string) {
    return `${what} in ${this.fn.isMain ? "main" : `func ${this.fn.name}`}`;
  }

  checkStmt(s: Stmt): void {
    switch (s.kind) {
      case "FuncDecl":
        this.error(s, `functions must be declared at the top level, not inside another block ('${s.name}')`);
        return;
      case "StructDecl":
        return; // checked in pass 0
      case "Let": {
        let t = this.expr(s.init);
        if (t.kind === "void") { this.error(s.init, "this expression returns nothing, so it cannot be stored in a variable"); t = T.int; }
        if (s.typeAnn && !this.validType(s.typeAnn, s)) s.typeAnn = undefined;
        if (s.typeAnn) {
          if (!assignable(s.typeAnn, t))
            this.error(s.init, `cannot assign ${typeToString(t)} to variable '${s.name}' of type ${typeToString(s.typeAnn)}`);
          t = s.typeAnn;
        } else if (t.kind === "empty" || (t.kind === "array" && containsEmpty(t))) {
          this.error(s, `cannot work out the type of an empty array; write let ${s.name}: [int] = []`);
          t = T.array(T.int);
        }
        s.slot = this.declare(s.name, t, s, "variable", s);
        return;
      }
      case "If": {
        this.condition(s.cond, "if");
        this.checkBlock(s.then, this.blockLabel("if"));
        if (s.else) {
          if (s.else.kind === "Block") this.checkBlock(s.else, this.blockLabel("else"));
          else this.checkStmt(s.else);
        }
        return;
      }
      case "While":
        this.condition(s.cond, "while");
        this.loopDepth++;
        this.checkBlock(s.body, this.blockLabel("while"));
        this.loopDepth--;
        return;
      case "Break":
        if (this.loopDepth === 0) this.error(s, "'break' (behares) can only be used inside a while or for loop");
        return;
      case "For": {
        const it = this.expr(s.iter);
        let elem: Type = T.int;
        if (it.kind === "array") elem = it.elem;
        else if (it.kind === "string") elem = T.string;
        else if (it.kind === "empty") elem = T.int;
        else this.error(s.iter, `'for' can only loop over an array or a string, found ${typeToString(it)}`);
        this.withScope(this.blockLabel("for"), () => {
          s.slotArr = this.fn.nextSlot++;
          s.slotIdx = this.fn.nextSlot++;
          s.slotVar = this.declare(s.varName, elem, s, "loop variable");
          this.loopDepth++;
          this.checkStatements(s.body.body);
          this.loopDepth--;
        }, s.line);
        return;
      }
      case "Return": {
        if (this.fn.isMain) { this.error(s, "'return' can only be used inside a function"); if (s.value) this.expr(s.value); return; }
        const want = this.fn.returnType;
        if (!s.value) {
          if (want.kind !== "void") this.error(s, `function '${this.fn.name}' must return a value of type ${typeToString(want)}`);
          return;
        }
        const got = this.expr(s.value);
        if (want.kind === "void") this.error(s.value, `function '${this.fn.name}' has no return type, so it cannot return a value; add '-> ${typeToString(got)}' to its declaration`);
        else if (!assignable(want, got)) this.error(s.value, `function '${this.fn.name}' must return ${typeToString(want)}, but this returns ${typeToString(got)}`);
        return;
      }
      case "Block":
        this.checkBlock(s, this.blockLabel("block"));
        return;
      case "ExprStmt": {
        const e = s.expr;
        this.expr(e);
        if (e.kind !== "Call" && e.kind !== "Assign") this.warn(s, "this expression's result is not used");
        return;
      }
    }
  }

  condition(e: Expr, what: string) {
    const t = this.expr(e);
    if (t.kind !== "bool") this.error(e, `the ${what} condition must be bool, found ${typeToString(t)} (for example: x > 0)`);
  }

  // Type-check an expression, store its type on the node and return it.
  expr(e: Expr): Type {
    const t = this.exprInner(e);
    e.ty = t;
    return t;
  }

  exprInner(e: Expr): Type {
    switch (e.kind) {
      case "IntLit": return T.int;
      case "FloatLit": return T.float;
      case "StringLit": return T.string;
      case "BoolLit": return T.bool;
      case "ArrayLit": {
        if (e.elements.length === 0) return T.empty;
        const first = this.expr(e.elements[0]);
        let elemType = first;
        for (const el of e.elements.slice(1)) {
          const t = this.expr(el);
          if (isNumeric(elemType) && isNumeric(t)) { if (t.kind === "float") elemType = T.float; continue; }
          if (!typeEquals(t, elemType)) {
            this.error(el, `all elements of an array must have the same type: expected ${typeToString(elemType)}, found ${typeToString(t)}`);
          }
        }
        if (elemType.kind === "void") { this.error(e, "an array cannot hold values of type void"); return T.array(T.int); }
        return T.array(elemType);
      }
      case "Ident": {
        const v = this.scope.lookup(e.name);
        if (v) { e.slot = v.slot; v.used = true; return v.type; }
        if (this.functions.has(e.name)) { this.error(e, `'${e.name}' is a function; call it with ( )`); return T.int; }
        if (!this.fn.isMain && this.globalScope.vars.has(e.name)) {
          this.error(e, `function '${this.fn.name}' cannot use top-level variable '${e.name}'; pass it as a parameter`);
          return this.globalScope.vars.get(e.name)!.type;
        }
        const guess = this.suggest(e.name, () => [...this.scope.names(), "sachmen", "koormen", "true", "false"]);
        const hint = NAME_HINTS[e.name] ? ` (${NAME_HINTS[e.name]})` : guess ? `. Did you mean '${guess}'?` : "";
        this.error(e, `undeclared variable '${e.name}'${hint}`);
        return T.int;
      }
      case "Unary": {
        const t = this.expr(e.operand);
        if (e.op === "-") {
          if (!isNumeric(t)) this.error(e, `'-' needs a number, found ${typeToString(t)}`);
          return isNumeric(t) ? t : T.int;
        }
        if (t.kind !== "bool") this.error(e, `'not' needs a bool, found ${typeToString(t)}`);
        return T.bool;
      }
      case "Binary": return this.binary(e as Extract<Expr, { kind: "Binary" }>);
      case "StructLit": {
        const info = this.structs.get(e.name);
        if (!info) {
          e.fields.forEach((f) => this.expr(f.value));
          this.error(e, `unknown struct type '${e.name}'`);
          return T.int;
        }
        const seen = new Set<string>();
        for (const f of e.fields) {
          const vt = this.expr(f.value);
          const decl = info.fields.find((x) => x.name === f.name);
          if (!decl) { this.error(f, `struct '${e.name}' has no field '${f.name}' (its fields: ${info.fields.map((x) => x.name).join(", ")})`); continue; }
          if (seen.has(f.name)) { this.error(f, `field '${f.name}' is given twice`); continue; }
          seen.add(f.name);
          if (!assignable(decl.type, vt)) this.error(f.value, `field '${f.name}' of ${e.name} must be ${typeToString(decl.type)}, found ${typeToString(vt)}`);
        }
        const missing = info.fields.filter((x) => !seen.has(x.name)).map((x) => x.name);
        if (missing.length) this.error(e, `missing field${missing.length === 1 ? "" : "s"} ${missing.map((m) => `'${m}'`).join(", ")} in ${e.name} { ... }`);
        e.order = info.fields.map((x) => e.fields.findIndex((f) => f.name === x.name));
        return T.struct(e.name);
      }
      case "Field": {
        const t = this.expr(e.target);
        if (t.kind !== "struct") {
          if (t.kind === "array" || t.kind === "string") this.error(e, `${typeToString(t)} has no field '${e.field}'; use len(x) for the length`);
          else this.error(e, `cannot use '.${e.field}' on a value of type ${typeToString(t)}`);
          return T.int;
        }
        const info = this.structs.get(t.name);
        if (!info) { this.error(e, `unknown type '${t.name}'`); return T.int; }
        const idx = info.fields.findIndex((f) => f.name === e.field);
        if (idx < 0) { this.error(e, `struct '${t.name}' has no field '${e.field}' (its fields: ${info.fields.map((x) => x.name).join(", ")})`); return T.int; }
        e.fieldIndex = idx;
        return info.fields[idx].type;
      }
      case "Call": return this.call(e as Extract<Expr, { kind: "Call" }>);
      case "Index": {
        const target = this.expr(e.target);
        const idx = this.expr(e.index);
        if (idx.kind !== "int") this.error(e.index, `an index must be int, found ${typeToString(idx)}`);
        if (target.kind === "array") return target.elem;
        if (target.kind === "string") return T.string;
        if (target.kind === "empty") return T.int;
        this.error(e, `cannot index a value of type ${typeToString(target)}; only arrays and strings can be indexed`);
        return T.int;
      }
      case "Assign": {
        const target = e.target;
        let tt: Type;
        const tv = target.kind === "Ident" ? this.scope.lookup(target.name) : undefined;
        if (target.kind === "Ident" && tv) {
          // A write is not a use: resolve the variable without marking it as read.
          target.slot = tv.slot;
          target.ty = tv.type;
          tt = tv.type;
          tv.writes.push(e as Extract<Expr, { kind: "Assign" }>);
        } else {
          tt = this.expr(target);
        }
        if (target.kind === "Index" && target.target.ty?.kind === "string") {
          this.error(target, "strings cannot be changed by index; build a new string with +");
        }
        const vt = this.expr(e.value);
        if (vt.kind === "void") this.error(e.value, "this expression returns nothing, so it cannot be assigned");
        else if (!assignable(tt, vt)) {
          const name = target.kind === "Ident" ? `variable '${target.name}'` : target.kind === "Field" ? `field '${target.field}'` : "this array element";
          this.error(e.value, `cannot assign ${typeToString(vt)} to ${name} of type ${typeToString(tt)}`);
        }
        return T.void;
      }
    }
  }

  binary(e: Extract<Expr, { kind: "Binary" }>): Type {
    const l = this.expr(e.left), r = this.expr(e.right);
    const L = typeToString(l), R = typeToString(r);
    if (l.kind === "void" || r.kind === "void") {
      this.error(e, `'${e.op}' cannot use a value of type void (a call that returns nothing, or an assignment)`);
      return T.int;
    }
    switch (e.op) {
      case "+":
        if (l.kind === "string" && r.kind === "string") return T.string;
        if (l.kind === "string" || r.kind === "string") {
          this.error(e, `cannot add ${L} and ${R}; convert the number to a string with str(x)`);
          return T.string;
        }
      // fall through to numeric
      case "-": case "*": case "/":
        if (isNumeric(l) && isNumeric(r)) return l.kind === "float" || r.kind === "float" ? T.float : T.int;
        this.error(e, `'${e.op}' needs two numbers, found ${L} and ${R}`);
        return T.int;
      case "%":
        if (l.kind === "int" && r.kind === "int") return T.int;
        this.error(e, `'%' needs two ints, found ${L} and ${R}`);
        return T.int;
      case "<": case "<=": case ">": case ">=":
        if ((isNumeric(l) && isNumeric(r)) || (l.kind === "string" && r.kind === "string")) return T.bool;
        this.error(e, `cannot compare ${L} and ${R} with '${e.op}'`);
        return T.bool;
      case "==": case "!=":
        if (l.kind === "array" || r.kind === "array" || l.kind === "empty" || r.kind === "empty") {
          this.error(e, `arrays cannot be compared with '${e.op}'; compare their elements in a loop`);
          return T.bool;
        }
        if (l.kind === "struct" || r.kind === "struct") {
          this.error(e, `structs cannot be compared with '${e.op}'; compare their fields`);
          return T.bool;
        }
        if ((isNumeric(l) && isNumeric(r)) || typeEquals(l, r)) return T.bool;
        this.error(e, `cannot compare ${L} and ${R} with '${e.op}'`);
        return T.bool;
      case "and": case "or":
        if (l.kind === "bool" && r.kind === "bool") return T.bool;
        this.error(e, `'${e.op}' needs two bools, found ${L} and ${R}`);
        return T.bool;
    }
    this.error(e, `unknown operator '${e.op}'`);
    return T.int;
  }

  call(e: Extract<Expr, { kind: "Call" }>): Type {
    if (e.callee.kind !== "Ident") {
      this.error(e, "only named functions can be called");
      e.args.forEach((a) => this.expr(a));
      return T.int;
    }
    const name = e.callee.name;
    const argTypes = e.args.map((a) => this.expr(a));
    const argCount = (n: number) => {
      if (argTypes.length !== n) { this.error(e, `${name}() takes ${n} argument${n === 1 ? "" : "s"}, but ${argTypes.length} ${argTypes.length === 1 ? "was" : "were"} given`); return false; }
      return true;
    };

    if (BUILTINS.includes(name)) {
      e.builtin = name;
      switch (name) {
        case "print":
          if (argCount(1) && argTypes[0].kind === "void") this.error(e.args[0], "print() cannot print a value of type void");
          return T.void;
        case "str":
          if (argCount(1) && argTypes[0].kind === "void") this.error(e.args[0], "str() cannot convert a value of type void");
          return T.string;
        case "len": {
          if (argCount(1)) {
            const k = argTypes[0].kind;
            if (k !== "array" && k !== "string" && k !== "empty") this.error(e.args[0], `len() needs an array or a string, found ${typeToString(argTypes[0])}`);
          }
          return T.int;
        }
        case "substr": {
          if (argCount(3)) {
            if (argTypes[0].kind !== "string") this.error(e.args[0], `substr() needs a string first, found ${typeToString(argTypes[0])}`);
            if (argTypes[1].kind !== "int" || argTypes[2].kind !== "int") this.error(e, "substr(s, start, end) needs int positions");
          }
          return T.string;
        }
        case "split": {
          if (argCount(2) && (argTypes[0].kind !== "string" || argTypes[1].kind !== "string"))
            this.error(e, `split(s, sep) needs two strings, found ${typeToString(argTypes[0])} and ${typeToString(argTypes[1])}`);
          return T.array(T.string);
        }
        case "push": {
          if (argCount(2)) {
            const arr = argTypes[0];
            if (arr.kind !== "array") this.error(e.args[0], `push() needs an array as its first argument, found ${typeToString(arr)}`);
            else if (!assignable(arr.elem, argTypes[1])) this.error(e.args[1], `cannot push ${typeToString(argTypes[1])} onto an array of ${typeToString(arr.elem)}`);
          }
          return T.void;
        }
      }
    }

    const f = this.functions.get(name);
    if (!f) {
      if (this.scope.lookup(name)) { this.error(e, `'${name}' is a variable, not a function`); return T.int; }
      const guess = this.suggest(name, () => [...this.functions.keys(), ...BUILTINS, "chaap"]);
      const hint = CALL_HINTS[name] ? ` (${CALL_HINTS[name]})` : guess ? `. Did you mean '${guess}'?` : "";
      this.error(e, `undefined function '${name}'${hint}`);
      return T.int;
    }
    e.fnIndex = f.index;
    if (argTypes.length !== f.params.length) {
      this.error(e, `${name}() takes ${f.params.length} argument${f.params.length === 1 ? "" : "s"}, but ${argTypes.length} ${argTypes.length === 1 ? "was" : "were"} given`);
    } else {
      argTypes.forEach((t, i) => {
        if (!assignable(f.params[i], t))
          this.error(e.args[i], `argument ${i + 1} of ${name}() ('${f.paramNames[i]}') must be ${typeToString(f.params[i])}, found ${typeToString(t)}`);
      });
    }
    return f.returnType;
  }
}

function containsEmpty(t: Type): boolean {
  return t.kind === "empty" || (t.kind === "array" && containsEmpty(t.elem));
}

// Can a value of type `source` be stored where `target` is expected?
export function assignable(target: Type, source: Type): boolean {
  if (typeEquals(target, source)) return true;
  if (target.kind === "float" && source.kind === "int") return true;
  if (target.kind === "array" && source.kind === "empty") return true;
  if (target.kind === "array" && source.kind === "array") {
    // [1, 2] is [int]; allow it where [float] is expected only if the literal is promoted.
    return typeEquals(target.elem, source.elem) || (source.elem.kind === "empty");
  }
  return false;
}

// Does this statement return on every path through it?
export function alwaysReturns(s: Stmt): boolean {
  switch (s.kind) {
    case "Return": return true;
    case "Block": return s.body.some(alwaysReturns);
    case "If": return s.else !== undefined && alwaysReturns(s.then) && alwaysReturns(s.else);
    default: return false;
  }
}
