// Phase 1: Lexer. Turns source text into tokens, each with its line and column.
// Statements end at a newline: like Go, the lexer inserts a NEWLINE token only
// after a token that can end a statement (identifier, literal, ')', ']', '}', return ...).

import { table } from "./table.ts";
import type { CompileError } from "./errors.ts";

export type TokenType =
  | "int" | "float" | "string" | "ident" | "keyword" | "symbol" | "newline" | "eof";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  col: number;
  raw?: string; // the word as written, when it was a Sindhi keyword (value holds the English one)
}

export const KEYWORDS = new Set([
  "func", "let", "struct", "if", "else", "while", "for", "in", "return", "break",
  "true", "false", "and", "or", "not",
  "int", "float", "bool", "string",
]);

// Casual Roman Sindhi keywords. Both spellings work; the lexer turns each Sindhi
// word into the English token, so the parser and every later phase never see a difference.
export const SINDHI = table<string>({
  rakhes: "let", jekadahen: "if", nata: "else", jestain: "while",
  har: "for", men: "in", motais: "return", behares: "break", dhancho: "struct",
  sachmen: "true", koormen: "false", ain: "and", ya: "or", na: "not",
});
// Built-in functions with a Sindhi name.
export const SINDHI_BUILTINS = table<string>({ chaap: "print" });
export const TO_SINDHI = table<string>(Object.fromEntries(
  [...Object.entries(SINDHI), ...Object.entries(SINDHI_BUILTINS)].map(([sd, en]) => [en, sd])));

// Longest symbols first so "->" is matched before "-".
const SYMBOLS = [
  "->", "==", "!=", "<=", ">=",
  "(", ")", "{", "}", "[", "]", ",", ":", ";", ".",
  "+", "-", "*", "/", "%", "<", ">", "=",
];

// Symbols from other languages that AI models often write, with a helpful fix.
const FOREIGN = table<string>({
  "&&": "Mehran uses 'and' instead of '&&'",
  "||": "Mehran uses 'or' instead of '||'",
  "++": "Mehran has no '++'; write 'x = x + 1'",
  "--": "Mehran has no '--'; write 'x = x - 1'",
  "+=": "Mehran has no '+='; write 'x = x + value'",
  "-=": "Mehran has no '-='; write 'x = x - value'",
  "*=": "Mehran has no '*='; write 'x = x * value'",
  "/=": "Mehran has no '/='; write 'x = x / value'",
  "=>": "Mehran has no '=>'; functions are written 'func name(a: int) -> int { ... }'",
});

function endsStatement(t: Token): boolean {
  if (t.type === "int" || t.type === "float" || t.type === "string" || t.type === "ident") return true;
  if (t.type === "keyword") {
    return ["return", "break", "true", "false", "int", "float", "bool", "string"].includes(t.value);
  }
  return t.type === "symbol" && (t.value === ")" || t.value === "]" || t.value === "}");
}

export function lex(src: string): { tokens: Token[]; errors: CompileError[] } {
  const tokens: Token[] = [];
  const errors: CompileError[] = [];
  let i = 0, line = 1, col = 1;

  const err = (message: string, l = line, c = col) =>
    errors.push({ phase: "lexer", line: l, col: c, message, severity: "error" });
  const push = (type: TokenType, value: string, l: number, c: number) =>
    tokens.push({ type, value, line: l, col: c });
  const advance = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (src[i] === "\n") { line++; col = 1; } else { col++; }
      i++;
    }
  };

  while (i < src.length) {
    const ch = src[i];

    if (ch === "\n") {
      const last = tokens[tokens.length - 1];
      if (last && endsStatement(last)) push("newline", "\\n", line, col);
      advance();
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") { advance(); continue; }

    // Comments run to the end of the line.
    if (ch === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") advance();
      continue;
    }

    const startLine = line, startCol = col;

    // Numbers: 42 is an int, 4.2 is a float, 4.2.1 is an error.
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (/[0-9]/.test(src[j] ?? "")) j++;
      let isFloat = false;
      if (src[j] === "." && /[0-9]/.test(src[j + 1] ?? "")) {
        isFloat = true;
        j++;
        while (/[0-9]/.test(src[j] ?? "")) j++;
        if (src[j] === "." && /[0-9]/.test(src[j + 1] ?? "")) {
          while (/[0-9.]/.test(src[j] ?? "")) j++;
          err(`invalid number '${src.slice(i, j)}'`, startLine, startCol);
          advance(j - i);
          continue;
        }
      }
      if (/[A-Za-z_]/.test(src[j] ?? "")) {
        while (/[A-Za-z0-9_]/.test(src[j] ?? "")) j++;
        err(`invalid number '${src.slice(i, j)}': names cannot start with a digit`, startLine, startCol);
        advance(j - i);
        continue;
      }
      push(isFloat ? "float" : "int", src.slice(i, j), startLine, startCol);
      advance(j - i);
      continue;
    }

    // Identifiers and keywords.
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (/[A-Za-z0-9_]/.test(src[j] ?? "")) j++;
      const word = src.slice(i, j);
      if (word in SINDHI) tokens.push({ type: "keyword", value: SINDHI[word], line: startLine, col: startCol, raw: word });
      else if (word in SINDHI_BUILTINS) tokens.push({ type: "ident", value: SINDHI_BUILTINS[word], line: startLine, col: startCol, raw: word });
      else push(KEYWORDS.has(word) ? "keyword" : "ident", word, startLine, startCol);
      advance(j - i);
      continue;
    }

    // Strings in double quotes, with \n \t \" \\ escapes.
    if (ch === '"') {
      advance();
      let value = "";
      let closed = false;
      while (i < src.length && src[i] !== "\n") {
        if (src[i] === '"') { closed = true; advance(); break; }
        if (src[i] === "\\") {
          const next = src[i + 1];
          const map = table<string>({ n: "\n", t: "\t", '"': '"', "\\": "\\" });
          if (next !== undefined && next in map) { value += map[next]; advance(2); continue; }
          err(`unknown escape '\\${next ?? ""}' in string`);
          advance(2);
          continue;
        }
        value += src[i];
        advance();
      }
      if (!closed) { err("unclosed string: missing '\"'", startLine, startCol); continue; }
      push("string", value, startLine, startCol);
      continue;
    }

    if (ch === "'") {
      err("strings use double quotes \"...\", not single quotes", startLine, startCol);
      advance();
      while (i < src.length && src[i] !== "'" && src[i] !== "\n") advance();
      if (src[i] === "'") advance();
      continue;
    }

    const two = src.slice(i, i + 2);
    if (two in FOREIGN) { err(FOREIGN[two]); advance(2); continue; }
    if (ch === "!" && src[i + 1] !== "=") { err("Mehran uses 'not' instead of '!'"); advance(); continue; }

    const sym = SYMBOLS.find((s) => src.startsWith(s, i));
    if (sym) { push("symbol", sym, startLine, startCol); advance(sym.length); continue; }

    err(`unknown character '${ch}'`);
    advance();
  }

  const last = tokens[tokens.length - 1];
  if (last && endsStatement(last)) push("newline", "\\n", line, col);
  push("eof", "", line, col);
  return { tokens, errors };
}
