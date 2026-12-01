// Phase 2: Parser. Hand-written recursive descent: one method per grammar rule.
// The order of the expression methods (assignment -> or -> and -> equality ->
// comparison -> term -> factor -> unary -> postfix -> primary) sets operator precedence.
// On a syntax error we record it and skip to the next statement (panic-mode recovery),
// so one run can report several errors.

import { table } from "./table.ts";
import type { Block, Expr, FieldDecl, FieldInit, Param, Program, Stmt, Type } from "./ast.ts";
import { T } from "./ast.ts";
import { ALL_KEYWORDS, closest, nameKeyword } from "./suggest.ts";
import type { CompileError } from "./errors.ts";
import type { Token } from "./lexer.ts";

class ParseError extends Error {}

const MAX_ERRORS = 10;
// Limits that keep a hostile program from overflowing the stack of a recursive phase.
const MAX_NESTING = 100; // blocks, parentheses, brackets and unary operators inside each other
const MAX_CHAIN = 500; // operators in a row at one precedence level, e.g. 1 + 1 + 1 + ...

export function parse(tokens: Token[]): { ast: Program; errors: CompileError[] } {
  const p = new Parser(tokens);
  const body = p.program();
  return { ast: { kind: "Program", body }, errors: p.errors };
}

function describe(t: Token): string {
  if (t.type === "eof") return "end of file";
  if (t.type === "newline") return "end of line";
  if (t.type === "string") return `string "${t.value}"`;
  return `'${t.raw ?? t.value}'`;
}

class Parser {
  pos = 0;
  errors: CompileError[] = [];
  blockDepth = 0;
  noStructLiteral = false; // true while parsing an if/while/for header, where '{' starts the block
  nesting = 0;

  // Runs `f` one nesting level deeper, refusing code nested more than MAX_NESTING levels.
  deeper<R>(f: () => R): R {
    if (++this.nesting > MAX_NESTING) {
      this.nesting = 0;
      this.fail(`this code is nested too deeply (more than ${MAX_NESTING} levels); split it into smaller parts`);
    }
    try { return f(); } finally { this.nesting = Math.max(0, this.nesting - 1); }
  }

  tokens: Token[];
  constructor(tokens: Token[]) { this.tokens = tokens; }

  // ---------- token helpers ----------
  peek(offset = 0): Token { return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]; }
  next(): Token { const t = this.peek(); if (t.type !== "eof") this.pos++; return t; }
  is(value: string, offset = 0): boolean {
    const t = this.peek(offset);
    return (t.type === "symbol" || t.type === "keyword") && t.value === value;
  }
  accept(value: string): boolean { if (this.is(value)) { this.pos++; return true; } return false; }
  expect(value: string, what: string): Token {
    if (this.is(value)) return this.next();
    this.fail(`expected '${value}' ${what}, found ${describe(this.peek())}`);
  }
  fail(message: string, tok: Token = this.peek()): never {
    this.errors.push({ phase: "parser", line: tok.line, col: tok.col, message, severity: "error" });
    throw new ParseError(message);
  }
  skipNewlines() {
    while (this.peek().type === "newline") this.pos++;
  }
  skipSeparators() {
    while (this.peek().type === "newline" || this.is(";")) this.pos++;
  }

  // Panic mode: skip tokens until we are at the start of the next statement.
  synchronize() {
    let depth = 0;
    while (this.peek().type !== "eof") {
      const t = this.peek();
      if (t.type === "newline" && depth <= 0) { this.pos++; return; }
      if (this.is("{")) depth++;
      if (this.is("}")) { if (depth <= 0) return; depth--; }
      this.pos++;
    }
  }

  // ---------- statements ----------
  program(): Stmt[] {
    const body: Stmt[] = [];
    this.skipSeparators();
    while (this.peek().type !== "eof" && this.errors.length < MAX_ERRORS) {
      if (this.is("}")) {
        const t = this.next();
        this.errors.push({ phase: "parser", line: t.line, col: t.col, message: "unexpected '}' with no matching '{'", severity: "error" });
        this.skipSeparators();
        continue;
      }
      const s = this.safeDeclaration();
      if (s) body.push(s);
      this.skipSeparators();
    }
    return body;
  }

  safeDeclaration(): Stmt | null {
    try {
      return this.declaration();
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      this.synchronize();
      return null;
    }
  }

  declaration(): Stmt {
    if (this.is("func")) return this.funcDecl();
    if (this.is("struct")) return this.structDecl();
    if (this.is("let")) { const s = this.letDecl(); this.endStatement("variable declaration"); return s; }
    return this.statement();
  }

  endStatement(what: string) {
    const t = this.peek();
    if (t.type === "newline" || this.is(";")) { this.pos++; return; }
    if (this.is("}") || t.type === "eof") return;
    this.fail(`expected a new line after ${what}, found ${describe(t)}`);
  }

  funcDecl(): Stmt {
    const kw = this.next(); // func
    const nameTok = this.peek();
    if (nameTok.type !== "ident") this.fail(`expected a function name after 'func', found ${describe(nameTok)}`);
    this.next();
    if (this.is(":")) this.fail(`expected '(' after function name '${nameTok.value}', found ':'`);
    this.expect("(", `after function name '${nameTok.value}'`);
    const params: Param[] = [];
    if (!this.is(")")) {
      do {
        const pt = this.peek();
        if (pt.type !== "ident") this.fail(`expected a parameter name, found ${describe(pt)}`);
        this.next();
        if (!this.is(":")) this.fail(`expected ':' and a type after parameter '${pt.value}' (for example ${pt.value}: int), found ${describe(this.peek())}`);
        this.next();
        params.push({ name: pt.value, type: this.type(), line: pt.line, col: pt.col });
      } while (this.accept(","));
    }
    this.expect(")", "to close the parameter list");
    let returnType: Type = T.void;
    if (this.is(":")) this.fail("return types are written with '->', for example: func f(n: int) -> int { ... }");
    if (this.accept("->")) returnType = this.type();
    const body = this.block(`for the body of function '${nameTok.value}'`);
    return { kind: "FuncDecl", name: nameTok.value, params, returnType, body, line: kw.line, col: kw.col };
  }

  structDecl(): Stmt {
    const kw = this.next(); // struct
    if (this.blockDepth > 0) this.fail("structs must be declared at the top level", kw);
    const nameTok = this.peek();
    if (nameTok.type !== "ident") this.fail(`expected a struct name after 'struct', found ${describe(nameTok)}`);
    this.next();
    this.expect("{", `after struct name '${nameTok.value}'`);
    const fields: FieldDecl[] = [];
    this.skipSeparators();
    while (!this.is("}") && this.peek().type !== "eof") {
      const f = this.peek();
      if (f.type !== "ident") this.fail(`expected a field name in struct '${nameTok.value}', found ${describe(f)}`);
      this.next();
      if (!this.is(":")) this.fail(`expected ':' and a type after field '${f.value}' (for example ${f.value}: int)`);
      this.next();
      fields.push({ name: f.value, type: this.type(), line: f.line, col: f.col });
      if (!this.accept(",")) {
        const t = this.peek();
        if (t.type !== "newline" && !this.is(";") && !this.is("}")) this.fail(`expected ',' or a new line after field '${f.value}', found ${describe(t)}`);
      }
      this.skipSeparators();
    }
    this.expect("}", `to close struct '${nameTok.value}'`);
    return { kind: "StructDecl", name: nameTok.value, fields, line: kw.line, col: kw.col };
  }

  type(): Type {
    const t = this.peek();
    if (t.type === "ident" && !["str", "number", "double", "boolean", "list", "array", "void"].includes(t.value)) {
      this.next();
      return T.struct(t.value);
    }
    if (this.accept("[")) {
      const elem = this.type();
      this.expect("]", "to close the array type");
      return T.array(elem);
    }
    if (t.type === "keyword" && ["int", "float", "bool", "string"].includes(t.value)) {
      this.next();
      return { kind: t.value } as Type;
    }
    const hints = table<string>({
      str: "did you mean 'string'?", number: "use 'int' or 'float'", double: "use 'float'",
      boolean: "use 'bool'", list: "array types are written [int]", array: "array types are written [int]",
      void: "leave out '-> ...' for a function that returns nothing",
    });
    const hint = hints[t.value] ? ` (${hints[t.value]})` : "";
    this.fail(`expected a type (int, float, bool, string or [type]), found ${describe(t)}${hint}`);
  }

  letDecl(): Stmt {
    const kw = this.next(); // let
    const nameTok = this.peek();
    if (nameTok.type !== "ident") this.fail(`expected a variable name after 'let', found ${describe(nameTok)}`);
    this.next();
    let typeAnn: Type | undefined;
    if (this.accept(":")) typeAnn = this.type();
    if (!this.is("=")) this.fail(`expected '=' after 'let ${nameTok.value}': every variable needs a starting value`);
    this.next();
    const init = this.expression();
    return { kind: "Let", name: nameTok.value, typeAnn, init, line: kw.line, col: kw.col };
  }

  block(what: string): Block {
    const open = this.peek();
    if (this.is(":")) this.fail(`blocks use '{ }', not ':' (expected '{' ${what})`);
    this.expect("{", what);
    this.blockDepth++;
    try {
      return this.deeper(() => this.blockBody(open));
    } finally {
      this.blockDepth--;
    }
  }

  blockBody(open: Token): Block {
    const body: Stmt[] = [];
    this.skipSeparators();
    while (!this.is("}") && this.peek().type !== "eof") {
      if (this.errors.length >= MAX_ERRORS) break;
      const s = this.safeDeclaration();
      if (s) body.push(s);
      this.skipSeparators();
    }
    if (!this.is("}")) this.fail(`expected '}' to close the block opened at line ${open.line}`);
    this.next();
    return { kind: "Block", body, line: open.line, col: open.col };
  }

  // An if/while/for header: here "x {" starts the block, it is not a struct literal.
  header(): Expr {
    const saved = this.noStructLiteral;
    this.noStructLiteral = true;
    try { return this.expression(); } finally { this.noStructLiteral = saved; }
  }

  statement(): Stmt {
    const t = this.peek();
    if (this.is("if")) return this.ifStmt();
    if (this.is("while")) {
      this.next();
      const cond = this.header();
      return { kind: "While", cond, body: this.block("after the while condition"), line: t.line, col: t.col };
    }
    if (this.is("for")) return this.forStmt();
    if (this.is("return")) {
      this.next();
      let value: Expr | undefined;
      if (!(this.peek().type === "newline" || this.is(";") || this.is("}") || this.peek().type === "eof")) {
        value = this.expression();
      }
      this.endStatement("return");
      return { kind: "Return", value, line: t.line, col: t.col };
    }
    if (this.is("break")) {
      this.next();
      this.endStatement("break");
      return { kind: "Break", line: t.line, col: t.col };
    }
    if (this.is("{")) return this.block("");
    if (this.is("else")) this.fail("'else' without a matching 'if'");

    // Helpful errors for keywords from other languages.
    if (t.type === "ident") {
      const nxt = this.peek(1);
      if (["def", "function", "fn", "fun"].includes(t.value) && nxt.type === "ident")
        this.fail(`Mehran declares functions with 'func', not '${t.value}'`);
      if (["var", "const", "int", "auto"].includes(t.value) && nxt.type === "ident")
        this.fail(`Mehran declares variables with 'let', not '${t.value}'`);
      if (["elif", "elseif"].includes(t.value)) this.fail(`Mehran writes '${t.value}' as 'else if'`);
      if (t.value === "continue")
        this.fail("Mehran has no 'continue'; use an if around the rest of the loop body instead");
      // "jekdahen x > 3 {": a word followed by another value is almost always a misspelled keyword.
      if (nxt.type === "ident" || nxt.type === "int" || nxt.type === "float" || nxt.type === "string" || nxt.type === "keyword" || (nxt.type === "symbol" && nxt.value === "{")) {
        const guess = ["print", "len", "push", "str", "substr", "split"].includes(t.value) ? undefined : closest(t.value, ALL_KEYWORDS);
        if (guess) this.fail(`unknown word '${t.value}'. Did you mean ${nameKeyword(guess)}?`);
      }
    }
    if (t.type === "keyword" && ["int", "float", "bool", "string"].includes(t.value) && this.peek(1).type === "ident")
      this.fail(`Mehran declares variables with 'let name: ${t.value} = ...', not '${t.value} name'`);

    const expr = this.expression();
    this.endStatement("expression");
    return { kind: "ExprStmt", expr, line: t.line, col: t.col };
  }

  ifStmt(): Stmt {
    const kw = this.next(); // if
    const cond = this.header();
    const then = this.block("after the if condition");
    // Allow 'else' on the line after '}'.
    const save = this.pos;
    while (this.peek().type === "newline") this.pos++;
    if (this.accept("else")) {
      if (this.is("if")) {
        const elseIf = this.ifStmt() as Extract<Stmt, { kind: "If" }>;
        return { kind: "If", cond, then, else: elseIf, line: kw.line, col: kw.col };
      }
      return { kind: "If", cond, then, else: this.block("after 'else'"), line: kw.line, col: kw.col };
    }
    this.pos = save;
    return { kind: "If", cond, then, line: kw.line, col: kw.col };
  }

  forStmt(): Stmt {
    const kw = this.next(); // for
    if (this.is("(") || this.is("let"))
      this.fail("Mehran 'for' loops are written 'for x in array { ... }'; use 'while' for a counting loop");
    const v = this.peek();
    if (v.type !== "ident") this.fail(`expected a loop variable name after 'for', found ${describe(v)}`);
    this.next();
    this.expect("in", `after loop variable '${v.value}' (for ${v.value} in array { ... })`);
    const iter = this.header();
    const body = this.block("after the for loop header");
    return { kind: "For", varName: v.value, iter, body, line: kw.line, col: kw.col };
  }

  // ---------- expressions ----------
  expression(): Expr { return this.assignment(); }

  assignment(): Expr {
    const left = this.logicOr();
    if (this.is("=")) {
      const eq = this.next();
      const value = this.assignment();
      if (left.kind !== "Ident" && left.kind !== "Index" && left.kind !== "Field")
        this.fail("the left side of '=' must be a variable, an array element or a struct field", eq);
      return { kind: "Assign", target: left, value, line: eq.line, col: eq.col };
    }
    return left;
  }

  binaryLevel(ops: string[], nextLevel: () => Expr): Expr {
    let left = nextLevel();
    let count = 0;
    while (ops.some((op) => this.is(op))) {
      if (++count > MAX_CHAIN) this.fail(`this expression is too long (more than ${MAX_CHAIN} '${this.peek().value}' in a row); split it into several statements`);
      const opTok = this.next();
      const right = nextLevel();
      left = { kind: "Binary", op: opTok.value, left, right, line: opTok.line, col: opTok.col };
    }
    return left;
  }

  logicOr(): Expr { return this.binaryLevel(["or"], () => this.logicAnd()); }
  logicAnd(): Expr { return this.binaryLevel(["and"], () => this.equality()); }
  equality(): Expr { return this.binaryLevel(["==", "!="], () => this.comparison()); }
  comparison(): Expr { return this.binaryLevel(["<", "<=", ">", ">="], () => this.term()); }
  term(): Expr { return this.binaryLevel(["+", "-"], () => this.factor()); }
  factor(): Expr { return this.binaryLevel(["*", "/", "%"], () => this.unary()); }

  unary(): Expr {
    if (this.is("-") || this.is("not")) {
      const op = this.next();
      return { kind: "Unary", op: op.value, operand: this.deeper(() => this.unary()), line: op.line, col: op.col };
    }
    return this.postfix();
  }

  postfix(): Expr {
    let expr = this.primary();
    for (;;) {
      if (this.is("(")) {
        const open = this.next();
        const args: Expr[] = [];
        this.skipNewlines();
        if (!this.is(")")) {
          do { this.skipNewlines(); args.push(this.inside(() => this.expression())); this.skipNewlines(); } while (this.accept(","));
        }
        this.skipNewlines();
        this.expect(")", "to close the function call");
        expr = { kind: "Call", callee: expr, args, line: expr.line, col: expr.col };
        void open;
      } else if (this.is("[")) {
        const open = this.next();
        const index = this.expression();
        this.expect("]", "to close the index");
        expr = { kind: "Index", target: expr, index, line: open.line, col: open.col };
      } else if (this.is(".")) {
        const dot = this.next();
        const name = this.peek();
        if (name.type !== "ident") this.fail(`expected a field name after '.', found ${describe(name)}`);
        this.next();
        if (this.is("("))
          this.fail(`Mehran has no methods like .${name.value}(); use functions such as len(a), push(a, x), str(x), substr(s, i, j) and split(s, sep)`, name);
        expr = { kind: "Field", target: expr, field: name.value, line: dot.line, col: dot.col };
      } else {
        return expr;
      }
    }
  }

  primary(): Expr {
    const t = this.peek();
    const pos = { line: t.line, col: t.col };
    switch (t.type) {
      case "int": this.next(); return { kind: "IntLit", value: parseInt(t.value, 10), ...pos };
      case "float": this.next(); return { kind: "FloatLit", value: parseFloat(t.value), ...pos };
      case "string": this.next(); return { kind: "StringLit", value: t.value, ...pos };
      case "ident":
        this.next();
        if (this.is("{") && !this.noStructLiteral && this.looksLikeStructLiteral()) return this.structLiteral(t);
        return { kind: "Ident", name: t.value, ...pos };
    }
    if (this.accept("true")) return { kind: "BoolLit", value: true, ...pos };
    if (this.accept("false")) return { kind: "BoolLit", value: false, ...pos };
    if (this.accept("(")) {
      this.skipNewlines();
      const e = this.inside(() => this.expression());
      this.skipNewlines();
      this.expect(")", "to close the parenthesis");
      return e;
    }
    if (this.accept("[")) {
      const elements: Expr[] = [];
      this.skipNewlines();
      while (!this.is("]")) {
        elements.push(this.inside(() => this.expression()));
        this.skipNewlines();
        if (!this.accept(",")) break;
        this.skipNewlines();
      }
      this.expect("]", "to close the array");
      return { kind: "ArrayLit", elements, ...pos };
    }
    if (t.type === "keyword" && ["int", "float", "bool", "string"].includes(t.value) && this.is("(", 1))
      this.fail(`Mehran has no '${t.value}(...)' conversion; use str(x) to make a string`);
    this.fail(`expected an expression, found ${describe(t)}`);
  }

  // Inside ( ), [ ] and { } a struct literal is allowed again, even in an if header.
  inside<R>(f: () => R): R {
    const saved = this.noStructLiteral;
    this.noStructLiteral = false;
    try { return this.deeper(f); } finally { this.noStructLiteral = saved; }
  }

  // After "Name", is "{" the start of a struct literal?  Name { }  or  Name { field: ...
  looksLikeStructLiteral(): boolean {
    let k = 1;
    while (this.peek(k).type === "newline") k++;
    const a = this.peek(k);
    if (a.type === "symbol" && a.value === "}") return true;
    return a.type === "ident" && this.is(":", k + 1);
  }

  structLiteral(nameTok: Token): Expr {
    this.next(); // {
    const fields: FieldInit[] = [];
    this.skipNewlines();
    while (!this.is("}")) {
      const f = this.peek();
      if (f.type !== "ident") this.fail(`expected a field name in ${nameTok.value} { ... }, found ${describe(f)}`);
      this.next();
      this.expect(":", `after field '${f.value}' (write ${f.value}: value)`);
      fields.push({ name: f.value, value: this.inside(() => this.expression()), line: f.line, col: f.col });
      this.skipNewlines();
      if (!this.accept(",")) break;
      this.skipNewlines();
    }
    this.expect("}", `to close the ${nameTok.value} { ... } value`);
    return { kind: "StructLit", name: nameTok.value, fields, line: nameTok.line, col: nameTok.col };
  }
}
