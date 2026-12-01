// Which AI the app uses. Shown as a small panel at the top of the AI Coder and Evaluation tabs.

import { apiProvider, checkBaseUrl, DEFAULT_MODELS, getPageClaude, listModels, pageClaudeProvider, recordedFixProvider, recordedProvider, type ApiSettings } from "../ai/providers.ts";
import type { Provider } from "../ai/repair.ts";
import { h } from "./dom.ts";

export type Mode = "page" | "api" | "recorded";

export interface AiSettings {
  mode: Mode;
  pageAvailable: boolean;
  api: ApiSettings;
  models: string[];
  listMessage: string;
  listeners: Set<() => void>;
}

export const settings: AiSettings = {
  mode: "recorded",
  pageAvailable: false,
  api: { vendor: "gemini", apiKey: "", model: DEFAULT_MODELS.gemini, baseUrl: "" },
  models: [],
  listMessage: "",
  listeners: new Set(),
};

// "Remember on this computer" (off unless ticked): the key is kept in this browser's
// localStorage, never in the code or the repository, so a visitor never gets it.
// With a remembered key the app opens on "My API key"; without one, on the offline demo.
const SAVED = "mehran-ai-key";
const VENDORS = ["gemini", "groq", "anthropic", "openai"] as const;
export let remember = false;

function loadSaved() {
  try {
    const raw = localStorage.getItem(SAVED);
    if (!raw) return;
    const s = JSON.parse(raw) as Partial<ApiSettings>;
    if (typeof s.apiKey !== "string" || !s.apiKey || !VENDORS.includes(s.vendor as ApiSettings["vendor"])) return;
    const baseUrl = typeof s.baseUrl === "string" ? s.baseUrl : "";
    if (baseUrl && checkBaseUrl(baseUrl)) return;
    settings.api = {
      vendor: s.vendor as ApiSettings["vendor"],
      apiKey: s.apiKey,
      model: typeof s.model === "string" && s.model ? s.model : DEFAULT_MODELS[s.vendor as ApiSettings["vendor"]],
      baseUrl,
    };
    settings.mode = "api";
    remember = true;
  } catch { /* storage blocked or corrupted: start without it */ }
}
loadSaved();

function save() {
  try {
    if (remember && settings.api.apiKey) localStorage.setItem(SAVED, JSON.stringify(settings.api));
    else localStorage.removeItem(SAVED);
  } catch { /* storage blocked: the key just stays in memory */ }
}

const changed = () => { save(); settings.listeners.forEach((f) => f()); };

export async function detectPageClaude() {
  const sample = await getPageClaude();
  if (sample) {
    settings.pageAvailable = true;
    settings.mode = "page"; // on claude.ai, API keys cannot work (the page may only reach Claude)
    changed();
  }
}

export async function providerFor(taskId: string): Promise<Provider> {
  if (settings.mode === "recorded") return recordedProvider(taskId);
  if (settings.mode === "api") return apiProvider(settings.api);
  const sample = await getPageClaude();
  if (!sample) throw new Error("Claude is not available on this page. Choose 'My API key' or 'Recorded demo'.");
  return pageClaudeProvider(sample);
}

/** The AI used by "Fix with AI" in the Compiler tab. */
export async function fixProviderFor(code: string): Promise<Provider> {
  if (settings.mode === "recorded") return recordedFixProvider(code);
  return providerFor("fix");
}

export function modeLabel(): string {
  if (settings.mode === "page") return "Claude, built into this page";
  const names = { gemini: "Gemini", groq: "Groq", anthropic: "Anthropic", openai: "OpenAI-compatible API" } as const;
  if (settings.mode === "api") return `${names[settings.api.vendor]}, ${settings.api.model || "no model chosen"}`;
  return "recorded demo (works offline)";
}

export function settingsPanel(): HTMLElement {
  const wrap = h("details", { class: "settings" });
  const summary = h("summary", {});
  const body = h("div", { class: "settings-body" });
  wrap.append(summary, body);

  function render() {
    summary.textContent = `AI: ${modeLabel()}`;
    body.replaceChildren();
    const radio = (mode: Mode, label: string, note: string, disabled = false) =>
      h("label", { class: disabled ? "radio disabled" : "radio" },
        h("input", { type: "radio", name: "ai-mode", value: mode, checked: settings.mode === mode, disabled,
          onchange: () => { settings.mode = mode; changed(); } }),
        h("span", {}, h("strong", {}, label), h("span", { class: "muted" }, ` ${note}`)));

    body.append(
      radio("page", "Claude (built into this page)", settings.pageAvailable ? "no key needed; asks your permission the first time" : "only works on the published claude.ai page", !settings.pageAvailable),
      radio("api", "My API key", settings.pageAvailable
        ? "not available on claude.ai: this page may only talk to Claude. Open mehran.html on your computer to use Gemini or Groq."
        : "Google Gemini, Groq, Anthropic or any OpenAI-compatible API", settings.pageAvailable),
      radio("recorded", "Recorded demo", "offline; works only for the demo task, Average and FizzBuzz"),
    );

    if (settings.mode === "api") {
      const a = settings.api;
      const names: Record<ApiSettings["vendor"], string> = {
        gemini: "Google Gemini", groq: "Groq", anthropic: "Anthropic (Claude)", openai: "Other OpenAI-compatible API",
      };
      const vendor = h("select", {
        onchange: (e: Event) => { a.vendor = (e.target as HTMLSelectElement).value as ApiSettings["vendor"]; a.model = DEFAULT_MODELS[a.vendor]; settings.models = []; settings.listMessage = ""; changed(); },
      }, ...(["gemini", "groq", "anthropic", "openai"] as const).map((v) => h("option", { value: v, selected: a.vendor === v }, names[v])));
      const key = h("input", { type: "password", placeholder: "paste your API key", value: a.apiKey, autocomplete: "off",
        oninput: (e: Event) => { a.apiKey = (e.target as HTMLInputElement).value.trim(); save(); } });
      const rememberBox = h("label", { class: "remember" },
        h("input", { type: "checkbox", checked: remember, onchange: (e: Event) => { remember = (e.target as HTMLInputElement).checked; changed(); } }),
        h("span", {}, "Remember on this computer", h("span", { class: "muted" }, " (only in this browser; never tick it on a shared or lab computer)")));
      // After "List models": a dropdown with every model the key can use. Before: type a name.
      const model = settings.models.length
        ? h("select", { onchange: (e: Event) => { a.model = (e.target as HTMLSelectElement).value; changed(); } },
          ...settings.models.map((m) => h("option", { value: m, selected: m === a.model }, m)))
        : h("input", { type: "text", placeholder: "model name", value: a.model,
          onchange: (e: Event) => { a.model = (e.target as HTMLInputElement).value.trim(); changed(); } });
      const listStatus = h("span", { class: settings.listMessage.startsWith("Could not") ? "list-msg bad" : "list-msg" }, settings.listMessage);
      const listBtn = h("button", { type: "button", onclick: async () => {
        listStatus.className = "list-msg";
        listStatus.textContent = "Asking the provider...";
        try {
          settings.models = await listModels(a);
          if (settings.models.length && !settings.models.includes(a.model)) a.model = settings.models[0];
          settings.listMessage = settings.models.length
            ? `${settings.models.length} models found. Choose one from the Model dropdown.`
            : "The provider returned no chat models for this key.";
        } catch (err) {
          settings.listMessage = `Could not list models: ${(err as Error).message}`;
        }
        changed();
      } }, "List models");
      body.append(
        h("div", { class: "api-grid" },
          h("label", {}, "Provider", vendor), h("label", {}, settings.models.length ? `Model (${settings.models.length} available)` : "Model", model), h("label", {}, "API key", key),
          a.vendor === "openai" ? h("label", {}, "Base URL", h("input", { type: "text", placeholder: "https://api.openai.com/v1", value: a.baseUrl,
            onchange: (e: Event) => {
            a.baseUrl = (e.target as HTMLInputElement).value.trim();
            const bad = checkBaseUrl(a.baseUrl);
            settings.listMessage = bad ? `Could not use this address: ${bad}` : "";
            changed();
          } })) : h("span", {})),
        h("div", { class: "toolbar" }, listBtn, listStatus),
        rememberBox,
        h("p", { class: "muted small" }, remember
          ? "Your key is saved in this browser on this computer, and sent only to the provider you choose. Untick the box to delete it."
          : "The key stays in this tab's memory until you close it, and is sent only to the provider you choose. Free tiers have rate limits; the evaluation makes many calls."));
    }
  }
  settings.listeners.add(render);
  render();
  return wrap;
}
