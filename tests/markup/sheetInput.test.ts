import { afterEach, describe, expect, test, vi } from "vitest";

// fabric's browser build needs a DOM; its node build brings jsdom (the layer and its document come from there).
vi.mock("fabric", async () => await import("fabric/node"));

import * as fabric from "fabric";
import { attachSheetInput, type SheetInput, type SheetInputOptions } from "../../src/markup/sheetInput";
import { FIT_VIEW, type ZoomView } from "../../src/markup/editZoom";
import type { PieceEditor } from "../../src/markup/pieceEditors";

const detachers: SheetInput[] = [];

afterEach(() => {
  while (detachers.length > 0) detachers.pop()?.detach();
});

function setup(extra: Partial<SheetInputOptions> = {}) {
  const document = fabric.getEnv().document;
  const window = fabric.getEnv().window as unknown as Window & typeof globalThis;
  const sheet = document.createElement("div");
  const layer = document.createElement("div");
  const beside = document.createElement("div");
  sheet.append(layer, beside);
  document.body.appendChild(sheet);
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
    selection: () => null,
    onTap,
    onLongPress: vi.fn(() => false),
    onDragMove: vi.fn(),
    onDragEnd: vi.fn(),
    onDragCancel: vi.fn(),
    ...extra,
  };
  const input = attachSheetInput(opts);
  detachers.push(input);
  /** A pointer event as the browser sends it (jsdom has no PointerEvent). */
  const pointer = (
    target: EventTarget,
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
    { id = 1, kind = "mouse", primary = true, x = 10, y = 10 }: { id?: number; kind?: string; primary?: boolean; x?: number; y?: number } = {},
  ) => {
    const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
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
  return { document, window, layer, beside, onTap, pointer, click, wheel, applyView, opts, input, view: () => view };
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
    const editor = { canvas: { getActiveObject: () => ({ findControl: () => ({ key: "br" }) }), getViewportPoint: () => ({ x: 0, y: 0 }) } };
    const selected = { editor: editor as unknown as PieceEditor, objects: [] };
    let selection: typeof selected | null = selected;
    const { document, layer, onTap, pointer, applyView } = setup({ editable: () => true, selection: () => selection });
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
    const editor = { canvas: { getActiveObject: () => ({ findControl: () => ({ key: "br" }) }), getViewportPoint: () => ({ x: 0, y: 0 }) } };
    const selected = { editor: editor as unknown as PieceEditor, objects: [] };
    const { document, layer, beside, onTap, pointer, applyView } = setup({ editable: () => true, selection: () => selected });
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
});
