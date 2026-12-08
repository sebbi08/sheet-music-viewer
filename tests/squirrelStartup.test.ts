import path from "node:path";
import { describe, expect, test } from "vitest";
import { squirrelCommand } from "../src/squirrelStartup";

const execPath = path.win32.join(
  "C:\\Users\\me\\AppData\\Local\\sheet_music_viewer",
  "app-1.18.0",
  "sheet-music-viewer.exe",
);
const updateExe = path.win32.resolve(path.win32.dirname(execPath), "..", "Update.exe");

const on = (arg?: string) =>
  squirrelCommand("win32", arg === undefined ? [execPath] : [execPath, arg], execPath);

describe("squirrelCommand", () => {
  test("install and update create the shortcut, then quit", () => {
    for (const arg of ["--squirrel-install", "--squirrel-updated"]) {
      expect(on(arg)).toEqual({
        updateExe,
        args: ["--createShortcut=sheet-music-viewer.exe"],
      });
    }
  });

  test("uninstall removes the shortcut, then quits", () => {
    expect(on("--squirrel-uninstall")).toEqual({
      updateExe,
      args: ["--removeShortcut=sheet-music-viewer.exe"],
    });
  });

  test("obsolete only quits", () => {
    expect(on("--squirrel-obsolete")).toEqual({ updateExe: null, args: [] });
  });

  test("a normal start or another argument is no Squirrel event", () => {
    expect(on()).toBeNull();
    expect(on("--squirrel-firstrun")).toBeNull();
    expect(on("C:\\Noten\\a.pdf")).toBeNull();
  });

  test("only Windows handles Squirrel events", () => {
    for (const platform of ["linux", "darwin"] as const) {
      expect(
        squirrelCommand(platform, [execPath, "--squirrel-install"], execPath),
      ).toBeNull();
    }
  });
});
