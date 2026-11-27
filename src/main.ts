import "./ui/style.css";
import { LANGUAGE_REFERENCE } from "./ai/reference.ts";
import { createAiView } from "./ui/aiView.ts";
import { createCompilerView } from "./ui/compilerView.ts";
import { h } from "./ui/dom.ts";
import { createEvalView } from "./ui/evalView.ts";
import { detectPageClaude } from "./ui/settings.ts";

const GRAMMAR = `program     = { declaration } EOF ;
declaration = funcDecl | varDecl | statement ;
funcDecl    = "func" IDENT "(" [ params ] ")" [ "->" type ] block ;
params      = param { "," param } ;
param       = IDENT ":" type ;
varDecl     = "let" IDENT [ ":" type ] "=" expression ;
type        = "int" | "float" | "bool" | "string" | "[" type "]" ;

statement   = ifStmt | whileStmt | forStmt | returnStmt | block | exprStmt ;
ifStmt      = "if" expression block [ "else" ( ifStmt | block ) ] ;
whileStmt   = "while" expression block ;
forStmt     = "for" IDENT "in" expression block ;
returnStmt  = "return" [ expression ] ;
block       = "{" { declaration } "}" ;
exprStmt    = expression ;

expression  = assignment ;
assignment  = logicOr [ "=" assignment ] ;   (* left side: a variable or a[i] *)
logicOr     = logicAnd { "or" logicAnd } ;
logicAnd    = equality { "and" equality } ;
equality    = comparison { ( "==" | "!=" ) comparison } ;
comparison  = term { ( "<" | "<=" | ">" | ">=" ) term } ;
term        = factor { ( "+" | "-" ) factor } ;
factor      = unary { ( "*" | "/" | "%" ) unary } ;
unary       = ( "not" | "-" ) unary | postfix ;
postfix     = primary { "(" [ args ] ")" | "[" expression "]" } ;
args        = expression { "," expression } ;
primary     = INT | FLOAT | STRING | "true" | "false" | IDENT
            | "(" expression ")" | "[" [ args ] "]" ;`;

// The logo: a tiny railroad diagram, the drawing used for grammars (and for our pipeline).
function logoMark(): SVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag: string, attrs: Record<string, string>) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const s = el("svg", { width: "40", height: "22", viewBox: "0 0 40 22", "aria-hidden": "true", class: "logo-mark" });
  s.append(
    el("path", { d: "M1 11h9M30 11h9", stroke: "currentColor", "stroke-width": "2", fill: "none" }),
    el("rect", { x: "10", y: "4", width: "20", height: "14", rx: "2", fill: "none", stroke: "currentColor", "stroke-width": "2" }),
    el("path", { d: "M5 11c0-6 3-9 7-9h16c4 0 7 3 7 9", stroke: "var(--blue)", "stroke-width": "2", fill: "none" }),
    el("circle", { cx: "1.5", cy: "11", r: "1.5", fill: "currentColor" }),
    el("circle", { cx: "38.5", cy: "11", r: "1.5", fill: "currentColor" }));
  return s;
}

// ---------- theme: Light / Dark / System ----------
type ThemeChoice = "light" | "dark" | "system";
const root = document.documentElement;
const hostTheme = root.getAttribute("data-theme"); // claude.ai may set this on the page
const media = window.matchMedia("(prefers-color-scheme: dark)");
let themeChoice: ThemeChoice = "system";
try {
  const saved = localStorage.getItem("saral-theme");
  if (saved === "light" || saved === "dark" || saved === "system") themeChoice = saved;
} catch { /* storage may be unavailable */ }

function applyTheme() {
  const dark = themeChoice === "dark" || (themeChoice === "system" && (hostTheme ? hostTheme === "dark" : media.matches));
  root.setAttribute("data-theme", dark ? "dark" : "light");
  themeButtons.forEach((b) => b.classList.toggle("active", b.dataset.choice === themeChoice));
}
const themeButtons = (["light", "dark", "system"] as const).map((c) => {
  const b = h("button", { "data-choice": c, "aria-label": `${c} theme`, onclick: () => {
    themeChoice = c;
    try { localStorage.setItem("saral-theme", c); } catch { /* ignore */ }
    applyTheme();
  } }, c === "light" ? "Light" : c === "dark" ? "Dark" : "Auto");
  return b;
});
media.addEventListener("change", applyTheme);

const app = document.getElementById("app")!;
const compiler = createCompilerView();
const tabs = ["Compiler", "AI Coder", "Evaluation", "Language"] as const;
type Tab = (typeof tabs)[number];

function openInCompiler(code: string, title: string) {
  compiler.load(code, title);
  show("Compiler");
}

const HEADS: Record<Tab, [string, string]> = {
  Compiler: ["Compile a Saral program", "Write code in the editor, then see what each phase of our hand-written compiler did with it."],
  "AI Coder": ["Let an AI write Saral", "The AI has never seen this language. Our compiler checks each attempt and sends its errors back until the tests pass."],
  Evaluation: ["Measure the AI", "Run 30 fixed tasks and see how often the AI succeeds on the first try, and how much our error messages help it."],
  Language: ["The Saral language", "The grammar our parser follows, and the reference that is all the AI knows about Saral."],
};

const page = (tab: Tab, body: HTMLElement) =>
  h("div", { class: "page" }, h("div", { class: "page-head" }, h("div", {}, h("h1", {}, HEADS[tab][0]), h("p", {}, HEADS[tab][1]))), body);

const views: Record<Tab, HTMLElement> = {
  Compiler: page("Compiler", compiler.el),
  "AI Coder": page("AI Coder", createAiView(openInCompiler)),
  Evaluation: page("Evaluation", createEvalView(openInCompiler)),
  Language: page("Language", h("section", { class: "lang-view" },
    h("div", { class: "col" }, h("h3", {}, "Grammar (EBNF)"), h("p", { class: "muted" }, "Each rule is one method in our recursive-descent parser."), h("pre", { class: "code" }, GRAMMAR)),
    h("div", { class: "col" }, h("h3", {}, "The reference we give the AI"), h("p", { class: "muted" }, "The AI has never seen Saral, so this is everything it knows."), h("pre", { class: "code wrap" }, LANGUAGE_REFERENCE)))),
};

const nav = h("nav", { class: "tabs", role: "tablist" });
const main = h("main", {});
function show(tab: Tab) {
  nav.querySelectorAll("button").forEach((b) => {
    const active = b.textContent === tab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
  main.replaceChildren(views[tab]);
}
tabs.forEach((t) => nav.append(h("button", { class: "tab", role: "tab", onclick: () => show(t) }, t)));

app.append(
  h("header", { class: "top" },
    h("div", { class: "brand" },
      logoMark(),
      h("span", { class: "logo" }, "saral"),
      h("span", { class: "tagline" }, "a compiler construction project")),
    h("div", { class: "header-right" }, nav, h("div", { class: "theme-toggle", role: "group", "aria-label": "Theme" }, ...themeButtons))),
  main,
  h("footer", {}, "Saral was written for a BSCS Compiler Construction course. The lexer, parser, type checker, optimizer, code generator and virtual machine are written by hand in TypeScript."));

applyTheme();
show("Compiler");
detectPageClaude();
