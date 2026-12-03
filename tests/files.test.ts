import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { activeFile, addFile, restoreFile, cleanCode, cleanName, FILES_KEY, initialState, loadFiles, MAX_FILE_CHARS, MAX_FILES, removeFile, renameFile, saveFiles, uniqueName, type KeyValueStore } from "../src/ui/files.ts";

const memory = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
};

describe("editor files", () => {
  it("starts with one file, main.mehran, holding the first sample", () => {
    const s = loadFiles(memory(), "print(1)");
    expect(s.files.length).toBe(1);
    expect(activeFile(s).name).toBe("main.mehran");
    expect(activeFile(s).code).toBe("print(1)");
  });

  it("saves and loads files, and remembers which one is open", () => {
    const store = memory();
    const s = initialState("a");
    addFile(s, "second", "b");
    expect(saveFiles(store, s)).toBe(true);
    const back = loadFiles(store, "x");
    expect(back.files.map((f) => f.name).join(",")).toBe("main.mehran,second.mehran");
    expect(activeFile(back).code).toBe("b");
  });

  it("cleans file names", () => {
    expect(cleanName("Errors: type checker")).toBe("Errors type checker.mehran");
    expect(cleanName("../../etc/passwd")).toBe("etc passwd.mehran");
    expect(cleanName("notes.txt")).toBe("notes.mehran");
    expect(cleanName("sort.MHR")).toBe("sort.mehran");
    expect(cleanName("bubble-sort.mehran")).toBe("bubble-sort.mehran");
    expect(cleanName("   ")).toBe("untitled.mehran");
    expect(cleanName("a\u0000b\nc")).toBe("a b c.mehran");
    expect(cleanName("x".repeat(500)).length <= 60).toBe(true);
  });

  it("never gives two files the same name", () => {
    const s = initialState("");
    addFile(s, "main", "");
    addFile(s, "MAIN.mehran", "");
    expect(s.files.map((f) => f.name).join(",")).toBe("main.mehran,main 2.mehran,MAIN 3.mehran");
    expect(uniqueName(s, "other")).toBe("other.mehran");
  });

  it("renames a file without clashing with another, and keeps its own name", () => {
    const s = initialState("");
    const b = addFile(s, "b", "")!;
    expect(renameFile(s, b.id, "main")).toBe("main 2.mehran");
    expect(renameFile(s, b.id, "main 2")).toBe("main 2.mehran");
  });

  it("closing a file opens its neighbour; the last file is emptied, never removed", () => {
    const s = initialState("a");
    const b = addFile(s, "b", "b")!;
    const c = addFile(s, "c", "c")!;
    s.active = b.id;
    expect(removeFile(s, b.id).id).toBe(c.id);
    removeFile(s, c.id);
    const last = removeFile(s, s.files[0].id);
    expect(s.files.length).toBe(1);
    expect(last.code).toBe("");
    expect(last.name).toBe("untitled.mehran");
  });

  it("limits how many files can be open", () => {
    const s = initialState("");
    for (let i = 0; i < MAX_FILES + 5; i++) addFile(s, "f", "");
    expect(s.files.length).toBe(MAX_FILES);
    expect(addFile(s, "one more", "")).toBe(null);
  });

  it("turns Windows line endings into \\n", () => {
    expect(cleanCode("a\r\nb\rc")).toBe("a\nb\nc");
  });

  it("survives broken or tampered storage", () => {
    for (const bad of ["{", "null", "[]", '{"files":5}', '{"files":[{"name":1}]}', '{"files":[],"active":"x"}']) {
      const store = memory();
      store.data.set(FILES_KEY, bad);
      const s = loadFiles(store, "fresh");
      expect(activeFile(s).code).toBe("fresh");
    }
    const store = memory();
    store.data.set(FILES_KEY, JSON.stringify({ files: [{ id: "__proto__", name: "<img src=x>", code: "x".repeat(MAX_FILE_CHARS + 10) }, { id: "a", name: "a", code: "ok" }], active: "nope" }));
    const s = loadFiles(store, "");
    expect(s.files.length).toBe(2);
    expect(s.files[0].code.length).toBe(MAX_FILE_CHARS);
    expect(s.files[0].name).toBe("img src=x.mehran");
    expect(s.active).toBe(s.files[0].id);
  });

  it("reports when the browser refuses to save, instead of crashing", () => {
    const full: KeyValueStore = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } };
    expect(saveFiles(full, initialState("a"))).toBe(false);
    expect(saveFiles(null, initialState("a"))).toBe(false);
    expect(activeFile(loadFiles(null, "a")).code).toBe("a");
  });

  it("Undo after closing puts the file back in its place", () => {
    const s = initialState("a");
    const b = addFile(s, "b", "bb")!;
    addFile(s, "c", "cc");
    const closed = { ...b };
    removeFile(s, b.id);
    const back = restoreFile(s, closed, 1);
    expect(s.files.map((f) => f.name).join(",")).toBe("main.mehran,b.mehran,c.mehran");
    expect(s.active).toBe(back.id);
    // Closing the only file leaves an empty "untitled"; Undo replaces it instead of keeping both.
    const one = initialState("x");
    const only = { ...one.files[0] };
    removeFile(one, only.id);
    restoreFile(one, only, 0);
    expect(one.files.length).toBe(1);
    expect(activeFile(one).code).toBe("x");
  });
});
