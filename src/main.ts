import wordmarkSvg from "./brand/wordmark.svg?raw";
import "./ui/fonts.css";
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

statement   = ifStmt | whileStmt | forStmt | returnStmt | breakStmt | block | exprStmt ;
ifStmt      = "if" expression block [ "else" ( ifStmt | block ) ] ;
whileStmt   = "while" expression block ;
forStmt     = "for" IDENT "in" expression block ;
returnStmt  = "return" [ expression ] ;
breakStmt   = "break" ;                       (* only inside a loop *)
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
            | "(" expression ")" | "[" [ args ] "]" ;

(* Every keyword can also be written in Roman Sindhi (rakhes, jekadahen ...).
   The lexer turns it into the same token, so this grammar covers both. *)`;

const KEYWORD_TABLE: [string, string, string][] = [
  ["let", "rakhes", "declare a variable"], ["if", "jekadahen", "run a block when a condition is true"], ["else", "nata", "otherwise"],
  ["while", "jestain", "while / as long as"], ["for x in a", "har x men a", "for each x in a"],
  ["return", "motais", "return a value"], ["break", "behares", "leave the loop"], ["struct", "dhancho", "structure"],
  ["true / false", "sachmen / koormen", "the two bool values"], ["and / or / not", "ain / ya / na", "combine conditions"],
  ["print(x)", "chaap(x)", "print a value on its own line"], ["func, int, float, bool, string", "same in English", ""],
];

// The logo: Mehran written in Sindhi script (مهراڻ) in Lateef, the Sindhi typeface
// named after Shah Abdul Latif. The letters are outlines, so no font is needed.
// The browser-tab icon is its first two letters, مه, on a navy tile.
function svgFrom(text: string, cls: string, height: number): Element {
  const el = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
  el.setAttribute("class", cls);
  el.setAttribute("height", String(height));
  el.setAttribute("aria-hidden", "true");
  return document.importNode(el, true);
}

// ---------- theme: Light / Dark / System ----------
type ThemeChoice = "light" | "dark" | "system";
const root = document.documentElement;
const hostTheme = root.getAttribute("data-theme"); // claude.ai may set this on the page
const media = window.matchMedia("(prefers-color-scheme: dark)");
let themeChoice: ThemeChoice = "dark"; // the glow design is made dark-first
try {
  const saved = localStorage.getItem("mehran-theme-v2");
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
    try { localStorage.setItem("mehran-theme-v2", c); } catch { /* ignore */ }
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
  compiler.open(code, title);
  show("Compiler");
}

const HEADS: Record<Tab, [string, string]> = {
  Compiler: ["Compile a Mehran program", "Write code in the editor, then see what each phase of our hand-written compiler did with it."],
  "AI Coder": ["Let an AI write Mehran", "The AI has never seen this language. Our compiler checks each attempt and sends its errors back until the tests pass."],
  Evaluation: ["Measure the AI", "Run 30 fixed tasks and see how often the AI succeeds on the first try, and how much our error messages help it."],
  Language: ["The Mehran language", "Named after Mehran, the old name of Sindh and of the Indus river. Below: its keywords in English and Roman Sindhi, the grammar our parser follows, and the reference that is all the AI knows about Mehran."],
};

const page = (tab: Tab, body: HTMLElement) =>
  h("div", { class: "page" }, h("div", { class: "page-head" }, h("div", {}, h("h1", {}, HEADS[tab][0]), h("p", {}, HEADS[tab][1]))), body);

const views: Record<Tab, HTMLElement> = {
  Compiler: page("Compiler", compiler.el),
  "AI Coder": page("AI Coder", createAiView(openInCompiler)),
  Evaluation: page("Evaluation", createEvalView(openInCompiler)),
  Language: page("Language", h("section", { class: "lang-view" },
    h("div", { class: "col span-all" }, h("h3", {}, "Keywords in English and Roman Sindhi"),
      h("p", { class: "muted" }, "Both always work, even mixed in one program. The lexer turns each Sindhi word into the English token, so the parser and every later phase see no difference. The switch above the editor rewrites a program in one style."),
      h("table", { class: "grid kw-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "English"), h("th", {}, "Roman Sindhi"), h("th", {}, "Meaning"))),
        h("tbody", {}, ...KEYWORD_TABLE.map(([en, sd, meaning]) => h("tr", {}, h("td", { class: "mono" }, en), h("td", { class: "mono" }, sd), h("td", {}, meaning)))))),
    h("div", { class: "col" }, h("h3", {}, "Grammar (EBNF)"), h("p", { class: "muted" }, "Each rule is one method in our recursive-descent parser."), h("pre", { class: "code" }, GRAMMAR)),
    h("div", { class: "col" }, h("h3", {}, "The reference we give the AI"), h("p", { class: "muted" }, "The AI has never seen Mehran, so this is everything it knows."), h("pre", { class: "code wrap" }, LANGUAGE_REFERENCE)))),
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
      svgFrom(wordmarkSvg, "logo-wordmark", 52),
      h("span", { class: "logo" }, "mehran"),
      h("span", { class: "tagline" }, "a compiler construction project")),
    h("div", { class: "header-right" }, nav, h("div", { class: "theme-toggle", role: "group", "aria-label": "Theme" }, ...themeButtons))),
  main,
  h("footer", {}, "Mehran was written for a BSCS Compiler Construction course. The lexer, parser, type checker, optimizer, code generator and virtual machine are written by hand in TypeScript."));

applyTheme();
show("Compiler");
detectPageClaude();
