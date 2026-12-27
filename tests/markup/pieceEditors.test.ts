import { describe, expect, test, vi } from "vitest";

// fabric's browser build needs a DOM; its node build brings jsdom and node-canvas.
vi.mock("fabric", async () => await import("fabric/node"));
// The music font is a Vite asset loaded with the FontFace API, neither of which exists here.
vi.mock("../../src/markup/renderPng", () => ({ loadMarkupFonts: () => Promise.resolve() }));

import * as fabric from "fabric";
import { FIT_VIEW, type Size } from "../../src/markup/editZoom";
import { PieceEditors, type PieceEditorsOptions } from "../../src/markup/pieceEditors";
import { pieceBoxes, type PieceBox } from "../../src/markup/pieceGeometry";
import type { ScreenPiece } from "../../src/playOrder";

const SCREEN: Size = { width: 1200, height: 1552 };
const displayed = () => ({ width: 1096.72, height: 1552 });
const boxesOf = (...pieces: Omit<ScreenPiece, "step">[]): PieceBox[] =>
  pieceBoxes({ pieces: pieces.map((p, step) => ({ ...p, step })), stripAt: null, nextMarkAt: null, seams: [] }, displayed);
const whole = (page: number) => ({ page, srcTop: 0, srcBottom: 1552, screenTop: 0 });

const rect = (left: number) => ({ type: "Rect", left, top: 100, width: 50, height: 40, fill: "red" });

function setup(marks: Record<number, unknown[]>, drawn: (page: number) => boolean = () => true) {
  const document = fabric.getEnv().document;
  const layer = document.createElement("div");
  document.body.appendChild(layer);
  const jsonFor = vi.fn((page: number, scene: Size) => {
    void scene;
    return marks[page] ? { version: "7.4.0", objects: marks[page] } : null;
  });
  const added: { page: number; index: number; type: string }[] = [];
  const opts: PieceEditorsOptions = {
    layer,
    jsonFor,
    drawn,
    onObjectAdded: (editor, object) => added.push({ page: editor.box.page, index: editor.box.index, type: object.type }),
  };
  return { editors: new PieceEditors(opts), layer, jsonFor, added };
}

describe("PieceEditors", () => {
  test("one editor per piece, in piece order, marked for the tests and loaded with the page's marks", async () => {
    const { editors, layer, added } = setup({ 1: [rect(10)], 2: [rect(20), rect(30)] });
    await editors.show(
      boxesOf({ page: 1, srcTop: 776, srcBottom: 1552, screenTop: 0 }, { page: 2, srcTop: 0, srcBottom: 771, screenTop: 781 }),
      FIT_VIEW,
      SCREEN,
    );
    const elements = [...layer.children] as HTMLElement[];
    expect(elements.map((el) => [el.className, el.dataset.pieceEditor, el.dataset.page])).toEqual([
      ["pieceEditor", "0", "1"],
      ["pieceEditor", "1", "2"],
    ]);
    const [first, second] = editors.editors();
    expect(first.element).toBe(elements[0]);
    // The canvas gets the truncated page size in pixels and as CSS size, as the markup overlay did.
    const lower = first.canvas.lowerCanvasEl;
    expect([lower.width, lower.height, lower.style.width, lower.style.height]).toEqual([1096, 1552, "1096px", "1552px"]);
    expect(lower.getAttribute("data-page-overlay")).toBe("1");
    expect(lower.classList.contains("pageCanvas") && lower.classList.contains("overlayCanvas")).toBe(true);
    // Only the lower canvas counts as the markup layer.
    expect(first.canvas.upperCanvasEl.classList.contains("overlayCanvas")).toBe(false);
    expect(first.canvas.upperCanvasEl.hasAttribute("data-page-overlay")).toBe(false);
    expect(first.canvas.selection).toBe(false);
    // Placed and cut like the page wrapper of the piece.
    expect([first.element.style.top, first.element.style.width, first.element.style.height]).toEqual(["-776px", "1096.72px", "1552px"]);
    expect(first.element.style.clipPath).toBe("inset(776px 0px 0px 0px)");
    expect(second.element.style.top).toBe("781px");
    expect(second.element.style.clipPath).toBe("inset(0px 0px 781px 0px)");
    expect(first.canvas.getObjects()).toHaveLength(1);
    expect(second.canvas.getObjects()).toHaveLength(2);
    expect(added).toEqual([
      { page: 1, index: 0, type: "rect" },
      { page: 2, index: 1, type: "rect" },
      { page: 2, index: 1, type: "rect" },
    ]);
  });

  test("a page shown twice gets two editors; editorsOf lists them", async () => {
    const { editors } = setup({ 1: [rect(10)] });
    await editors.show(
      boxesOf({ page: 1, srcTop: 0, srcBottom: 700, screenTop: 0 }, { page: 1, srcTop: 0, srcBottom: 700, screenTop: 800 }),
      FIT_VIEW,
      SCREEN,
    );
    const ofPage = editors.editorsOf(1);
    expect(ofPage.map((e) => e.box.index)).toEqual([0, 1]);
    expect(ofPage[0].canvas).not.toBe(ofPage[1].canvas);
    expect(ofPage.every((e) => e.canvas.getObjects().length === 1)).toBe(true);
  });

  test("no editor for a page not drawn in this run", async () => {
    const { editors, layer } = setup({ 1: [rect(10)], 2: [rect(20)] }, (page) => page === 1);
    await editors.show(
      boxesOf({ page: 1, srcTop: 776, srcBottom: 1552, screenTop: 0 }, { page: 2, srcTop: 0, srcBottom: 771, screenTop: 781 }),
      FIT_VIEW,
      SCREEN,
    );
    expect(editors.editors().map((e) => e.box.page)).toEqual([1]);
    expect(layer.children).toHaveLength(1);
  });

  test("a press reuses the editors of pages still shown, without loading again, and removes the others", async () => {
    const { editors, layer, jsonFor } = setup({ 1: [rect(10)], 2: [rect(20)] });
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    const page1 = editors.editors()[0];
    await editors.show(
      boxesOf({ page: 2, srcTop: 776, srcBottom: 1552, screenTop: 0 }, { page: 1, srcTop: 0, srcBottom: 776, screenTop: 781 }),
      FIT_VIEW,
      SCREEN,
    );
    const shown = editors.editors();
    expect(shown.map((e) => e.box.page)).toEqual([2, 1]);
    expect(shown[1]).toBe(page1);
    expect(shown[1].box.index).toBe(1);
    expect(shown[1].element.dataset.pieceEditor).toBe("1");
    expect(shown[1].element.style.top).toBe("781px");
    expect([...layer.children]).toEqual(shown.map((e) => e.element));
    expect(jsonFor.mock.calls.map(([page]) => page)).toEqual([1, 2]);

    await editors.show(boxesOf(whole(2)), FIT_VIEW, SCREEN);
    expect(editors.editors().map((e) => e.box.page)).toEqual([2]);
    expect(layer.children).toHaveLength(1);
    // A removed editor is disposed: its element left the layer.
    expect(page1.element.isConnected).toBe(false);
  });

  test("a page of another size gets a new editor", async () => {
    const { editors } = setup({ 1: [rect(10)] });
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    const before = editors.editors()[0];
    const smaller = pieceBoxes(
      { pieces: [{ ...whole(1), srcBottom: 992.003, step: 0 }], stripAt: null, nextMarkAt: null, seams: [] },
      () => ({ width: 701, height: 992.003 }),
    );
    await editors.show(smaller, FIT_VIEW, SCREEN);
    const after = editors.editors()[0];
    expect(after).not.toBe(before);
    expect([after.canvas.lowerCanvasEl.width, after.canvas.lowerCanvasEl.height]).toEqual([701, 992]);
  });

  test("reloadPage loads the page's marks again into its editors except the one given", async () => {
    const marks: Record<number, unknown[]> = { 1: [rect(10)] };
    const { editors } = setup(marks);
    await editors.show(
      boxesOf({ page: 1, srcTop: 0, srcBottom: 700, screenTop: 0 }, { page: 1, srcTop: 0, srcBottom: 700, screenTop: 800 }),
      FIT_VIEW,
      SCREEN,
    );
    const [a, b] = editors.editorsOf(1);
    marks[1] = [rect(10), rect(60)];
    await editors.reloadPage(1, a);
    expect(a.canvas.getObjects()).toHaveLength(1);
    expect(b.canvas.getObjects()).toHaveLength(2);
    delete marks[1];
    await editors.reloadPage(1);
    expect(a.canvas.getObjects()).toHaveLength(0);
    expect(b.canvas.getObjects()).toHaveLength(0);
  });

  test("dispose removes every editor", async () => {
    const { editors, layer } = setup({ 1: [rect(10)] });
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    editors.dispose();
    expect(editors.editors()).toEqual([]);
    expect(layer.children).toHaveLength(0);
  });
});
