// The editor's files: several programs open as tabs, saved automatically in this browser
// (localStorage), so a refresh or a closed tab never loses work. Each file is its own
// program; Mehran has no imports, so files do not use each other.
// This module has no DOM code, so the tests can run it with a fake storage.

export interface MFile { id: string; name: string; code: string }
export interface FileState { files: MFile[]; active: string }
export interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

export const FILES_KEY = "mehran-files-v1";
export const EXT = ".mehran"; // the same extension as examples/ and the command-line runner
export const MAX_FILE_CHARS = 500_000; // one file; localStorage holds about 5 MB in all
export const MAX_FILES = 40;
const MAX_NAME = 60;

let counter = 0;
const newId = () => `f${Date.now().toString(36)}${(counter++).toString(36)}`;

/** A safe file name: no slashes or control characters, not too long, ending in .mehran. */
export function cleanName(raw: string): string {
  let base = raw.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  base = base.replace(/\.(mehran|mhr|txt)$/i, "").trim();
  base = base.replace(/^[.\s]+/, "").slice(0, MAX_NAME - EXT.length).trim();
  return (base || "untitled") + EXT;
}

/** The name itself if no other file has it, else "name 2.mehran", "name 3.mehran", ... */
export function uniqueName(state: FileState, wanted: string, exceptId?: string): string {
  const name = cleanName(wanted);
  const taken = new Set(state.files.filter((f) => f.id !== exceptId).map((f) => f.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const base = name.slice(0, -EXT.length);
  for (let i = 2; ; i++) {
    const next = `${base} ${i}${EXT}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** Line endings as \n, whatever computer the file came from. */
export function cleanCode(code: string): string {
  return code.replace(/\r\n?/g, "\n");
}

export function initialState(firstCode: string): FileState {
  const f = { id: newId(), name: "main" + EXT, code: firstCode };
  return { files: [f], active: f.id };
}

/** Reads the saved files. Anything missing, broken or tampered with falls back to one fresh file. */
export function loadFiles(store: KeyValueStore | null, firstCode: string): FileState {
  try {
    const raw = store?.getItem(FILES_KEY);
    if (!raw) return initialState(firstCode);
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== "object" || !Array.isArray((data as FileState).files)) return initialState(firstCode);
    const state: FileState = { files: [], active: "" };
    for (const f of (data as FileState).files.slice(0, MAX_FILES)) {
      if (!f || typeof f !== "object" || typeof f.code !== "string" || typeof f.name !== "string") continue;
      const id = typeof f.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(f.id) && !state.files.some((g) => g.id === f.id) ? f.id : newId();
      state.files.push({ id, name: uniqueName(state, f.name), code: cleanCode(f.code).slice(0, MAX_FILE_CHARS) });
    }
    if (state.files.length === 0) return initialState(firstCode);
    const active = (data as FileState).active;
    state.active = state.files.some((f) => f.id === active) ? active : state.files[0].id;
    return state;
  } catch {
    return initialState(firstCode);
  }
}

/** Saves the files. Returns false if the browser refused (storage full or switched off). */
export function saveFiles(store: KeyValueStore | null, state: FileState): boolean {
  if (!store) return false;
  try {
    store.setItem(FILES_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function activeFile(state: FileState): MFile {
  return state.files.find((f) => f.id === state.active) ?? state.files[0];
}

/** Adds a file and makes it the active one. Returns null when there are already MAX_FILES files. */
export function addFile(state: FileState, name: string, code: string): MFile | null {
  if (state.files.length >= MAX_FILES) return null;
  const f = { id: newId(), name: uniqueName(state, name), code: cleanCode(code) };
  state.files.push(f);
  state.active = f.id;
  return f;
}

export function renameFile(state: FileState, id: string, wanted: string): string {
  const f = state.files.find((x) => x.id === id);
  if (!f) return "";
  f.name = uniqueName(state, wanted, id);
  return f.name;
}

/** Removes a file. The last file is never removed: it is emptied instead. Returns the new active file. */
export function removeFile(state: FileState, id: string): MFile {
  const i = state.files.findIndex((f) => f.id === id);
  if (i < 0) return activeFile(state);
  if (state.files.length === 1) {
    state.files[0] = { id: newId(), name: "untitled" + EXT, code: "" };
    state.active = state.files[0].id;
    return state.files[0];
  }
  state.files.splice(i, 1);
  if (state.active === id) state.active = state.files[Math.min(i, state.files.length - 1)].id;
  return activeFile(state);
}

/** Puts a closed file back where it was (Undo after closing). A lone empty "untitled" file it left behind is replaced. */
export function restoreFile(state: FileState, file: MFile, index: number): MFile {
  const only = state.files.length === 1 ? state.files[0] : null;
  const f = { ...file };
  if (only && only.code === "" && only.name.startsWith("untitled")) {
    f.name = uniqueName({ files: [], active: "" }, f.name);
    state.files[0] = f;
  } else {
    if (state.files.some((x) => x.id === f.id)) f.id = newId();
    f.name = uniqueName(state, f.name);
    state.files.splice(Math.max(0, Math.min(index, state.files.length)), 0, f);
  }
  state.active = f.id;
  return f;
}
