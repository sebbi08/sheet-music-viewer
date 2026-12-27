import { describe, expect, test } from "vitest";
import { FIT_VIEW } from "../../src/markup/editZoom";
import {
  blankBands,
  editorGeometry,
  moveScale,
  pieceAt,
  pieceBoxes,
  sceneToScreen,
  screenToScene,
} from "../../src/markup/pieceGeometry";
import type { ScreenLayout } from "../../src/playOrder";

const displayed = () => ({ width: 595.3, height: 842 });
const layout: ScreenLayout = {
  pieces: [
    { page: 1, step: 0, srcTop: 421, srcBottom: 842, screenTop: 0 },
    { page: 2, step: 1, srcTop: 0, srcBottom: 421, screenTop: 426 },
  ],
  stripAt: 421,
  nextMarkAt: null,
  seams: [],
};
const boxes = pieceBoxes(layout, displayed);
const blanks = blankBands(layout, []);
const zoomed = { zoom: 2.5, x: -300, y: -120 };

describe("piece geometry", () => {
  test("pieceBoxes truncates the scene size", () => {
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toMatchObject({ index: 0, page: 1, scene: { width: 595, height: 842 } });
    expect(boxes[1]).toMatchObject({ index: 1, page: 2, screenTop: 426 });
  });

  test("blankBands: strip, seams and roll end", () => {
    const bands = blankBands({ ...layout, seams: [100] }, [{ top: 700, height: 50 }]);
    expect(bands).toContainEqual({ top: 421, height: 5 });
    expect(bands).toContainEqual({ top: 98, height: 4 });
    expect(bands).toContainEqual({ top: 700, height: 50 });
  });

  test("pieceAt finds the piece, not the strip nor beyond the page", () => {
    expect(pieceAt(boxes, blanks, { x: 100, y: 10 }, FIT_VIEW)?.index).toBe(0);
    expect(pieceAt(boxes, blanks, { x: 100, y: 430 }, FIT_VIEW)?.index).toBe(1);
    expect(pieceAt(boxes, blanks, { x: 100, y: 423 }, FIT_VIEW)).toBeNull();
    expect(pieceAt(boxes, blanks, { x: 700, y: 10 }, FIT_VIEW)).toBeNull();
  });

  test("pieceAt respects the zoom", () => {
    // unzoomed screen y 10 shows at 2.5 * 10 - 120 = -95 ... use a point on piece 0 at y 200
    const at = { x: 2.5 * 100 - 300, y: 2.5 * 200 - 120 };
    expect(pieceAt(boxes, blanks, at, zoomed)?.index).toBe(0);
  });

  test("screen and scene round-trip", () => {
    for (const view of [FIT_VIEW, zoomed]) {
      const p = { x: 123.4, y: 345.6 };
      const back = sceneToScreen(boxes[1], screenToScene(boxes[1], p, view), view);
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
  });

  test("editorGeometry at the whole page", () => {
    expect(editorGeometry(boxes[0], FIT_VIEW, { width: 600, height: 900 })).toEqual({
      canvas: { width: 595, height: 842 },
      cssSize: { width: 595.3, height: 842 },
      left: 0,
      top: -421,
      viewportTransform: [1, 0, 0, 1, 0, 0],
      clip: "inset(421px 0px 0px 0px)",
    });
  });

  test("editorGeometry zoomed maps like sceneToScreen", () => {
    const g = editorGeometry(boxes[0], zoomed, { width: 600.7, height: 900 });
    expect(g.canvas).toEqual({ width: 600, height: 900 });
    expect(g.cssSize).toEqual(g.canvas);
    expect([g.left, g.top]).toEqual([0, 0]);
    const s = { x: 50, y: 600 };
    const [a, , , d, e, f] = g.viewportTransform;
    const p = sceneToScreen(boxes[0], s, zoomed);
    expect(a * s.x + e).toBeCloseTo(p.x, 9);
    expect(d * s.y + f).toBeCloseTo(p.y, 9);
    const top = zoomed.y + zoomed.zoom * 0;
    const bottom = 900 - (zoomed.y + zoomed.zoom * (0 + 842 - 421));
    const left = zoomed.x;
    const right = 600.7 - (zoomed.x + zoomed.zoom * 595.3);
    expect(g.clip).toBe(`inset(${top}px ${right}px ${bottom}px ${left}px)`);
  });

  test("a page narrower than the band is centred in it", () => {
    const narrow = pieceBoxes(layout, displayed, 700);
    expect(narrow[0].left).toBeCloseTo((700 - 595.3) / 2, 9);
    const left = narrow[0].left;
    expect(pieceAt(narrow, blanks, { x: left - 1, y: 10 }, FIT_VIEW), "beside the page").toBeNull();
    expect(pieceAt(narrow, blanks, { x: left + 1, y: 10 }, FIT_VIEW)?.index).toBe(0);
    expect(pieceAt(narrow, blanks, { x: left + 594, y: 10 }, FIT_VIEW)?.index).toBe(0);
    expect(pieceAt(narrow, blanks, { x: left + 596, y: 10 }, FIT_VIEW), "beside the page").toBeNull();
    expect(screenToScene(narrow[0], { x: left + 100, y: 10 }, FIT_VIEW).x).toBeCloseTo(100 * (595 / 595.3), 9);
    // Zoomed: the editor spans the band, the page at its place in it.
    const g = editorGeometry(narrow[0], zoomed, { width: 700, height: 900 });
    const s = { x: 50, y: 600 };
    const p = sceneToScreen(narrow[0], s, zoomed);
    expect(g.viewportTransform[0] * s.x + g.viewportTransform[4]).toBeCloseTo(p.x, 9);
    expect(p.x).toBeCloseTo(zoomed.zoom * (left + 50 * (595.3 / 595)) + zoomed.x, 9);
    // Cut to the page sideways: nothing of the editor (sharp page, marks) shows beside it in the band.
    const [, cutRight, , cutLeft] = /inset\((.*)\)/.exec(g.clip)?.[1].split(" ").map(parseFloat) ?? [];
    expect(cutLeft).toBeCloseTo(zoomed.x + zoomed.zoom * narrow[0].left, 9);
    expect(700 - cutRight).toBeCloseTo(zoomed.x + zoomed.zoom * (narrow[0].left + 595.3), 9);
    const back = screenToScene(narrow[0], p, zoomed);
    expect(back.x).toBeCloseTo(s.x, 9);
    expect(back.y).toBeCloseTo(s.y, 9);
    expect(pieceBoxes(layout, displayed)[0].left, "without a band: at its left edge").toBe(0);
  });

  test("moveScale keeps the screen size", () => {
    const two = pieceBoxes(layout, (page) => (page === 1 ? { width: 595.3, height: 842.6 } : { width: 842.9, height: 1191.2 }));
    const { sx, sy } = moveScale(two[0], two[1]);
    // An object of 100 x 50 scene points on page 1, scaled by (sx, sy), is as large on the screen on page 2.
    const onScreen = (box: (typeof two)[number], w: number, h: number) => ({
      w: (w * box.displayed.width) / box.scene.width,
      h: (h * box.displayed.height) / box.scene.height,
    });
    const before = onScreen(two[0], 100, 50);
    const after = onScreen(two[1], 100 * sx, 50 * sy);
    expect(after.w).toBeCloseTo(before.w, 9);
    expect(after.h).toBeCloseTo(before.h, 9);
  });
});
