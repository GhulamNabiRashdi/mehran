// Phase 5 (runs on the checked AST, before code generation): Optimizer.
//  1. Constant folding: 2 * 3 becomes 6, "a" + "b" becomes "ab", not true becomes false.
//  2. Dead-code removal: statements after a return are dropped, `if false { ... }` and
//     `while false { ... }` disappear, and `if true { A } else { B }` keeps only A.
//  3. Unused variables: a variable that is written but never read is removed, together with
//     every assignment to it, when removing them cannot change what the program does.
// It works on a copy, so the UI can show bytecode before and after optimization.

import type { Block, Expr, Program, Stmt } from "./ast.ts";
import { T } from "./ast.ts";
import { alwaysReturns } from "./checker.ts";

export interface OptimizeResult { ast: Program; changes: string[] }

export function optimize(program: Program): OptimizeResult {
  const ast = structuredClone(program);
  const changes: string[] = [];

  const show = (e: Expr): string => {
    switch (e.kind) {
      case "IntLit": return String(e.value);
      case "FloatLit": return Number.isInteger(e.value) ? e.value.toFixed(1) : String(e.value);
      case "StringLit": return JSON.stringify(e.value);
      case "BoolLit": return String(e.value);
      case "Binary": return `${show(e.left)} ${e.op} ${show(e.right)}`;
      case "Unary": return `${e.op === "not" ? "not " : "-"}${show(e.operand)}`;
      default: return "...";
    }
  };

  const isLit = (e: Expr) => e.kind === "IntLit" || e.kind === "FloatLit" || e.kind === "StringLit" || e.kind === "BoolLit";
  const litValue = (e: Expr): number | string | boolean => (e as { value: number | string | boolean }).value;

  function makeLit(like: Expr, value: number | string | boolean): Expr {
    const pos = { line: like.line, col: like.col };
    if (typeof value === "boolean") return { kind: "BoolLit", value, ty: T.bool, ...pos };
    if (typeof value === "string") return { kind: "StringLit", value, ty: T.string, ...pos };
    if (like.ty?.kind === "float") return { kind: "FloatLit", value, ty: T.float, ...pos };
    return { kind: "IntLit", value, ty: T.int, ...pos };
  }

  function foldExpr(e: Expr): Expr {
    switch (e.kind) {
      case "ArrayLit": e.elements = e.elements.map(foldExpr); return e;
      case "Call": e.args = e.args.map(foldExpr); return e;
      case "Index": e.target = foldExpr(e.target); e.index = foldExpr(e.index); return e;
      case "Assign": e.target = foldExpr(e.target); e.value = foldExpr(e.value); return e;
      case "StructLit": e.fields.forEach((f) => { f.value = foldExpr(f.value); }); return e;
      case "Field": e.target = foldExpr(e.target); return e;
      case "Unary": {
        e.operand = foldExpr(e.operand);
        if (!isLit(e.operand)) return e;
        const v = litValue(e.operand);
        const result = e.op === "not" ? !v : -(v as number);
        const lit = makeLit(e, result);
        changes.push(`Line ${e.line}: folded ${show(e)} into ${show(lit)}`);
        return lit;
      }
      case "Binary": {
        e.left = foldExpr(e.left);
        e.right = foldExpr(e.right);
        if (!isLit(e.left) || !isLit(e.right)) return e;
        const a = litValue(e.left), b = litValue(e.right);
        const intMath = e.ty?.kind === "int";
        let r: number | string | boolean;
        switch (e.op) {
          case "+": r = typeof a === "string" ? a + (b as string) : (a as number) + (b as number); break;
          case "-": r = (a as number) - (b as number); break;
          case "*": r = (a as number) * (b as number); break;
          case "/":
            if (b === 0) return e; // leave division by zero for the VM to report
            r = intMath ? Math.trunc((a as number) / (b as number)) : (a as number) / (b as number);
            break;
          case "%":
            if (b === 0) return e;
            r = (a as number) % (b as number);
            break;
          case "<": r = a < b; break;
          case "<=": r = a <= b; break;
          case ">": r = a > b; break;
          case ">=": r = a >= b; break;
          case "==": r = a === b; break;
          case "!=": r = a !== b; break;
          case "and": r = (a as boolean) && (b as boolean); break;
          case "or": r = (a as boolean) || (b as boolean); break;
          default: return e;
        }
        const lit = makeLit(e, r);
        changes.push(`Line ${e.line}: folded ${show(e)} into ${show(lit)}`);
        return lit;
      }
      default: return e;
    }
  }

  function optBlock(b: Block): Block {
    b.body = optStmts(b.body);
    return b;
  }

  function optStmts(stmts: Stmt[]): Stmt[] {
    const out: Stmt[] = [];
    for (let i = 0; i < stmts.length; i++) {
      const replaced = optStmt(stmts[i]);
      out.push(...replaced);
      const brk = replaced.some((r) => r.kind === "Break");
      if ((brk || replaced.some(alwaysReturns)) && i < stmts.length - 1) {
        changes.push(`Line ${stmts[i + 1].line}: removed ${stmts.length - 1 - i} unreachable statement(s) after ${brk ? "break" : "return"}`);
        break;
      }
    }
    return out;
  }

  // Returns the statements that replace `s` (zero, one or several).
  function optStmt(s: Stmt): Stmt[] {
    switch (s.kind) {
      case "FuncDecl": optBlock(s.body); return [s];
      case "StructDecl": return [s];
      case "Let":
        s.init = foldExpr(s.init);
        if (s.unused && isPure(s.init)) {
          changes.push(`Line ${s.line}: removed unused variable '${s.name}'`);
          return [];
        }
        return [s];
      case "ExprStmt":
        s.expr = foldExpr(s.expr);
        if (s.expr.kind === "Assign" && s.expr.deadStore && isPure(s.expr.value)) {
          changes.push(`Line ${s.line}: removed assignment to unused variable '${(s.expr.target as { name?: string }).name}'`);
          return [];
        }
        return [s];
      case "Return": if (s.value) s.value = foldExpr(s.value); return [s];
      case "Break": return [s];
      case "Block": optBlock(s); return [s];
      case "While":
        s.cond = foldExpr(s.cond);
        if (s.cond.kind === "BoolLit" && !s.cond.value) {
          changes.push(`Line ${s.line}: removed 'while false' loop that never runs`);
          return [];
        }
        optBlock(s.body);
        return [s];
      case "For": s.iter = foldExpr(s.iter); optBlock(s.body); return [s];
      case "If": {
        s.cond = foldExpr(s.cond);
        optBlock(s.then);
        const elseBranch = s.else ? (s.else.kind === "Block" ? optBlock(s.else) : optStmt(s.else)[0]) : undefined;
        s.else = elseBranch as typeof s.else;
        if (s.cond.kind === "BoolLit") {
          if (s.cond.value) {
            changes.push(`Line ${s.line}: condition is always true; kept only the 'if' branch`);
            return [s.then];
          }
          changes.push(`Line ${s.line}: condition is always false; removed the 'if' branch`);
          return elseBranch ? [elseBranch] : [];
        }
        return [s];
      }
    }
  }

  // An expression is pure if evaluating it can only produce a value: no calls (they may print
  // or change arrays), no assignments and nothing that can fail at run time (division, indexing).
  function isPure(e: Expr): boolean {
    switch (e.kind) {
      case "IntLit": case "FloatLit": case "StringLit": case "BoolLit": case "Ident": return true;
      case "ArrayLit": return e.elements.every(isPure);
      case "StructLit": return e.fields.every((f) => isPure(f.value));
      case "Unary": return isPure(e.operand);
      case "Binary": return e.op !== "/" && e.op !== "%" && isPure(e.left) && isPure(e.right);
      case "Field": return isPure(e.target);
      default: return false;
    }
  }

  ast.body = optStmts(ast.body);
  return { ast, changes };
}
