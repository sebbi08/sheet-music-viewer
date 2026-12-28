import { describe, expect, test } from "vitest";
import { createPressTracker } from "../../src/markup/pressGestures";

const at = { x: 100, y: 100 };

describe("press tracker", () => {
  test("a short press is a tap", () => {
    const t = createPressTracker();
    t.down(at, 0);
    expect(t.up(120)).toEqual({ kind: "tap", at });
  });

  test("moving beyond the slop before the long press cancels", () => {
    const t = createPressTracker();
    t.down(at, 0);
    expect(t.move({ x: 111, y: 100 }, 200)).toEqual({ kind: "cancel", wasDragging: false });
    expect(t.tick(600)).toEqual({ kind: "none" });
    expect(t.up(700)).toEqual({ kind: "none" });
  });

  test("tick before the time is nothing, at the time a long press", () => {
    const t = createPressTracker();
    t.down(at, 0);
    expect(t.tick(499)).toEqual({ kind: "none" });
    expect(t.tick(500)).toEqual({ kind: "longPress", at });
    expect(t.tick(900)).toEqual({ kind: "none" });
  });

  test("long press, drag, end", () => {
    const t = createPressTracker();
    t.down(at, 0);
    t.tick(500);
    expect(t.move({ x: 105, y: 100 }, 520)).toEqual({ kind: "none" });
    expect(t.move({ x: 130, y: 100 }, 540)).toEqual({ kind: "dragMove", from: at, at: { x: 130, y: 100 } });
    expect(t.move({ x: 140, y: 100 }, 560)).toEqual({
      kind: "dragMove",
      from: { x: 130, y: 100 },
      at: { x: 140, y: 100 },
    });
    expect(t.up(600)).toEqual({ kind: "dragEnd", at: { x: 140, y: 100 } });
  });

  test("long press then up is a release", () => {
    const t = createPressTracker();
    t.down(at, 0);
    t.tick(500);
    expect(t.up(700)).toEqual({ kind: "release", at });
  });

  test("a movement within the slop still gives a long press", () => {
    const t = createPressTracker();
    t.down(at, 0);
    expect(t.move({ x: 109, y: 100 }, 100)).toEqual({ kind: "none" });
    expect(t.tick(500)).toEqual({ kind: "longPress", at: { x: 109, y: 100 } });
  });

  test("dragAtOnce drags without waiting, else releases", () => {
    const t = createPressTracker();
    t.down(at, 0, { dragAtOnce: true });
    expect(t.move({ x: 111, y: 100 }, 50)).toEqual({ kind: "dragMove", from: at, at: { x: 111, y: 100 } });
    expect(t.up(80)).toEqual({ kind: "dragEnd", at: { x: 111, y: 100 } });
    t.down(at, 1000, { dragAtOnce: true });
    expect(t.up(1050)).toEqual({ kind: "release", at });
  });

  test("cancel reports whether it was dragging", () => {
    const t = createPressTracker();
    t.down(at, 0);
    t.tick(500);
    t.move({ x: 140, y: 100 }, 520);
    expect(t.cancel()).toEqual({ kind: "cancel", wasDragging: true });
    t.down(at, 1000);
    expect(t.cancel()).toEqual({ kind: "cancel", wasDragging: false });
    expect(t.cancel()).toEqual({ kind: "none" });
  });
});
