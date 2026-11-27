// A small expect() for Node's built-in test runner (node:test), so the project needs no
// third-party test framework. Run the tests with: npm test
import assert from "node:assert/strict";

function matchesSubset(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== "object") return Object.is(actual, expected);
  if (actual === null || typeof actual !== "object") return false;
  return Object.entries(expected as object).every(([k, v]) => matchesSubset((actual as Record<string, unknown>)[k], v));
}

export function expect<T>(actual: T) {
  return {
    toBe: (v: unknown) => assert.strictEqual(actual, v),
    toEqual: (v: unknown) => assert.deepStrictEqual(actual, v),
    toMatch: (re: RegExp) => assert.match(String(actual), re),
    toHaveLength: (n: number) => assert.strictEqual((actual as { length: number }).length, n),
    toBeDefined: () => assert.notStrictEqual(actual, undefined),
    toContain: (part: unknown) => assert.ok((actual as unknown as { includes(x: unknown): boolean }).includes(part), `expected to contain ${String(part)}`),
    toMatchObject: (obj: object) => assert.ok(matchesSubset(actual, obj), `expected ${JSON.stringify(actual)} to match ${JSON.stringify(obj)}`),
    toBeGreaterThan: (n: number) => assert.ok((actual as number) > n, `expected ${String(actual)} > ${n}`),
    toBeGreaterThanOrEqual: (n: number) => assert.ok((actual as number) >= n, `expected ${String(actual)} >= ${n}`),
    toBeLessThan: (n: number) => assert.ok((actual as number) < n, `expected ${String(actual)} < ${n}`),
  };
}
