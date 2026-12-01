// Ways to reach an AI model. The repair loop does not care which one it gets.
//  1. Claude built into the published page (no key needed), when the page offers it.
//  2. Your own API key: Anthropic, Google Gemini, Groq, or any OpenAI-compatible API (OpenAI, OpenRouter...).
//     The key stays in this browser tab's memory and is sent only to the provider you pick.
//  3. A recorded demo: real-looking replies saved in advance, for a demo with no internet.

import { table } from "../compiler/table.ts";
import { convertKeywords, keywordStyle, sindhiReply } from "../compiler/convert.ts";
import { EXAMPLES } from "../examples.ts";
import type { Message, Provider } from "./repair.ts";

// ---------- 1. Claude inside the published page ----------
type SampleFn = ((input: Message[], opts?: object) => Promise<{ text: string }>) | null;
let samplePromise: Promise<SampleFn> | null = null;

export function getPageClaude(): Promise<SampleFn> {
  if (!samplePromise) {
    const w = window as unknown as { claude?: { use?: (name: string) => Promise<SampleFn> } };
    samplePromise = w.claude?.use ? w.claude.use("sample").catch(() => null) : Promise.resolve(null);
  }
  return samplePromise;
}

export function pageClaudeProvider(sample: NonNullable<SampleFn>): Provider {
  return async (messages, system) => {
    const withSystem: Message[] = messages.map((m, i) => (i === 0 ? { ...m, content: `${system}\n\n${m.content}` } : m));
    try {
      const r = await sample(withSystem, { modelTier: "quick", cache: false });
      return nonEmpty(r.text);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === "rate_limited") throw new Error("Claude is rate-limited right now; wait a minute and try again.");
      if (err.code === "not_granted") throw new Error("Permission to ask Claude was not granted on this page.");
      throw new Error(err.message ?? String(e));
    }
  };
}

// ---------- 2. Your own API key ----------
export interface ApiSettings {
  vendor: "anthropic" | "gemini" | "groq" | "openai";
  apiKey: string;
  model: string;
  baseUrl: string; // only for OpenAI-compatible APIs
}

// Starting points only: use "List models" in the app to see the exact names your key can use.
export const DEFAULT_MODELS: Record<ApiSettings["vendor"], string> = {
  anthropic: "claude-haiku-5-5",
  gemini: "gemini-3.5-flash-lite",
  groq: "openai/gpt-oss-120b",
  openai: "",
};

const GROQ_BASE = "https://api.groq.com/openai/v1";

function openAiBase(s: ApiSettings): string {
  if (s.vendor === "groq") return GROQ_BASE;
  const bad = checkBaseUrl(s.baseUrl);
  if (bad) throw new Error(bad);
  return (s.baseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
}

async function request(url: string, init: RequestInit): Promise<any> {
  // Free tiers often answer 429 (too many requests) or 503 (busy): wait and try again, up to 3 times.
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch {
      throw new Error("the browser could not reach the provider. Check your internet connection. (The claude.ai page blocks outside websites; use mehran.html or npm run dev for API keys.)");
    }
    const text = await res.text();
    if ((res.status === 429 || res.status === 503) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new Error(`the provider rejected the API key (error ${res.status}). Check that the key is correct and active.`);
    if (res.status === 429) throw new Error("rate limit reached: the provider allows only a few requests per minute on this key. Wait a minute and try again.");
    if (!res.ok) throw new Error(`API error ${res.status}: ${text.slice(0, 300)}`);
    try { return JSON.parse(text); } catch { throw new Error("the provider sent an answer that is not valid JSON"); }
  }
}

/** Only HTTPS, or plain HTTP to this computer (for a local model server). */
export function checkBaseUrl(url: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol === "https:") return null;
    if (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return null;
    return "The base URL must start with https:// (plain http is allowed only for localhost), so your key is never sent unencrypted.";
  } catch {
    return "The base URL is not a valid web address.";
  }
}

// A real answer is a few kilobytes; anything far larger is a broken or hostile endpoint.
export const MAX_REPLY = 100_000;

function nonEmpty(text: string): string {
  if (typeof text !== "string" || !text.trim()) throw new Error("the AI returned an empty answer (the provider may have blocked it with a safety filter). Try again or choose another model.");
  if (text.length > MAX_REPLY) throw new Error(`the AI's answer was ${Math.round(text.length / 1000)} KB, far longer than any program for this task; we stopped instead of processing it`);
  return text;
}

const postJson = (url: string, headers: Record<string, string>, body: unknown) =>
  request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/** Asks the provider which models this key can use. */
export async function listModels(s: ApiSettings): Promise<string[]> {
  if (!s.apiKey) throw new Error("Enter an API key first.");
  if (s.vendor === "anthropic") {
    const data = await request("https://api.anthropic.com/v1/models?limit=100", { headers: {
      "x-api-key": s.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" } });
    return (data.data ?? []).map((m: { id: string }) => m.id);
  }
  if (s.vendor === "gemini") {
    // Gemini returns the list in pages; follow every page.
    const all: { name: string; supportedGenerationMethods?: string[] }[] = [];
    let token = "";
    for (let page = 0; page < 10; page++) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`;
      const data = await request(url, { headers: { "x-goog-api-key": s.apiKey } });
      all.push(...(data.models ?? []));
      token = data.nextPageToken ?? "";
      if (!token) break;
    }
    return all
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m) => m.name.replace(/^models\//, ""))
      .sort();
  }
  const data = await request(`${openAiBase(s)}/models`, { headers: { authorization: `Bearer ${s.apiKey}` } });
  // Keep chat models only (Groq also lists speech, TTS and safety models).
  return (data.data ?? []).map((m: { id: string }) => m.id)
    .filter((id: string) => !/whisper|tts|guard|orpheus|playai|embed|distil-whisper/i.test(id)).sort();
}

export function apiProvider(s: ApiSettings): Provider {
  return async (messages, system) => {
    if (!s.apiKey) throw new Error("Enter an API key first.");
    if (!s.model) throw new Error("Enter a model name first.");
    if (s.vendor === "anthropic") {
      const data = await postJson("https://api.anthropic.com/v1/messages", {
        "x-api-key": s.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      }, { model: s.model, max_tokens: 2000, system, messages });
      return nonEmpty((data.content ?? []).map((c: { text?: string }) => c.text ?? "").join(""));
    }
    if (s.vendor === "gemini") {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(s.model)}:generateContent`;
      const data = await postJson(url, { "x-goog-api-key": s.apiKey }, {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      });
      return nonEmpty((data.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join(""));
    }
    const data = await postJson(`${openAiBase(s)}/chat/completions`, { authorization: `Bearer ${s.apiKey}` }, {
      model: s.model,
      messages: [{ role: "system", content: system }, ...messages],
    });
    return nonEmpty(data.choices?.[0]?.message?.content ?? "");
  };
}

// ---------- 3. Recorded demo (offline) ----------
// Replies recorded in advance, with the kinds of mistakes AI models really make
// when writing a language they have never seen. Used only when you pick "Recorded demo".
export const RECORDINGS = table<string[]>({
  maxof: [
    "```mehran\ndef maxOf(arr):\n    best = arr[0]\n    for x in arr:\n        if x > best:\n            best = x\n    return best\n```",
    "```mehran\nfunc maxOf(arr: [int]) -> int {\n    let best = 0.0\n    for x in arr {\n        if x > best {\n            best = x\n        }\n    }\n    return best\n}\n```",
    "```mehran\nfunc maxOf(arr: [int]) -> int {\n    let best = 0\n    for x in arr {\n        if x > best {\n            best = x\n        }\n    }\n    return best\n}\n```",
    "```mehran\nfunc maxOf(arr: [int]) -> int {\n    let best = arr[0]\n    for x in arr {\n        if x > best {\n            best = x\n        }\n    }\n    return best\n}\n\n// demo\nprint(maxOf([3, 9, 2]))\nprint(maxOf([-5, -2, -9]))\n```",
  ],
  average: [
    "```mehran\nfunc average(nums: [int]) -> float {\n    let total = 0\n    for n in nums {\n        total += n\n    }\n    return total / len(nums)\n}\n```",
    "```mehran\nfunc average(nums: [int]) -> float {\n    let total = 0\n    for n in nums {\n        total = total + n\n    }\n    return total / len(nums)\n}\n```",
    "```mehran\nfunc average(nums: [int]) -> float {\n    let total = 0.0\n    for n in nums {\n        total = total + n\n    }\n    return total / len(nums)\n}\n\n// demo\nprint(average([80, 90, 70]))\nprint(average([1, 2]))\n```",
  ],
  fizzbuzz: [
    "```mehran\nfunc fizzBuzz(n: int) -> string {\n    if n % 15 == 0 {\n        return \"FizzBuzz\"\n    } elif n % 3 == 0 {\n        return \"Fizz\"\n    } elif n % 5 == 0 {\n        return \"Buzz\"\n    }\n    return n\n}\n```",
    "```mehran\nfunc fizzBuzz(n: int) -> string {\n    if n % 15 == 0 {\n        return \"FizzBuzz\"\n    } else if n % 3 == 0 {\n        return \"Fizz\"\n    } else if n % 5 == 0 {\n        return \"Buzz\"\n    }\n    return n\n}\n```",
    "```mehran\nfunc fizzBuzz(n: int) -> string {\n    if n % 15 == 0 {\n        return \"FizzBuzz\"\n    } else if n % 3 == 0 {\n        return \"Fizz\"\n    } else if n % 5 == 0 {\n        return \"Buzz\"\n    }\n    return str(n)\n}\n\n// demo\nlet i = 13\nwhile i <= 15 {\n    print(fizzBuzz(i))\n    i = i + 1\n}\n```",
  ],
});

export function recordedProvider(taskId: string): Provider {
  const replies = RECORDINGS[taskId];
  let i = 0;
  return async () => {
    if (!replies) throw new Error("There is no recording for this task. Recorded demos exist for: largest number, average and FizzBuzz.");
    await new Promise((r) => setTimeout(r, 700)); // pretend to think, so the timeline fills step by step
    return replies[Math.min(i++, replies.length - 1)];
  };
}

// ---------- Recorded "Fix with AI" replies (offline) ----------
// For the two error samples. The first reply for the type-checker sample misses one error
// on purpose, so the demo shows our compiler catching it and the AI fixing it on attempt 2.
const TYPE_SAMPLE_FIXED = `// This program has semantic errors on purpose.
func average(nums: [int]) -> int {
    let total = 0
    for n in nums {
        total = total + n
    }
    let avg: int = total / len(nums)
    return avg
}

let scores = [80, 90, 70]
print("Average: " + str(average(scores)))
`;

const RECORDED_FIXES = table<string[]>({
  "Errors: type checker": [
    "```mehran\n" + TYPE_SAMPLE_FIXED + "print(count)\n```\nFIXES:\n- Line 7: dividing by 2.0 gives a float, which cannot be stored in the int variable avg -> divide by len(nums), an int, which also gives the real average\n- Line 12: a string cannot be added to an int -> wrapped the number in str()",
    "```mehran\n" + TYPE_SAMPLE_FIXED + "print(len(scores))\n```\nFIXES:\n- Line 7: dividing by 2.0 gives a float, which cannot be stored in the int variable avg -> divide by len(nums), an int, which also gives the real average\n- Line 12: a string cannot be added to an int -> wrapped the number in str()\n- Line 13: count was never declared -> print the number of scores with len(scores)",
  ],
  "Errors: syntax (Python style)": [
    "```mehran\n// An AI model wrote this in Python style.\nfunc isEven(n: int) -> bool {\n    return n % 2 == 0\n}\n\nprint(isEven(4))\n```\nFIXES:\n- Line 2: Mehran blocks use { } instead of ':' and indentation -> replaced ':' with '{' and closed the function body with '}' after the return",
  ],
});

export function recordedFixProvider(code: string): Provider {
  // The error samples also match after the English/Sindhi switch; then the saved fix is rewritten in Sindhi too.
  const sindhi = keywordStyle(code) === "sindhi";
  const english = convertKeywords(code, "english").trim();
  const sample = EXAMPLES.find((e) => e.code.trim() === english);
  const replies = sample ? RECORDED_FIXES[sample.name] : undefined;
  let i = 0;
  return async () => {
    if (!replies) throw new Error("The recorded demo has fixes only for the two unchanged error samples (\"Errors: type checker\" and \"Errors: syntax\"). Choose Claude or an API key in the AI settings to fix your own code.");
    await new Promise((r) => setTimeout(r, 800));
    const reply = replies[Math.min(i++, replies.length - 1)];
    return sindhi ? sindhiReply(reply) : reply;
  };
}
