import { describe, expect, test, vi } from "vitest";

// fabric's browser build needs a DOM; its node build brings jsdom and node-canvas.
vi.mock("fabric", async () => await import("fabric/node"));
// The music font is a Vite asset loaded with the FontFace API, neither of which exists here.
vi.mock("../../src/markup/renderPng", () => ({ loadMarkupFonts: () => Promise.resolve() }));

import * as fabric from "fabric";
import { FIT_VIEW, type Size } from "../../src/markup/editZoom";
import { KEPT_EDITORS, type PieceEditor, PieceEditors, type PieceEditorsOptions } from "../../src/markup/pieceEditors";
import { pieceBoxes, type PieceBox } from "../../src/markup/pieceGeometry";
import type { ScreenPiece } from "../../src/playOrder";

const SCREEN: Size = { width: 1200, height: 1552 };
const displayed = () => ({ width: 1096.72, height: 1552 });
const boxesOf = (...pieces: Omit<ScreenPiece, "step">[]): PieceBox[] =>
  pieceBoxes({ pieces: pieces.map((p, step) => ({ ...p, step })), stripAt: null, nextMarkAt: null, seams: [] }, displayed);
const whole = (page: number) => ({ page, srcTop: 0, srcBottom: 1552, screenTop: 0 });

const rect = (left: number) => ({ type: "Rect", left, top: 100, width: 50, height: 40, fill: "red" });

function setup(
  marks: Record<number, unknown[]>,
  drawn: (page: number) => boolean = () => true,
  extra: Partial<PieceEditorsOptions> = {},
) {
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
    ...extra,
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

  test("no editor for a page without a picture", async () => {
    const { editors, layer } = setup({ 1: [rect(10)], 2: [rect(20)] }, (page) => page === 1);
    await editors.show(
      boxesOf({ page: 1, srcTop: 776, srcBottom: 1552, screenTop: 0 }, { page: 2, srcTop: 0, srcBottom: 771, screenTop: 781 }),
      FIT_VIEW,
      SCREEN,
    );
    expect(editors.editors().map((e) => e.box.page)).toEqual([1]);
    expect(layer.children).toHaveLength(1);
  });

  test("a press reuses the editors of pages still shown, without loading again, and hides the others", async () => {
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
    // A hidden editor left the layer.
    expect(page1.element.isConnected).toBe(false);
  });

  test("an editor of a page that left the screen shows again without loading", async () => {
    const { editors, layer, jsonFor } = setup({ 1: [rect(10)], 2: [rect(20)] });
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    const page1 = editors.editors()[0];
    await editors.show(boxesOf(whole(2)), FIT_VIEW, SCREEN);
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    expect(editors.editors()).toEqual([page1]);
    expect([...layer.children]).toEqual([page1.element]);
    expect(page1.canvas.getObjects()).toHaveLength(1);
    expect(jsonFor.mock.calls.map(([page]) => page)).toEqual([1, 2]);
  });

  test("a page whose marks changed while its editor was hidden is loaded again when it shows", async () => {
    const marks: Record<number, unknown[]> = { 1: [rect(10)], 2: [rect(20)] };
    const { editors } = setup(marks);
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    const page1 = editors.editors()[0];
    await editors.show(boxesOf(whole(2)), FIT_VIEW, SCREEN);
    marks[1] = [rect(10), rect(60)];
    await editors.reloadPage(1);
    expect(page1.canvas.getObjects()).toHaveLength(1);
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    expect(editors.editors()[0]).toBe(page1);
    expect(page1.canvas.getObjects()).toHaveLength(2);
  });

  test("a hidden editor of a page shown now at another size is removed", async () => {
    const { editors } = setup({ 1: [rect(10)], 2: [rect(20)] });
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    const before = editors.editors()[0];
    await editors.show(boxesOf(whole(2)), FIT_VIEW, SCREEN);
    const smaller = pieceBoxes(
      { pieces: [{ ...whole(1), srcBottom: 992.003, step: 0 }], stripAt: null, nextMarkAt: null, seams: [] },
      () => ({ width: 701, height: 992.003 }),
    );
    const dispose = vi.spyOn(before.canvas, "dispose");
    await editors.show(smaller, FIT_VIEW, SCREEN);
    expect(editors.editors()[0]).not.toBe(before);
    expect(dispose).toHaveBeenCalled();
  });

  test(`at most ${KEPT_EDITORS} hidden editors are kept, the most recently shown`, async () => {
    const pages = KEPT_EDITORS + 2;
    const marks: Record<number, unknown[]> = {};
    for (let page = 1; page <= pages; page++) marks[page] = [rect(page)];
    const { editors, jsonFor } = setup(marks);
    const shown: PieceEditor[] = [];
    for (let page = 1; page <= pages; page++) {
      await editors.show(boxesOf(whole(page)), FIT_VIEW, SCREEN);
      shown.push(editors.editors()[0]);
    }
    jsonFor.mockClear();
    // Page 1 was hidden first and is gone; page 2 is still kept (pages 2 … pages-1 are KEPT_EDITORS).
    await editors.show(boxesOf(whole(2)), FIT_VIEW, SCREEN);
    expect(editors.editors()[0]).toBe(shown[1]);
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    expect(editors.editors()[0]).not.toBe(shown[0]);
    expect(jsonFor.mock.calls.map(([page]) => page)).toEqual([1]);
  });

  test("prepare loads hidden editors for coming pieces; show then only places them", async () => {
    const { editors, layer, jsonFor } = setup({ 1: [rect(10)], 2: [rect(20)] });
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    const next = boxesOf({ page: 1, srcTop: 776, srcBottom: 1552, screenTop: 0 }, { page: 2, srcTop: 0, srcBottom: 771, screenTop: 781 });
    await editors.prepare(next, FIT_VIEW, SCREEN);
    // Nothing more on the screen; page 1 is shown already, page 2 is loaded hidden.
    expect(layer.children).toHaveLength(1);
    expect(jsonFor.mock.calls.map(([page]) => page)).toEqual([1, 2]);
    await editors.prepare(next, FIT_VIEW, SCREEN);
    expect(jsonFor.mock.calls.map(([page]) => page), "prepared once").toEqual([1, 2]);
    await editors.show(next, FIT_VIEW, SCREEN);
    expect(jsonFor.mock.calls.map(([page]) => page), "no load on the turn").toEqual([1, 2]);
    const [, page2] = editors.editors();
    expect(page2.box.page).toBe(2);
    expect(page2.canvas.getObjects()).toHaveLength(1);
    expect([...layer.children]).toEqual(editors.editors().map((e) => e.element));
  });

  test("prepare skips pages without a picture", async () => {
    const { editors, jsonFor } = setup({ 1: [rect(10)], 2: [rect(20)] }, (page) => page === 1);
    await editors.prepare(boxesOf(whole(2)), FIT_VIEW, SCREEN);
    expect(jsonFor).not.toHaveBeenCalled();
  });

  test("a failing jsonFor is reported, the show still resolves", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { editors } = setup({}, () => true, {
      jsonFor: () => {
        throw new Error("broken entry");
      },
    });
    await expect(editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("Could not show the marks of page 1", expect.any(Error));
    warn.mockRestore();
  });

  test("onLoaded after each load; onChange for fabric's changes outside a load only", async () => {
    const loaded: number[] = [];
    const changed: number[] = [];
    const marks: Record<number, unknown[]> = { 1: [rect(10)] };
    const { editors } = setup(marks, () => true, {
      onLoaded: (editor) => loaded.push(editor.box.page),
      onChange: (editor) => changed.push(editor.box.page),
    });
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    expect(loaded).toEqual([1]);
    marks[1] = [rect(10), rect(60)];
    await editors.reloadPage(1);
    expect(loaded).toEqual([1, 1]);
    expect(changed).toEqual([]);
    const [editor] = editors.editors();
    editor.canvas.remove(editor.canvas.getObjects()[0]);
    editor.canvas.add(new fabric.Rect({ width: 5, height: 5 }));
    editor.canvas.fire("object:modified", { target: editor.canvas.getObjects()[0] });
    expect(changed).toEqual([1, 1, 1]);
  });

  test("the marks draw from fabric's object cache at 1x and directly while zoomed, groups with their children", async () => {
    const group = { type: "Group", left: 200, top: 300, objects: [rect(0), rect(60)] };
    const { editors } = setup({ 1: [rect(10), group] });
    const caching = () => {
      const { canvas } = editors.editors()[0];
      canvas.renderAll();
      return canvas.getObjects().flatMap((object) => [
        object.objectCaching,
        ...(object instanceof fabric.Group ? object.getObjects().map((child) => child.objectCaching) : []),
      ]);
    };
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    expect(caching()).toEqual([true, true, true, true]);
    await editors.show(boxesOf(whole(1)), { zoom: 3, x: -500, y: -700 }, SCREEN);
    expect(caching()).toEqual([false, false, false, false]);
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    expect(caching()).toEqual([true, true, true, true]);
    // Nothing of it is saved.
    expect(JSON.stringify(editors.editors()[0].canvas.toObject())).not.toContain("objectCaching");
  });

  test("zooming and turning zoomed resize and place the editors, without loading again", async () => {
    const { editors, jsonFor } = setup({ 1: [rect(10)], 2: [rect(20)] });
    // A band wider than the page (a wider page elsewhere on the screen): the zoomed canvas has the band's size.
    const band = { width: 1150.4, height: 1552 };
    await editors.show(boxesOf(whole(1)), FIT_VIEW, band);
    const [editor] = editors.editors();
    const zoomed = { zoom: 3, x: -500, y: -700 };
    await editors.show(boxesOf(whole(1)), zoomed, band);
    expect(editors.editors()[0], "the same editor").toBe(editor);
    expect([editor.canvas.width, editor.canvas.height], "the band's size").toEqual([1150, 1552]);
    expect(editor.canvas.viewportTransform[0]).toBeCloseTo(3 * (1096.72 / 1096), 9);
    expect(editor.canvas.getObjects(), "marks kept").toHaveLength(1);
    // Turning zoomed onto a prepared piece only places it.
    const next = boxesOf({ page: 1, srcTop: 776, srcBottom: 1552, screenTop: 0 }, { page: 2, srcTop: 0, srcBottom: 771, screenTop: 781 });
    await editors.prepare(next, zoomed, band);
    await editors.show(next, zoomed, band);
    expect(editors.editors()[1].canvas.viewportTransform[5]).toBeCloseTo(3 * 781 - 700, 9);
    await editors.show(boxesOf(whole(1)), FIT_VIEW, band);
    expect(editors.editors()[0]).toBe(editor);
    expect([editor.canvas.width, editor.canvas.height], "back at the page's size").toEqual([1096, 1552]);
    expect(editor.canvas.viewportTransform).toEqual([1, 0, 0, 1, 0, 0]);
    expect(jsonFor.mock.calls.map(([page]) => page), "each page loaded once").toEqual([1, 2]);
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

  test("isLoading while a load of the editor's marks runs: the first one, a reload, not after either", async () => {
    const marks: Record<number, unknown[]> = { 1: [rect(10)], 2: [rect(20)] };
    const { editors } = setup(marks);
    const shown = editors.show(boxesOf(whole(1), { page: 2, srcTop: 0, srcBottom: 700, screenTop: 800 }), FIT_VIEW, SCREEN);
    const [a, b] = editors.editors();
    expect([editors.isLoading(a), editors.isLoading(b)]).toEqual([true, true]);
    await shown;
    expect([editors.isLoading(a), editors.isLoading(b)]).toEqual([false, false]);
    const reload = editors.reloadPage(1);
    expect([editors.isLoading(a), editors.isLoading(b)], "only page 1 reloads").toEqual([true, false]);
    await reload;
    expect(editors.isLoading(a)).toBe(false);
    // A page without marks is cleared at once: no load running.
    delete marks[2];
    void editors.reloadPage(2);
    expect(editors.isLoading(b)).toBe(false);
    // An editor kept hidden is no longer loading either, and one removed never is.
    await editors.show(boxesOf(whole(3)), FIT_VIEW, SCREEN);
    expect(editors.isLoading(a)).toBe(false);
    editors.dispose();
    expect(editors.isLoading(a)).toBe(false);
  });

  test("dispose removes every editor", async () => {
    const { editors, layer } = setup({ 1: [rect(10)] });
    await editors.show(boxesOf(whole(1)), FIT_VIEW, SCREEN);
    editors.dispose();
    expect(editors.editors()).toEqual([]);
    expect(layer.children).toHaveLength(0);
  });
});
