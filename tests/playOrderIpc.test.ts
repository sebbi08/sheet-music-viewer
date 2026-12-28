import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CONFIG_FILE } from "../src/folderConfig";
import { setLockRetryDelays } from "../src/pdfMarkup/lockRetry";
import { loadSheetSettings, savePlayOrder, savePlayOrderInputSchema } from "../src/trcpLib";

// trcpLib.ts imports Electron at the top; the play order functions do not use it.
vi.mock("electron", () => ({ app: { isPackaged: false }, autoUpdater: {}, dialog: {} }));

const dsOrder = {
  version: 1 as const,
  steps: [
    { page: 1, marks: [0.5] },
    { page: 2, marks: [0, 0.5] },
    { page: 1, holes: [[0, 0.5]] as [number, number][], marks: [0.5] },
    { page: 2, marks: [0, 0.5] },
  ],
};

let dir: string;
let previousDelays: readonly number[];
const configPath = () => path.join(dir, CONFIG_FILE);
const pdfPath = () => path.join(dir, "A", "a.pdf");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "smv-playorder-"));
  previousDelays = setLockRetryDelays([]);
});
afterEach(() => {
  vi.restoreAllMocks();
  setLockRetryDelays(previousDelays);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("play order over tRPC", () => {
  test("savePlayOrderInputSchema rejects a sheet outside the folder, page 0, mark 1.5, empty steps; accepts null", () => {
    const ok = { folder: dir, pdfPath: pdfPath(), playOrder: dsOrder };
    const parse = (v: unknown) => savePlayOrderInputSchema.safeParse(v).success;
    expect(parse(ok)).toBe(true);
    expect(parse({ ...ok, playOrder: null })).toBe(true);
    expect(parse({ ...ok, pdfPath: path.join(os.tmpdir(), "x.pdf") })).toBe(false);
    expect(parse({ ...ok, playOrder: { version: 1, steps: [{ page: 0 }] } })).toBe(false);
    expect(parse({ ...ok, playOrder: { version: 1, steps: [{ page: 1, marks: [1.5] }] } })).toBe(false);
    expect(parse({ ...ok, playOrder: { version: 1, steps: [] } })).toBe(false);
  });

  test("a saved play order is loaded again", async () => {
    expect(await savePlayOrder({ folder: dir, pdfPath: pdfPath(), playOrder: dsOrder })).toEqual({ ok: true });
    expect(await loadSheetSettings({ folder: dir, pdfPath: pdfPath() })).toMatchObject({
      kind: "ok",
      playOrder: { kind: "ok", order: dsOrder },
    });
  });

  test("savePlayOrder on an unreadable .config.json returns ok false and leaves the file", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fs.writeFileSync(configPath(), "{ not json");
    const saved = await savePlayOrder({ folder: dir, pdfPath: pdfPath(), playOrder: dsOrder });
    expect(saved.ok).toBe(false);
    if (!saved.ok) expect(saved.message.startsWith("„.config.json“ kann nicht gelesen werden: ")).toBe(true);
    expect(fs.readFileSync(configPath(), "utf8")).toBe("{ not json");
  });
});
