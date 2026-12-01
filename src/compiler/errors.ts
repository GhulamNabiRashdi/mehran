// One error shape for every phase. The UI underlines errors with it,
// and the AI repair loop sends exactly this back to the model.

export type Phase = "lexer" | "parser" | "semantic" | "runtime" | "test" | "keywords";

export interface CompileError {
  phase: Phase;
  line: number;
  col: number;
  message: string;
  severity: "error" | "warning";
}

export function formatError(e: CompileError): string {
  const where = e.line > 0 ? `Line ${e.line}:${e.col}: ` : "";
  return `[${e.phase}] ${where}${e.message}`;
}
