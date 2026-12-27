import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CONFIG_FILE } from "../src/folderConfig";
import { setLockRetryDelays } from "../src/pdfMarkup/lockRetry";
import {
  loadSheetSettings,
  sheetInputSchema,
} from "../src/trcpLib";

// trcpLib.ts imports Electron at the top; the divider functions do not use it.
vi.mock("electron", () => ({ app: { isPackaged: false }, autoUpdater: {}, dialog: {} }));

let dir: string;
let previousDelays: readonly number[];
const configPath = () => path.join(dir, CONFIG_FILE);
const pdfPath = () => path.join(dir, "A", "a.pdf");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "smv-dividers-"));
  previousDelays = setLockRetryDelays([]);
});
afterEach(() => {
  vi.restoreAllMocks();
  setLockRetryDelays(previousDelays);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("page dividers over tRPC", () => {
  test("no file -> ok with no dividers", async () => {
    expect(await loadSheetSettings({ folder: dir, pdfPath: pdfPath() })).toEqual({ kind: "ok", dividers: {}, favorite: false, playOrder: { kind: "none" } });
  });

  test("keys that are not whole pages are left out", async () => {
    fs.writeFileSync(
      configPath(),
      JSON.stringify({ version: 1, sheets: { "A/a.pdf": { pageDividers: { "2.5": 0.4, "0": 0.4, x: 0.4, "3": 0.7 } } } }),
    );
    expect(await loadSheetSettings({ folder: dir, pdfPath: pdfPath() })).toEqual({ kind: "ok", dividers: { 3: 0.7 }, favorite: false, playOrder: { kind: "none" } });
  });

  test("an unreadable file is reported", async () => {
    fs.writeFileSync(configPath(), "{ not json");
    const loaded = await loadSheetSettings({ folder: dir, pdfPath: pdfPath() });
    expect(loaded).toMatchObject({ kind: "unreadable", file: ".config.json" });
    expect(fs.readFileSync(configPath(), "utf8")).toBe("{ not json");
  });

  test("a sheet outside the folder has no dividers and its load reads no file", async () => {
    fs.writeFileSync(configPath(), "{ not json");
    const outside = path.join(os.tmpdir(), "x.pdf");
    expect(sheetInputSchema.safeParse({ folder: dir, pdfPath: outside }).success).toBe(true);
    expect(await loadSheetSettings({ folder: dir, pdfPath: outside })).toEqual({ kind: "outside" });
    expect(await loadSheetSettings({ folder: dir, pdfPath: path.join(dir, "..", "x.pdf") })).toEqual({
      kind: "outside",
    });
    expect(fs.readFileSync(configPath(), "utf8")).toBe("{ not json");
  });
});
