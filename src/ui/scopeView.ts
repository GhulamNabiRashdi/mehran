// Scopes drawn as nested boxes: the global scope holds functions and structs, a function
// holds its blocks, and each box lists the names declared in it with their type and slot.
// A name is visible in its own box and in every box inside it (except that functions
// cannot see global variables, which is why function boxes have a double border).

import type { ScopeInfo, SymbolEntry } from "../compiler/checker.ts";
import { h } from "./dom.ts";

export function scopeBoxes(scopes: ScopeInfo[], symbols: SymbolEntry[]): HTMLElement {
  const byParent = new Map<number | null, ScopeInfo[]>();
  for (const s of scopes) {
    const list = byParent.get(s.parent) ?? [];
    list.push(s);
    byParent.set(s.parent, list);
  }
  const render = (s: ScopeInfo): HTMLElement => {
    const names = symbols.filter((x) => x.scopeId === s.id && x.kind !== "struct" && x.kind !== "function");
    const kids = (byParent.get(s.id) ?? []).sort((a, b) => a.line - b.line);
    return h("div", { class: `scope-box ${s.kind}` },
      h("div", { class: "scope-head" },
        h("span", { class: "scope-name" }, s.label),
        h("span", { class: "scope-line" }, `line ${s.line}`)),
      names.length
        ? h("ul", { class: "scope-vars" }, ...names.map((v) => h("li", {},
          h("span", { class: "v-name" }, v.name),
          h("span", { class: "v-type" }, v.type),
          h("span", { class: "v-kind" }, v.kind === "variable" ? "" : v.kind),
          h("span", { class: "v-slot" }, v.slot !== undefined ? `slot ${v.slot}` : ""))))
        : h("p", { class: "scope-empty" }, s.kind === "global" ? "No global variables." : "Declares no names."),
      ...kids.map(render));
  };
  const roots = byParent.get(null) ?? [];
  return h("div", { class: "scopes" }, ...roots.map(render));
}
