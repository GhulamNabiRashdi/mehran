// Command-line runner: npm run mehran -- examples/fib.mehran
import { readFileSync } from "node:fs";
import { compileAndRun, formatError } from "./compiler/index.ts";

const file = process.argv[2];
if (!file) {
  console.error("usage: npm run mehran -- <file.mehran>");
  process.exit(1);
}
const result = compileAndRun(readFileSync(file, "utf8"));
for (const e of result.errors) console.error(formatError(e));
if (result.run) {
  for (const line of result.run.output) console.log(line);
  if (result.run.error) console.error(formatError(result.run.error));
}
process.exit(result.ok && !result.run?.error ? 0 : 1);
