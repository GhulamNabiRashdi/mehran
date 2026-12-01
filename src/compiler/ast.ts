// AST node definitions. The parser builds these; the checker fills in `ty`
// (each expression's type) and `slot` (where each variable lives at runtime).

export type Type =
  | { kind: "int" }
  | { kind: "float" }
  | { kind: "bool" }
  | { kind: "string" }
  | { kind: "void" }
  | { kind: "empty" } // the type of [] before we know its element type
  | { kind: "array"; elem: Type }
  | { kind: "struct"; name: string };

export const T = {
  int: { kind: "int" } as Type,
  float: { kind: "float" } as Type,
  bool: { kind: "bool" } as Type,
  string: { kind: "string" } as Type,
  void: { kind: "void" } as Type,
  empty: { kind: "empty" } as Type,
  array: (elem: Type): Type => ({ kind: "array", elem }),
  struct: (name: string): Type => ({ kind: "struct", name }),
};

export function typeToString(t: Type): string {
  if (t.kind === "array") return `[${typeToString(t.elem)}]`;
  if (t.kind === "empty") return "[]";
  if (t.kind === "struct") return t.name;
  return t.kind;
}

export function typeEquals(a: Type, b: Type): boolean {
  if (a.kind === "array" && b.kind === "array") return typeEquals(a.elem, b.elem);
  if (a.kind === "struct" && b.kind === "struct") return a.name === b.name;
  return a.kind === b.kind;
}

export const isNumeric = (t: Type) => t.kind === "int" || t.kind === "float";

interface Pos { line: number; col: number }

export interface Param extends Pos { name: string; type: Type }
export interface FieldDecl extends Pos { name: string; type: Type }
export interface FieldInit extends Pos { name: string; value: Expr }

export type Stmt =
  | (Pos & { kind: "FuncDecl"; name: string; params: Param[]; returnType: Type; body: Block; index?: number; nlocals?: number })
  | (Pos & { kind: "StructDecl"; name: string; fields: FieldDecl[] })
  | (Pos & { kind: "Let"; name: string; typeAnn?: Type; init: Expr; slot?: number; unused?: boolean })
  | (Pos & { kind: "If"; cond: Expr; then: Block; else?: Block | Extract<Stmt, { kind: "If" }> })
  | (Pos & { kind: "While"; cond: Expr; body: Block })
  | (Pos & { kind: "For"; varName: string; iter: Expr; body: Block; slotVar?: number; slotArr?: number; slotIdx?: number })
  | (Pos & { kind: "Return"; value?: Expr })
  | Block
  | (Pos & { kind: "ExprStmt"; expr: Expr })
  | (Pos & { kind: "Break" });

export type Block = Pos & { kind: "Block"; body: Stmt[] };

export type Expr = (
  | { kind: "IntLit"; value: number }
  | { kind: "FloatLit"; value: number }
  | { kind: "StringLit"; value: string }
  | { kind: "BoolLit"; value: boolean }
  | { kind: "ArrayLit"; elements: Expr[] }
  | { kind: "Ident"; name: string; slot?: number }
  | { kind: "Binary"; op: string; left: Expr; right: Expr }
  | { kind: "Unary"; op: string; operand: Expr }
  | { kind: "Call"; callee: Expr; args: Expr[]; fnIndex?: number; builtin?: string }
  | { kind: "Index"; target: Expr; index: Expr }
  | { kind: "Assign"; target: Expr; value: Expr; deadStore?: boolean }
  | { kind: "StructLit"; name: string; fields: FieldInit[]; order?: number[] }
  | { kind: "Field"; target: Expr; field: string; fieldIndex?: number }
) & Pos & { ty?: Type };

export interface Program { kind: "Program"; body: Stmt[] }
