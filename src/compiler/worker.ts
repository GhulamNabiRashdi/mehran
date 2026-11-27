// Runs the compiler and the VM in a background thread (a Web Worker), so a long or
// endless program never freezes the page, and the Stop button can end it.
import { compileAndRun } from "./index.ts";

self.onmessage = (e: MessageEvent<{ id: number; src: string; maxSteps: number }>) => {
  const { id, src, maxSteps } = e.data;
  const post = (self as unknown as Worker).postMessage.bind(self);
  try {
    post({ id, result: compileAndRun(src, { maxSteps }) });
  } catch (err) {
    // If the result cannot be sent back, tell the page instead of going silent.
    post({ id, failed: (err as Error).message });
  }
};
