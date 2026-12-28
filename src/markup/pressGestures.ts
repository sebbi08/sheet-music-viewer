import type { Point } from "./editZoom";

export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP_PX = 10;

export type PressEvent =
  | { kind: "none" }
  | { kind: "tap"; at: Point } // up before LONG_PRESS_MS within the slop
  | { kind: "longPress"; at: Point } // tick reached LONG_PRESS_MS within the slop
  | { kind: "dragMove"; from: Point; at: Point } // after longPress (or dragAtOnce), beyond the slop
  | { kind: "dragEnd"; at: Point }
  | { kind: "release"; at: Point } // up after longPress, or dragAtOnce, without a drag
  | { kind: "cancel"; wasDragging: boolean }; // moved beyond the slop before the long press, or cancel()

export interface PressTracker {
  down(at: Point, timeMs: number, opts?: { dragAtOnce?: boolean }): PressEvent;
  move(at: Point, timeMs: number): PressEvent;
  up(timeMs: number): PressEvent;
  tick(timeMs: number): PressEvent;
  cancel(): PressEvent;
}

const NONE: PressEvent = { kind: "none" };

type Phase = "idle" | "pressing" | "held" | "dragging" | "cancelled";

/**
 * Classifies one finger's press: a tap, a long press (which, once the finger moves on, is a drag) or a
 * cancelled press. Pure: the caller feeds pointer events and a clock (`tick`), one finger at a time.
 */
export function createPressTracker(): PressTracker {
  let phase: Phase = "idle";
  let start: Point = { x: 0, y: 0 };
  let downAt = 0;
  let current: Point = start;
  let last: Point = start; // the last point reported to the caller
  let dragAtOnce = false;

  const beyondSlop = (p: Point) => Math.hypot(p.x - start.x, p.y - start.y) > LONG_PRESS_SLOP_PX;

  return {
    down(at, timeMs, opts) {
      phase = "pressing";
      start = at;
      current = at;
      last = at;
      downAt = timeMs;
      dragAtOnce = opts?.dragAtOnce === true;
      return NONE;
    },
    move(at, _timeMs) {
      if (phase === "idle" || phase === "cancelled") return NONE;
      current = at;
      if (phase === "dragging") {
        const event: PressEvent = { kind: "dragMove", from: last, at };
        last = at;
        return event;
      }
      if (!beyondSlop(at)) return NONE;
      if (phase === "held" || dragAtOnce) {
        phase = "dragging";
        const event: PressEvent = { kind: "dragMove", from: last, at };
        last = at;
        return event;
      }
      phase = "cancelled";
      return { kind: "cancel", wasDragging: false };
    },
    up(timeMs) {
      const before = phase;
      phase = "idle";
      if (before === "pressing") {
        if (dragAtOnce) return { kind: "release", at: current };
        return timeMs - downAt < LONG_PRESS_MS ? { kind: "tap", at: current } : NONE;
      }
      if (before === "held") return { kind: "release", at: last };
      if (before === "dragging") return { kind: "dragEnd", at: last };
      return NONE;
    },
    tick(timeMs) {
      if (phase !== "pressing" || dragAtOnce || timeMs - downAt < LONG_PRESS_MS) return NONE;
      phase = "held";
      last = current;
      return { kind: "longPress", at: current };
    },
    cancel() {
      const before = phase;
      phase = "idle";
      if (before === "idle" || before === "cancelled") return NONE;
      return { kind: "cancel", wasDragging: before === "dragging" };
    },
  };
}
