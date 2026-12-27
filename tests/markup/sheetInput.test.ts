import { afterEach, describe, expect, test, vi } from "vitest";

// fabric's browser build needs a DOM; its node build brings jsdom (the layer and its document come from there).
vi.mock("fabric", async () => await import("fabric/node"));

import * as fabric from "fabric";
import { attachSheetInput, type SheetInput, type SheetInputOptions } from "../../src/markup/sheetInput";
import { FIT_VIEW } from "../../src/markup/editZoom";

const detachers: SheetInput[] = [];

afterEach(() => {
  while (detachers.length > 0) detachers.pop()?.detach();
});

function setup() {
  const document = fabric.getEnv().document;
  const window = fabric.getEnv().window as unknown as Window & typeof globalThis;
  const sheet = document.createElement("div");
  const layer = document.createElement("div");
  const beside = document.createElement("div");
  sheet.append(layer, beside);
  document.body.appendChild(sheet);
  const onTap = vi.fn();
  const opts: SheetInputOptions = {
    layer,
    editorAt: () => null,
    view: () => FIT_VIEW,
    editable: () => false,
    selection: () => null,
    onTap,
    onLongPress: vi.fn(() => false),
    onDragMove: vi.fn(),
    onDragEnd: vi.fn(),
    onDragCancel: vi.fn(),
  };
  detachers.push(attachSheetInput(opts));
  /** A pointer event as the browser sends it (jsdom has no PointerEvent). */
  const pointer = (
    target: EventTarget,
    type: "pointerdown" | "pointerup",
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
  return { document, window, layer, beside, onTap, pointer, click };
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

  test("a second finger while one is down still ends the gesture", () => {
    const { document, layer, onTap, pointer } = setup();
    pointer(layer, "pointerdown", { id: 3, kind: "touch" });
    pointer(layer, "pointerdown", { id: 4, kind: "touch", primary: false });
    pointer(document, "pointerup", { id: 4, kind: "touch" });
    pointer(document, "pointerup", { id: 3, kind: "touch" });
    expect(onTap, "two fingers are no tap").not.toHaveBeenCalled();
  });
});
