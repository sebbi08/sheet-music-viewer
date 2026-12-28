import { afterEach, describe, expect, test, vi } from "vitest";

// fabric's browser build needs a DOM; its node build brings jsdom (the layer and its document come from there).
vi.mock("fabric", async () => await import("fabric/node"));

import * as fabric from "fabric";
import { attachSheetInput, isEndingFabricTouch, type SheetInput, type SheetInputOptions } from "../../src/markup/sheetInput";
import { DISCARD_WINDOW_MS } from "../../src/markup/editGestures";
import { FIT_VIEW, type ZoomView } from "../../src/markup/editZoom";
import type { PieceEditor } from "../../src/markup/pieceEditors";

const detachers: SheetInput[] = [];

afterEach(() => {
  while (detachers.length > 0) detachers.pop()?.detach();
});

/** The sheet's input on a jsdom layer; with `pen`, the pen is on and an editor that draws like fabric lies under every point. */
function setup(extra: Partial<SheetInputOptions> = {}, { pen = false } = {}) {
  const document = fabric.getEnv().document;
  const window = fabric.getEnv().window as unknown as Window & typeof globalThis;
  const sheet = document.createElement("div");
  const layer = document.createElement("div");
  const beside = document.createElement("div");
  sheet.append(layer, beside);
  document.body.appendChild(sheet);
  const drawn = drawingEditor(layer);
  const onTap = vi.fn();
  let view: ZoomView = FIT_VIEW;
  const applyView = vi.fn((next: ZoomView) => {
    view = next;
  });
  const opts: SheetInputOptions = {
    layer,
    surface: sheet,
    editorAt: () => null,
    view: () => view,
    screen: () => ({ width: 600, height: 800 }),
    bandLeft: () => 0,
    zoomable: () => true,
    applyView,
    editable: () => false,
    drawing: () => false,
    selection: () => null,
    onTap,
    onLongPress: vi.fn(() => false),
    onDragMove: vi.fn(),
    onDragEnd: vi.fn(),
    onDragCancel: vi.fn(),
    mayDraw: () => true,
    ...(pen ? { editorAt: () => drawn.editor, drawing: () => true } : {}),
    ...extra,
  };
  const input = attachSheetInput(opts);
  detachers.push(input);
  /** A pointer event as the browser sends it (jsdom has no PointerEvent). */
  const pointer = (
    target: EventTarget,
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
    {
      id = 1,
      kind = "mouse",
      primary = true,
      x = 10,
      y = 10,
      buttons = type === "pointerup" || type === "pointercancel" ? 0 : 1,
    }: { id?: number; kind?: string; primary?: boolean; x?: number; y?: number; buttons?: number } = {},
  ) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons });
    Object.defineProperties(event, {
      pointerId: { value: id },
      pointerType: { value: kind },
      isPrimary: { value: primary },
    });
    target.dispatchEvent(event);
  };
  const click = (target: EventTarget) => target.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  /** A wheel event on `target`; returns whether it was left alone (not prevented). */
  const wheel = (target: EventTarget, init: { deltaX?: number; deltaY?: number; ctrlKey?: boolean; shiftKey?: boolean }) =>
    target.dispatchEvent(new window.WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 300, clientY: 400, ...init }));
  /** A touch event as Chromium sends it for the fingers `changed` (all of them lifted for a touchend). */
  const touch = (target: EventTarget, type: "touchstart" | "touchmove" | "touchend", changed: { id: number; x: number; y: number }[]) => {
    const touches = changed.map(({ id, x, y }) => ({ identifier: id, target, clientX: x, clientY: y }));
    target.dispatchEvent(
      new window.TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        changedTouches: touches as unknown as Touch[],
        touches: (type === "touchend" ? [] : touches) as unknown as Touch[],
      }),
    );
  };
  return { document, window, layer, beside, onTap, pointer, click, wheel, touch, applyView, opts, input, drawn, view: () => view };
}

/**
 * An editor whose canvas behaves like fabric drawing (`isDrawingMode`): a touchstart or mousedown on its upper canvas
 * starts a stroke, a touchend (no finger left) or mouseup on the document adds it (`path:created`).
 */
function drawingEditor(layer: HTMLElement) {
  const document = layer.ownerDocument;
  const element = document.createElement("div");
  const upper = document.createElement("canvas");
  element.appendChild(upper);
  layer.appendChild(element);
  const created = new Set<(event: { path: object }) => void>();
  const remove = vi.fn();
  const strokes: { path: object; ending: boolean }[] = [];
  const starts: string[] = [];
  let drawing = false;
  const canvas = {
    upperCanvasEl: upper,
    on(name: string, handler: (event: { path: object }) => void) {
      if (name !== "path:created") throw new Error(`unexpected listener ${name}`);
      created.add(handler);
      return () => created.delete(handler);
    },
    remove,
    requestRenderAll: vi.fn(),
  };
  const start = (event: Event) => {
    starts.push(event.type);
    drawing = true;
  };
  const end = (event: Event) => {
    if (!drawing || (event.type === "touchend" && (event as TouchEvent).touches.length > 0)) return;
    drawing = false;
    const path = { stroke: strokes.length };
    strokes.push({ path, ending: isEndingFabricTouch() });
    for (const handler of created) handler({ path });
  };
  upper.addEventListener("touchstart", start);
  upper.addEventListener("mousedown", start);
  document.addEventListener("touchend", end);
  document.addEventListener("mouseup", end);
  const editor = { canvas, element } as unknown as PieceEditor;
  return { editor, upper, remove, strokes, starts };
}

/**
 * An editor whose selection has a control under every point (fabric's `findControl`), with fabric's transform of a
 * control drag (`_currentTransform`) once `drag` started one.
 */
function controlEditor(control: object | null = { key: "br" }) {
  const document = fabric.getEnv().document;
  const element = document.createElement("div");
  const target = { left: 10, top: 20, scaleX: 1, scaleY: 1, set: vi.fn(), setCoords: vi.fn() };
  const canvas = {
    getActiveObject: () => ({ findControl: () => control ?? undefined }),
    getViewportPoint: () => ({ x: 0, y: 0 }),
    getScenePoint: () => ({ x: 0, y: 0 }),
    getZoom: () => 1,
    _currentTransform: null as null | { target: typeof target; original: object; actionPerformed: boolean },
    endCurrentTransform: vi.fn(function (this: { _currentTransform: unknown }) {
      this._currentTransform = null;
    }),
    requestRenderAll: vi.fn(),
  };
  const editor = { canvas, element } as unknown as PieceEditor & { canvas: typeof canvas };
  return Object.assign(editor, {
    target,
    /** fabric starts the drag of the control: the object as it was at the down, then moved and scaled. */
    drag() {
      canvas._currentTransform = { target, original: { left: 10, top: 20, scaleX: 1, scaleY: 1, originX: 0.5, originY: 0 }, actionPerformed: false };
      Object.assign(target, { left: 90, top: 60, scaleX: 2, scaleY: 2 });
      canvas._currentTransform.actionPerformed = true;
    },
  });
}

describe("attachSheetInput", () => {
  test("the click after a press on the layer never reaches the sheet, also beside the editor", () => {
    const { window, layer, beside, onTap, pointer, click } = setup();
    const sheetClick = vi.fn();
    window.addEventListener("click", sheetClick);
    try {
      pointer(layer, "pointerdown");
      pointer(beside, "pointerup", { x: 16 });
      click(beside);
      expect(onTap).toHaveBeenCalledTimes(1);
      expect(sheetClick, "the press turned already").not.toHaveBeenCalled();
      // A later press elsewhere (not on the layer) clicks as usual.
      pointer(beside, "pointerdown");
      pointer(beside, "pointerup");
      click(beside);
      expect(sheetClick).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("click", sheetClick);
    }
  });

  test("a press without a click (a long touch) does not swallow the next click", () => {
    const { window, document, layer, beside, pointer, click } = setup();
    const sheetClick = vi.fn();
    window.addEventListener("click", sheetClick);
    try {
      pointer(layer, "pointerdown", { kind: "touch" });
      pointer(document, "pointerup", { kind: "touch" });
      pointer(beside, "pointerdown");
      pointer(beside, "pointerup");
      click(beside);
      expect(sheetClick).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("click", sheetClick);
    }
  });

  test("a press whose up got lost does not block the next one", () => {
    const { document, layer, onTap, pointer } = setup();
    // The up of this finger never reaches the document (its editor was taken off the page meanwhile).
    pointer(layer, "pointerdown", { id: 3, kind: "touch" });
    pointer(layer, "pointerdown", { id: 4, kind: "touch", primary: true });
    pointer(document, "pointerup", { id: 4, kind: "touch" });
    expect(onTap, "the new finger taps").toHaveBeenCalledTimes(1);
    // The same for a mouse whose pointer id repeats.
    pointer(layer, "pointerdown", { id: 1 });
    pointer(layer, "pointerdown", { id: 1 });
    pointer(document, "pointerup", { id: 1 });
    expect(onTap).toHaveBeenCalledTimes(2);
  });

  test("two fingers zoom anywhere on the sheet: no tap, the click after them swallowed", () => {
    const { window, document, layer, beside, onTap, pointer, click, applyView, view } = setup();
    const sheetClick = vi.fn();
    window.addEventListener("click", sheetClick);
    try {
      // The first finger beside the pages, the second on an editor.
      pointer(beside, "pointerdown", { id: 3, kind: "touch", x: 250, y: 400 });
      pointer(layer, "pointerdown", { id: 4, kind: "touch", primary: false, x: 350, y: 400 });
      pointer(document, "pointermove", { id: 3, kind: "touch", x: 150, y: 400 });
      pointer(document, "pointermove", { id: 4, kind: "touch", primary: false, x: 450, y: 400 });
      expect(applyView).toHaveBeenCalled();
      expect(view().zoom).toBeCloseTo(3, 9);
      pointer(document, "pointerup", { id: 4, kind: "touch", primary: false });
      pointer(document, "pointerup", { id: 3, kind: "touch" });
      click(beside);
      expect(onTap, "a pinch is no tap").not.toHaveBeenCalled();
      expect(sheetClick, "nor a click on the sheet").not.toHaveBeenCalled();
      // Then one finger taps again.
      pointer(layer, "pointerdown", { id: 5, kind: "touch" });
      pointer(document, "pointerup", { id: 5, kind: "touch" });
      expect(onTap).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("click", sheetClick);
    }
  });

  test("a second finger cancels a drag running after a long press", async () => {
    const editor = {} as PieceEditor;
    const onDragMove = vi.fn();
    const onDragCancel = vi.fn();
    const { document, layer, onTap, pointer, applyView } = setup({
      editorAt: () => editor,
      editable: () => true,
      onLongPress: () => true,
      onDragMove,
      onDragCancel,
    });
    pointer(layer, "pointerdown", { id: 3, kind: "touch", x: 100, y: 100 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    pointer(document, "pointermove", { id: 3, kind: "touch", x: 140, y: 100 });
    expect(onDragMove).toHaveBeenCalled();
    pointer(layer, "pointerdown", { id: 4, kind: "touch", primary: false, x: 300, y: 100 });
    expect(onDragCancel, "the mark goes back").toHaveBeenCalledTimes(1);
    pointer(document, "pointermove", { id: 4, kind: "touch", primary: false, x: 400, y: 100 });
    expect(applyView, "the fingers zoom").toHaveBeenCalled();
    const moves = onDragMove.mock.calls.length;
    pointer(document, "pointermove", { id: 3, kind: "touch", x: 60, y: 100 });
    expect(onDragMove.mock.calls.length, "the first finger moves nothing any more").toBe(moves);
    pointer(document, "pointerup", { id: 3, kind: "touch" });
    pointer(document, "pointerup", { id: 4, kind: "touch", primary: false });
    expect(onTap).not.toHaveBeenCalled();
  });

  test("a control drag whose up got lost does not block the next press", () => {
    const editor = controlEditor();
    const selected = { editor, objects: [] };
    let selection: typeof selected | null = selected;
    const { document, layer, onTap, pointer, applyView } = setup({ editorAt: () => editor, editable: () => true, selection: () => selection });
    // On the control: fabric drags it; its up never reaches the document (its editor left the page meanwhile).
    pointer(layer, "pointerdown", { id: 3, kind: "touch", x: 250, y: 400 });
    selection = null;
    pointer(layer, "pointerdown", { id: 4, kind: "touch", primary: true, x: 250, y: 400 });
    pointer(document, "pointerup", { id: 4, kind: "touch" });
    expect(onTap, "the new finger taps").toHaveBeenCalledTimes(1);
    // And two fingers zoom again.
    pointer(layer, "pointerdown", { id: 5, kind: "touch", x: 250, y: 400 });
    pointer(layer, "pointerdown", { id: 6, kind: "touch", primary: false, x: 350, y: 400 });
    pointer(document, "pointermove", { id: 6, kind: "touch", primary: false, x: 450, y: 400 });
    expect(applyView).toHaveBeenCalled();
    pointer(document, "pointerup", { id: 6, kind: "touch", primary: false });
    pointer(document, "pointerup", { id: 5, kind: "touch" });
  });

  test("a second finger while the first one drags a control of the selection zooms nothing (fabric keeps the drag)", () => {
    const editor = controlEditor();
    const selected = { editor, objects: [] };
    const { document, layer, beside, onTap, pointer, applyView } = setup({ editorAt: () => editor, editable: () => true, selection: () => selected });
    // On the control: fabric drags it.
    pointer(layer, "pointerdown", { id: 3, kind: "touch", x: 250, y: 400 });
    pointer(beside, "pointerdown", { id: 4, kind: "touch", primary: false, x: 350, y: 400 });
    pointer(document, "pointermove", { id: 3, kind: "touch", x: 200, y: 400 });
    pointer(document, "pointermove", { id: 4, kind: "touch", primary: false, x: 450, y: 400 });
    expect(applyView, "no zoom while fabric drags").not.toHaveBeenCalled();
    pointer(document, "pointerup", { id: 3, kind: "touch" });
    pointer(document, "pointermove", { id: 4, kind: "touch", primary: false, x: 500, y: 400 });
    pointer(document, "pointerup", { id: 4, kind: "touch", primary: false });
    expect(applyView, "nor after the control finger lifted").not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();
    // Then two fingers zoom again.
    pointer(beside, "pointerdown", { id: 5, kind: "touch", x: 250, y: 400 });
    pointer(beside, "pointerdown", { id: 6, kind: "touch", primary: false, x: 350, y: 400 });
    pointer(document, "pointermove", { id: 6, kind: "touch", primary: false, x: 450, y: 400 });
    expect(applyView).toHaveBeenCalled();
    pointer(document, "pointerup", { id: 6, kind: "touch", primary: false });
    pointer(document, "pointerup", { id: 5, kind: "touch" });
  });

  test("abort ends a pinch: its further moves zoom no more", () => {
    const { document, beside, pointer, applyView, input } = setup();
    pointer(beside, "pointerdown", { id: 3, kind: "touch", x: 250, y: 400 });
    pointer(beside, "pointerdown", { id: 4, kind: "touch", primary: false, x: 350, y: 400 });
    input.abort();
    pointer(document, "pointermove", { id: 4, kind: "touch", primary: false, x: 450, y: 400 });
    expect(applyView).not.toHaveBeenCalled();
    pointer(document, "pointerup", { id: 4, kind: "touch", primary: false });
    pointer(document, "pointerup", { id: 3, kind: "touch" });
  });

  test("Ctrl + wheel zooms; the wheel alone and Shift + wheel pan only while zoomed", () => {
    const { layer, beside, wheel, applyView, view } = setup();
    expect(wheel(beside, { deltaY: 120 }), "not zoomed: left alone").toBe(true);
    expect(wheel(beside, { deltaY: 120, shiftKey: true }), "not zoomed: left alone").toBe(true);
    expect(applyView).not.toHaveBeenCalled();
    expect(wheel(layer, { deltaY: -200, ctrlKey: true }), "zooming is no app zoom").toBe(false);
    const zoomed = view();
    expect(zoomed.zoom).toBeGreaterThan(1);
    expect(wheel(beside, { deltaY: 30 }), "zoomed: the wheel pans").toBe(false);
    expect(view()).toEqual({ ...zoomed, y: zoomed.y - 30 });
    expect(wheel(beside, { deltaY: 20, shiftKey: true }), "zoomed: Shift pans sideways").toBe(false);
    expect(view()).toEqual({ ...zoomed, x: zoomed.x - 20, y: zoomed.y - 30 });
  });

  test("nothing zooms while zooming is off (the overview)", () => {
    const { beside, document, pointer, wheel, applyView } = setup({ zoomable: () => false });
    expect(wheel(beside, { deltaY: -200, ctrlKey: true }), "left alone").toBe(true);
    pointer(beside, "pointerdown", { id: 3, kind: "touch", x: 250, y: 400 });
    pointer(beside, "pointerdown", { id: 4, kind: "touch", primary: false, x: 350, y: 400 });
    pointer(document, "pointermove", { id: 4, kind: "touch", primary: false, x: 450, y: 400 });
    expect(applyView).not.toHaveBeenCalled();
    pointer(document, "pointerup", { id: 4, kind: "touch", primary: false });
    pointer(document, "pointerup", { id: 3, kind: "touch" });
  });

  test("a second finger while one is down still ends the gesture", () => {
    const { document, layer, onTap, pointer } = setup();
    pointer(layer, "pointerdown", { id: 3, kind: "touch" });
    pointer(layer, "pointerdown", { id: 4, kind: "touch", primary: false });
    pointer(document, "pointerup", { id: 4, kind: "touch" });
    pointer(document, "pointerup", { id: 3, kind: "touch" });
    expect(onTap, "two fingers are no tap").not.toHaveBeenCalled();
  });

  test("pen on: a finger on an editor draws in fabric, and its tap does not turn", () => {
    const { document, window, onTap, pointer, touch, click, drawn } = setup({}, { pen: true });
    const sheetClick = vi.fn();
    window.addEventListener("click", sheetClick);
    try {
      pointer(drawn.upper, "pointerdown", { id: 3, kind: "touch", x: 100, y: 100 });
      touch(drawn.upper, "touchstart", [{ id: 11, x: 100, y: 100 }]);
      expect(drawn.starts, "the finger's own touch reaches fabric").toEqual(["touchstart"]);
      pointer(document, "pointerup", { id: 3, kind: "touch", x: 100, y: 100 });
      touch(drawn.upper, "touchend", [{ id: 11, x: 100, y: 100 }]);
      click(drawn.upper);
      expect(drawn.strokes, "one stroke, ended by the finger").toEqual([{ path: { stroke: 0 }, ending: false }]);
      expect(drawn.remove).not.toHaveBeenCalled();
      expect(onTap).not.toHaveBeenCalled();
      expect(sheetClick, "nor a click on the sheet").not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("click", sheetClick);
    }
  });

  test("pen on: a second finger soon after the first undoes its stroke, a later one keeps it; both zoom", async () => {
    const { document, pointer, touch, applyView, drawn } = setup({}, { pen: true });
    const pinch = async (waitMs: number) => {
      pointer(drawn.upper, "pointerdown", { id: 3, kind: "touch", x: 250, y: 400 });
      touch(drawn.upper, "touchstart", [{ id: 11, x: 250, y: 400 }]);
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      pointer(drawn.upper, "pointerdown", { id: 4, kind: "touch", primary: false, x: 350, y: 400 });
      touch(drawn.upper, "touchstart", [{ id: 12, x: 350, y: 400 }]);
      expect(drawn.starts, "the second finger never reaches fabric").toEqual(["touchstart"]);
      pointer(document, "pointermove", { id: 4, kind: "touch", primary: false, x: 450, y: 400 });
      pointer(document, "pointerup", { id: 4, kind: "touch", primary: false });
      pointer(document, "pointerup", { id: 3, kind: "touch" });
      touch(drawn.upper, "touchend", [{ id: 11, x: 250, y: 400 }, { id: 12, x: 450, y: 400 }]);
      drawn.starts.length = 0;
    };
    await pinch(0);
    expect(drawn.strokes, "ended by us, as no tap").toEqual([{ path: { stroke: 0 }, ending: true }]);
    expect(drawn.remove, "the young stroke is undone").toHaveBeenCalledWith({ stroke: 0 });
    expect(applyView, "the fingers zoom").toHaveBeenCalled();
    await pinch(DISCARD_WINDOW_MS + 50);
    expect(drawn.strokes).toHaveLength(2);
    expect(drawn.remove, "the older stroke stays").toHaveBeenCalledTimes(1);
  });

  test("pen on: the pen never starts a gesture, fingers landing while it is down neither zoom nor reach fabric", () => {
    const { document, pointer, touch, applyView, drawn } = setup({}, { pen: true });
    pointer(drawn.upper, "pointerdown", { id: 7, kind: "pen", x: 100, y: 100 });
    drawn.upper.dispatchEvent(new (fabric.getEnv().window as unknown as typeof globalThis).MouseEvent("mousedown", { bubbles: true, clientX: 100, clientY: 100 }));
    pointer(drawn.upper, "pointerdown", { id: 3, kind: "touch", x: 300, y: 300 });
    touch(drawn.upper, "touchstart", [{ id: 11, x: 300, y: 300 }]);
    pointer(drawn.upper, "pointerdown", { id: 4, kind: "touch", primary: false, x: 400, y: 300 });
    touch(drawn.upper, "touchstart", [{ id: 12, x: 400, y: 300 }]);
    pointer(document, "pointermove", { id: 4, kind: "touch", primary: false, x: 500, y: 300 });
    expect(applyView, "no zoom while the pen is down").not.toHaveBeenCalled();
    expect(drawn.starts, "only the pen reaches fabric").toEqual(["mousedown"]);
    pointer(document, "pointerup", { id: 7, kind: "pen" });
    document.dispatchEvent(new (fabric.getEnv().window as unknown as typeof globalThis).MouseEvent("mouseup", { bubbles: true }));
    expect(drawn.strokes, "the pen's stroke").toEqual([{ path: { stroke: 0 }, ending: false }]);
    expect(drawn.remove).not.toHaveBeenCalled();
    pointer(document, "pointerup", { id: 4, kind: "touch", primary: false });
    pointer(document, "pointerup", { id: 3, kind: "touch" });
  });

  test("pen on: abort and a cancelled finger end the stroke and keep it", () => {
    const { document, pointer, touch, input, drawn } = setup({}, { pen: true });
    const win = fabric.getEnv().window as unknown as typeof globalThis;
    // The mouse: abort (the pedal) ends its stroke with a mouseup of our own.
    pointer(drawn.upper, "pointerdown", { id: 1, x: 100, y: 100 });
    drawn.upper.dispatchEvent(new win.MouseEvent("mousedown", { bubbles: true, clientX: 100, clientY: 100 }));
    pointer(document, "pointermove", { id: 1, x: 140, y: 120 });
    input.abort();
    expect(drawn.strokes).toEqual([{ path: { stroke: 0 }, ending: true }]);
    pointer(document, "pointerup", { id: 1, x: 150, y: 130 });
    document.dispatchEvent(new win.MouseEvent("mouseup", { bubbles: true }));
    expect(drawn.strokes, "the real up adds nothing").toHaveLength(1);
    // A finger that is cancelled: its stroke ends with a touchend of our own.
    pointer(drawn.upper, "pointerdown", { id: 3, kind: "touch", x: 200, y: 200 });
    touch(drawn.upper, "touchstart", [{ id: 11, x: 200, y: 200 }]);
    pointer(document, "pointercancel", { id: 3, kind: "touch" });
    expect(drawn.strokes).toEqual([
      { path: { stroke: 0 }, ending: true },
      { path: { stroke: 1 }, ending: true },
    ]);
    expect(drawn.remove, "both strokes stay").not.toHaveBeenCalled();
  });
  test("a control of the selection outside its piece is none: a tap there deselects, fabric gets nothing", () => {
    const selected = controlEditor();
    const neighbour = controlEditor(null);
    const upper = fabric.getEnv().document.createElement("canvas");
    neighbour.element.appendChild(upper);
    const fabricDown = vi.fn();
    upper.addEventListener("touchstart", fabricDown);
    const { document, layer, onTap, pointer, touch } = setup({
      editorAt: () => neighbour,
      editable: () => true,
      selection: () => ({ editor: selected, objects: [] }),
    });
    layer.appendChild(neighbour.element);
    // On the neighbouring piece, where the selection's control would be (cut away by its piece's clip).
    pointer(upper, "pointerdown", { id: 3, kind: "touch", x: 100, y: 100 });
    touch(upper, "touchstart", [{ id: 11, x: 100, y: 100 }]);
    pointer(document, "pointerup", { id: 3, kind: "touch", x: 100, y: 100 });
    expect(fabricDown, "the neighbour's fabric gets no touch").not.toHaveBeenCalled();
    expect(onTap, "a tap: it deselects").toHaveBeenCalledTimes(1);
  });

  test("a control press passes to fabric only the events on its own editor", () => {
    const selected = controlEditor();
    const ownUpper = fabric.getEnv().document.createElement("canvas");
    selected.element.appendChild(ownUpper);
    const other = fabric.getEnv().document.createElement("canvas");
    const own = vi.fn();
    const foreign = vi.fn();
    ownUpper.addEventListener("touchstart", own);
    other.addEventListener("touchstart", foreign);
    const { document, layer, onTap, pointer, touch } = setup({
      editorAt: () => selected,
      editable: () => true,
      selection: () => ({ editor: selected, objects: [] }),
    });
    layer.append(selected.element, other);
    // The DOM hands the touch to another element than the editor under the point (e.g. a rounding at the clip's edge).
    pointer(other, "pointerdown", { id: 3, kind: "touch", x: 100, y: 100 });
    touch(other, "touchstart", [{ id: 11, x: 100, y: 100 }]);
    pointer(document, "pointerup", { id: 3, kind: "touch", x: 100, y: 100 });
    expect(foreign, "no other element gets the control's touch").not.toHaveBeenCalled();
    // On its own editor it reaches fabric.
    pointer(ownUpper, "pointerdown", { id: 4, kind: "touch", x: 120, y: 100 });
    touch(ownUpper, "touchstart", [{ id: 12, x: 120, y: 100 }]);
    pointer(document, "pointerup", { id: 4, kind: "touch", x: 120, y: 100 });
    expect(own).toHaveBeenCalledTimes(1);
    expect(onTap, "control presses are no taps").not.toHaveBeenCalled();
  });

  test("abort during a control drag returns the object to where it was at the down, nothing is modified", () => {
    const editor = controlEditor();
    const { layer, pointer, input } = setup({ editorAt: () => editor, editable: () => true, selection: () => ({ editor, objects: [] }) });
    pointer(layer, "pointerdown", { id: 3, kind: "touch", x: 100, y: 100 });
    editor.drag();
    const transform = editor.canvas._currentTransform;
    input.abort();
    // The transform's anchor (`originX` / `originY` of `original`) is no property of the object.
    expect(editor.target.set, "back to the state at the down").toHaveBeenCalledWith({ left: 10, top: 20, scaleX: 1, scaleY: 1 });
    expect(transform?.actionPerformed, "fabric announces no change").toBe(false);
    expect(editor.canvas.endCurrentTransform, "the drag is over").toHaveBeenCalledTimes(1);
    expect(editor.canvas._currentTransform).toBeNull();
  });

  test("a hovering pen ends its press whose up got lost: the next finger taps", () => {
    const editor = { canvas: {}, element: fabric.getEnv().document.createElement("div") } as unknown as PieceEditor;
    const { document, layer, onTap, pointer } = setup({ editorAt: () => editor });
    pointer(layer, "pointerdown", { id: 7, kind: "pen", x: 100, y: 100 });
    // Its up never arrived; it hovers now.
    pointer(document, "pointermove", { id: 7, kind: "pen", x: 105, y: 100, buttons: 0 });
    expect(onTap, "a lost up is no tap").not.toHaveBeenCalled();
    pointer(layer, "pointerdown", { id: 3, kind: "touch", x: 300, y: 300 });
    pointer(document, "pointerup", { id: 3, kind: "touch", x: 300, y: 300 });
    expect(onTap, "the finger taps").toHaveBeenCalledTimes(1);
  });

  test("a slow tap beside the selection only deselects (the long press took it away), the next one turns", async () => {
    const selected = controlEditor(null);
    const paper = { canvas: {}, element: fabric.getEnv().document.createElement("div") } as unknown as PieceEditor;
    let selection: { editor: PieceEditor; objects: never[] } | null = { editor: selected, objects: [] };
    const onLongPress = vi.fn(() => {
      // The viewer's long press deselects first; on empty paper it selects nothing.
      selection = null;
      return false;
    });
    const { document, layer, onTap, pointer } = setup({ editorAt: () => paper, editable: () => true, selection: () => selection, onLongPress });
    pointer(layer, "pointerdown", { id: 3, kind: "touch", x: 300, y: 300 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    pointer(document, "pointerup", { id: 3, kind: "touch", x: 300, y: 300 });
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onTap, "no turn").not.toHaveBeenCalled();
    pointer(layer, "pointerdown", { id: 4, kind: "touch", x: 300, y: 300 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    pointer(document, "pointerup", { id: 4, kind: "touch", x: 300, y: 300 });
    expect(onTap, "without a selection a slow tap turns").toHaveBeenCalledTimes(1);
  });

  test("pen on: a press on an editor that may not be drawn on (its marks not loaded, a load running) draws nothing", () => {
    let ready = false;
    const { document, onTap, pointer, touch, drawn } = setup({ mayDraw: () => ready }, { pen: true });
    pointer(drawn.upper, "pointerdown", { id: 3, kind: "touch", x: 100, y: 100 });
    touch(drawn.upper, "touchstart", [{ id: 11, x: 100, y: 100 }]);
    pointer(document, "pointermove", { id: 3, kind: "touch", x: 140, y: 100 });
    pointer(document, "pointerup", { id: 3, kind: "touch", x: 140, y: 100 });
    touch(drawn.upper, "touchend", [{ id: 11, x: 140, y: 100 }]);
    expect(drawn.starts, "fabric starts no stroke").toEqual([]);
    expect(drawn.strokes).toEqual([]);
    expect(onTap, "and it does not turn").not.toHaveBeenCalled();
    ready = true;
    pointer(drawn.upper, "pointerdown", { id: 4, kind: "touch", x: 100, y: 100 });
    touch(drawn.upper, "touchstart", [{ id: 12, x: 100, y: 100 }]);
    pointer(document, "pointerup", { id: 4, kind: "touch", x: 100, y: 100 });
    touch(drawn.upper, "touchend", [{ id: 12, x: 100, y: 100 }]);
    expect(drawn.strokes, "once it may, it draws").toHaveLength(1);
  });
});
