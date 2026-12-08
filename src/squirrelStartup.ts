import { spawn } from "node:child_process";
import path from "node:path";

/**
 * Squirrel.Windows starts the app with one of these arguments while it installs, updates or removes it.
 * The app must then do its part (create or remove the shortcuts) and quit, without opening a window.
 * Replaces the archived `electron-squirrel-startup` package with the same behaviour.
 */
export interface SquirrelCommand {
  /** Squirrel's Update.exe to run, or null when the app only has to quit. */
  updateExe: string | null;
  args: string[];
}

/** The work for a Squirrel event, or null on a normal start (also on every platform but Windows). */
export function squirrelCommand(
  platform: NodeJS.Platform,
  argv: readonly string[],
  execPath: string,
): SquirrelCommand | null {
  if (platform !== "win32") return null;
  // Squirrel only exists on Windows, so the paths are Windows paths.
  const updateExe = path.win32.resolve(path.win32.dirname(execPath), "..", "Update.exe");
  const target = path.win32.basename(execPath);
  switch (argv[1]) {
    case "--squirrel-install":
    case "--squirrel-updated":
      return { updateExe, args: [`--createShortcut=${target}`] };
    case "--squirrel-uninstall":
      return { updateExe, args: [`--removeShortcut=${target}`] };
    case "--squirrel-obsolete":
      return { updateExe: null, args: [] };
    default:
      return null;
  }
}

/**
 * Handles a Squirrel event of this start: runs Update.exe detached (it outlives the app) and returns true,
 * so the caller quits. Returns false on a normal start.
 */
export function handleSquirrelEvent(onError: (error: Error) => void): boolean {
  const command = squirrelCommand(process.platform, process.argv, process.execPath);
  if (!command) return false;
  if (command.updateExe) {
    // An "error" event without a listener would throw in the main process.
    spawn(command.updateExe, command.args, { detached: true }).on("error", onError);
  }
  return true;
}
