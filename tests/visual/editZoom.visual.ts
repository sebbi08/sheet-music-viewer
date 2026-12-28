import fs from "node:fs";
import path from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import { afterEach, beforeAll, expect, test } from "vitest";
import { type Point, wheelZoomFactor } from "../../src/markup/editZoom";
import { saveMarkupToFile } from "../../src/pdfMarkup/markupFile";
import { readMarkup } from "../../src/pdfMarkup/readMarkup";
import { makePdf, makePng } from "../pdfMarkup/fixtures";
import { repoRoot } from "./corpus";
import { type AppUnderTest, currentApp, openSheet, type SheetSession } from "./electronDriver";

/**
 * Zooming the sheet while the pen is on (spec 2026-12-28-always-on-editing „Zoom“ and „Stift“; the gesture rules of
 * spec 2026-11-23-edit-zoom „Bedienung“) end to end, headless, on synthetic folders below test-results/visual/work/
 * (no corpus needed): Ctrl + wheel zooms the sheet and not the app, the page pictures become sharp, below the editor,
 * a stroke drawn zoomed is saved where it would be unzoomed, zooming alone saves nothing, „ganze Seite“, a text placed
 * zoomed lands under the tap, a resize resets the zoom, marks stay sharp at 10x and the zoomed page lies where marks
 * are saved; two fingers pinch and pan while a single finger draws, a young stroke is undone by the second finger and
 * an older one kept, the pen never starts a gesture and fingers do nothing while it is down (also a pen that arrives
 * as touch events, as on Windows), a cancelled finger ends its stroke and a finger placed again beside the remaining
 * one goes on zooming. (A press on a control of the selection keeps a second finger out of a pinch since Task 4 of the
 * always-on editing plan, so the old case of a pinch starting on a control is gone; there is no hand mode any more.)
 * The driver's default `SMV_DISABLE_BULK_MIGRATION=1` lets every folder count as migrated.
 */
const workDir = path.join(repoRoot, "test-results", "visual", "work");
/** Page size of the fixture in points. */
const PAGE = { width: 595, height: 842 };
/** More than the wait before the sharp render (200 ms) plus the render itself. */
const SHARP_WAIT_MS = 800;

/** A black square on page 1 of `squarePdf`: its top left corner in displayed PDF points (y down). */
const SQUARE = { left: 500, top: 300, width: 30, height: 40 };

let app: AppUnderTest;
let pdfBytes: Uint8Array;
/** One A4 page with the black SQUARE: a sharp page feature at a known position. */
let squarePdf: Uint8Array;
/** Everything a test created: removed after each test, also when it failed. */
const cleanups: (() => Promise<void> | void)[] = [];

beforeAll(async () => {
  app = await currentApp();
  pdfBytes = await makePdf({ pages: 3, xref: "table" });
  const doc = await PDFDocument.create();
  doc.addPage([PAGE.width, PAGE.height]).drawRectangle({
    x: SQUARE.left,
    y: PAGE.height - SQUARE.top - SQUARE.height,
    width: SQUARE.width,
    height: SQUARE.height,
    color: rgb(0, 0, 0),
  });
  squarePdf = await doc.save({ useObjectStreams: false });
}, 15 * 60_000);

afterEach(async () => {
  const errors: unknown[] = [];
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch (e) {
      errors.push(e);
    }
  }
  if (errors.length > 0) throw errors[0];
}, 3 * 60_000); // closing an app may take the driver's full close timeout

const isBelow = (dir: string, file: string) => {
  const rel = path.relative(dir, file);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/** A fresh folder below workDir with `a.pdf` (3 pages), removed after the test. */
function newFolder(): string {
  fs.mkdirSync(workDir, { recursive: true });
  const folder = fs.mkdtempSync(path.join(workDir, "edit-zoom-"));
  cleanups.push(() => {
    if (!isBelow(fs.realpathSync(workDir), fs.realpathSync(folder))) throw new Error(`not a work folder: ${folder}`);
    fs.rmSync(folder, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(folder, "a.pdf"), pdfBytes);
  return folder;
}

/** Opens `a.pdf` in a fresh app (temporary profile); the app is closed after the test. */
async function open(folder: string): Promise<SheetSession> {
  const session = await openSheet(app, folder, "a.pdf");
  cleanups.push(() => session.close());
  return session;
}

async function waitUntil(what: string, probe: () => Promise<boolean>, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type SavedObject = {
  type?: string;
  left: number;
  top: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  strokeWidth?: number;
  originX?: string;
  originY?: string;
};

/** The objects saved in the PDF for page 1 (empty without markup). */
async function savedObjects(pdf: string): Promise<SavedObject[]> {
  const doc = await PDFDocument.load(fs.readFileSync(pdf), { updateMetadata: false });
  const page = readMarkup(doc).pages.find((p) => p.page === 1);
  return (page?.payload.fabric.objects ?? []) as SavedObject[];
}

/**
 * Where page 1 lies on the screen (it is the only piece at the start): `band` maps its canvas px (the page's truncated
 * size, stretched to the displayed size) to the screen band at the sheet's `view` (band point * zoom + (x, y); zoomed,
 * the editor's canvas spans the band, so these are its px), `at` to CSS px relative to `#sheetViewerWrapper` (the band
 * starts at the page's left edge); `size` is the canvas size.
 */
async function geometryOf(session: SheetSession) {
  const displayed = (await session.pageSizes())[1];
  const wrapperWidth = await session.page.evaluate(() => document.querySelector<HTMLElement>("#sheetViewerWrapper")?.clientWidth ?? 0);
  const left = (wrapperWidth - displayed.width) / 2;
  const size = { width: Math.trunc(displayed.width), height: Math.trunc(displayed.height) };
  const band = (p: Point, view = { zoom: 1, x: 0, y: 0 }) => ({
    x: view.x + view.zoom * p.x * (displayed.width / size.width),
    y: view.y + view.zoom * p.y * (displayed.height / size.height),
  });
  const at = (p: Point, view = { zoom: 1, x: 0, y: 0 }) => {
    const b = band(p, view);
    return { x: left + b.x, y: b.y };
  };
  return { left, size, band, at, centre: at({ x: size.width / 2, y: size.height / 2 }) };
}

/** Ctrl + wheel at `at` (CSS px relative to the sheet) until the zoom is `target` (each event zooms at most by the wheel's limit). */
async function zoomTo(session: SheetSession, target: number, at: Point): Promise<void> {
  const unit = -Math.log(wheelZoomFactor(1)); // zoom exponent per unit of deltaY
  for (let i = 0; i < 30; i++) {
    const exponent = Math.log(target / (await session.sheetView()).zoom);
    if (Math.abs(exponent) < 1e-6) return;
    await session.ctrlWheel(at, Math.max(-200, Math.min(200, -exponent / unit)));
  }
  throw new Error(`could not zoom to ${target}`);
}

/** Bounding box of a saved object in PDF points: [left, top, width, height]. */
const boxOf = (o: SavedObject) => [o.left, o.top, o.width * o.scaleX, o.height * o.scaleY];

const zoomOf = async (session: SheetSession) => (await session.sheetView()).zoom;

/** Every sharp picture shows the sheet's zoom sharply (once rendered). */
async function expectSharp(session: SheetSession): Promise<void> {
  const zoom = await zoomOf(session);
  await expect.poll(async () => (await session.sheetPictures()).map((p) => p.zoom), { timeout: 5000 }).toEqual(expect.arrayContaining([zoom]));
  const { devicePixelRatio } = await session.appZoom();
  const pictures = await session.sheetPictures();
  expect(pictures.length, "a sharp picture").toBeGreaterThan(0);
  for (const picture of pictures) {
    expect(picture.zoom, "zoom of the sharp picture").toBe(zoom);
    expect(picture.width, "picture width").toBe(Math.round(picture.cssWidth * devicePixelRatio));
    expect(picture.height, "picture height").toBe(Math.round(picture.cssHeight * devicePixelRatio));
  }
}

const unchanged = (pdf: string, bytes: Uint8Array | Buffer = pdfBytes) => fs.readFileSync(pdf).equals(Buffer.from(bytes));

test("ctrl+wheel with the pen on zooms the sheet, not the app, and the pictures become sharp below the editor", { timeout: 5 * 60_000 }, async () => {
  const session = await open(newFolder());
  const before = await session.appZoom();
  await session.startDrawing();
  const g = await geometryOf(session);

  await session.ctrlWheel(g.centre, -400);
  expect(await zoomOf(session), "sheet zoom").toBeGreaterThan(1);
  expect(await session.appZoom(), "the app does not zoom").toEqual(before);
  await sleep(SHARP_WAIT_MS);
  await expectSharp(session);
  // Below the editor's canvas (and so below its controls), which takes the pen.
  const stacking = await session.page.evaluate(
    ({ x, y }) => {
      const wrapper = document.querySelector<HTMLElement>("#sheetViewerWrapper");
      if (!wrapper) throw new Error("no sheet");
      const box = wrapper.getBoundingClientRect();
      const stack = document.elementsFromPoint(box.left + x, box.top + y);
      const upper = stack.findIndex((el) => el.matches(".pieceEditor canvas.upper-canvas"));
      const picture = stack.findIndex((el) => el.matches(".zoomPageCanvas"));
      return { top: stack[0]?.className, upper, picture };
    },
    g.centre,
  );
  expect(stacking.upper, `the editor on top: ${JSON.stringify(stacking)}`).toBe(0);
  expect(stacking.picture, `the picture below it: ${JSON.stringify(stacking)}`).toBeGreaterThan(0);
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

test(
  "a stroke drawn zoomed is saved where it would be unzoomed, also when leaving with the back arrow",
  { timeout: 5 * 60_000 },
  async () => {
    const stroke = [
      { x: 200, y: 300 },
      { x: 230, y: 320 },
      { x: 260, y: 340 },
    ];

    const folderA = newFolder();
    const unzoomed = await open(folderA);
    await unzoomed.startDrawing();
    const gA = await geometryOf(unzoomed);
    await unzoomed.drawStroke(stroke.map((p) => gA.at(p)));
    await waitUntil("save of the unzoomed stroke", async () => (await savedObjects(path.join(folderA, "a.pdf"))).length > 0);

    const folderB = newFolder();
    const zoomed = await open(folderB);
    await zoomed.startDrawing();
    const gB = await geometryOf(zoomed);
    await zoomTo(zoomed, 4, gB.at({ x: 230, y: 320 }));
    const view = await zoomed.sheetView();
    expect(view.zoom, "zoom").toBeCloseTo(4, 3);
    await zoomed.drawStroke(stroke.map((p) => gB.at(p, view)));
    await zoomed.leaveSheet();
    await waitUntil("save of the zoomed stroke", async () => (await savedObjects(path.join(folderB, "a.pdf"))).length > 0);

    const [a] = await savedObjects(path.join(folderA, "a.pdf"));
    const [b] = await savedObjects(path.join(folderB, "a.pdf"));
    expect(a.type, "unzoomed object").toMatch(/path/i);
    expect(b.type, "zoomed object").toMatch(/path/i);
    const boxA = boxOf(a);
    const boxB = boxOf(b);
    for (let i = 0; i < 4; i++) {
      expect(Math.abs(boxA[i] - boxB[i]), `box ${JSON.stringify(boxA)} vs ${JSON.stringify(boxB)}`).toBeLessThanOrEqual(1);
    }
    expect(b.strokeWidth, "stroke width").toBe(a.strokeWidth);
    expect(a.strokeWidth, "the default pencil is the thinnest (PEN_SIZES in src/store/index.ts)").toBe(1);
    expect(zoomed.networkRequests()).toEqual([]);
  },
);

test("zooming alone saves nothing", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);
  await session.drawStroke([g.at({ x: 300, y: 300 }), g.at({ x: 400, y: 380 })]);
  await waitUntil("save of the stroke", async () => (await savedObjects(pdf)).length > 0);
  await sleep(1000);
  const saved = fs.readFileSync(pdf);

  await zoomTo(session, 3, g.at({ x: 350, y: 340 }));
  await session.sheetWheel(g.centre, { deltaX: 40, deltaY: 120 });
  await sleep(SHARP_WAIT_MS);
  await session.zoomFit();
  await session.toggleEdit();
  await sleep(3000);
  expect(fs.readFileSync(pdf).equals(saved), "PDF bytes unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("zoom-fit returns to the whole page and the pen stays on", { timeout: 5 * 60_000 }, async () => {
  const session = await open(newFolder());
  await session.startDrawing();
  const g = await geometryOf(session);
  expect(await session.zoomFitShown(), "button at 1x").toBe(false);
  await session.ctrlWheel(g.centre, -400);
  expect(await session.zoomFitShown(), "button zoomed").toBe(true);
  await sleep(SHARP_WAIT_MS);
  expect((await session.sheetPictures()).length, "pictures zoomed").toBeGreaterThan(0);

  await session.zoomFit();
  await expect.poll(() => session.sheetView(), { message: "view after the button" }).toEqual({ zoom: 1, x: 0, y: 0 });
  expect(await session.sheetPictures(), "pictures after the button").toEqual([]);
  expect(await session.zoomFitShown(), "button after the button").toBe(false);
  expect(await session.page.getByTestId("pen-toggle").locator(".mdi-close").count(), "the pen stays on").toBe(1);
  expect(session.networkRequests()).toEqual([]);
});

test("a text placed zoomed lands under the tap", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);
  await zoomTo(session, 4, g.at({ x: 100, y: 100 }));
  const view = await session.sheetView();
  const target = { x: 120, y: 130 };

  await session.addText("hier", g.at(target, view));
  await waitUntil("save of the text", async () => (await savedObjects(pdf)).length > 0);
  const [text] = await savedObjects(pdf);
  // Payload points per canvas px (each axis by its own canvas side); the text's centre is where the tap was.
  const sx = PAGE.width / g.size.width;
  const sy = PAGE.height / g.size.height;
  const centre = {
    x: text.originX === "left" ? text.left + (text.width * text.scaleX) / 2 : text.left,
    y: text.originY === "top" ? text.top + (text.height * text.scaleY) / 2 : text.top,
  };
  expect(Math.abs(centre.x - target.x * sx), `x ${centre.x} vs ${target.x * sx}`).toBeLessThanOrEqual(1);
  expect(Math.abs(centre.y - target.y * sy), `y ${centre.y} vs ${target.y * sy}`).toBeLessThanOrEqual(1);
  expect(await zoomOf(session), "still zoomed").toBe(view.zoom);
  expect(session.networkRequests()).toEqual([]);
});

test("rapid wheel zooming ends with a sharp picture of the last view", { timeout: 5 * 60_000 }, async () => {
  const session = await open(newFolder());
  await session.startDrawing();
  const g = await geometryOf(session);
  for (const at of [
    { x: 300, y: 300 },
    { x: 320, y: 340 },
    { x: 360, y: 380 },
  ]) {
    await session.ctrlWheel(g.at(at), -300);
    await sleep(50);
  }
  await sleep(SHARP_WAIT_MS);
  await expectSharp(session);
  expect(session.networkRequests()).toEqual([]);
});

test("a resize while zoomed with the pen on returns to the whole page", { timeout: 5 * 60_000 }, async () => {
  const session = await open(newFolder());
  await session.startDrawing();
  const g = await geometryOf(session);
  await session.ctrlWheel(g.centre, -400);
  expect(await zoomOf(session), "zoomed").toBeGreaterThan(1);

  await session.resizeContent(1000, 1300);
  expect(await session.sheetView(), "view after the resize").toEqual({ zoom: 1, x: 0, y: 0 });
  expect(await session.sheetPictures(), "pictures after the resize").toEqual([]);
  expect(session.networkRequests()).toEqual([]);
});

test("marks stay sharp at 10x", { timeout: 5 * 60_000 }, async () => {
  const session = await open(newFolder());
  await session.startDrawing();
  const g = await geometryOf(session);
  // A long diagonal stroke: its bounding box is far too large for fabric's object cache at 10x.
  const from = { x: 150, y: 250 };
  const to = { x: 800, y: 900 };
  await session.drawStroke([g.at(from), g.at(to)]);
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  await zoomTo(session, 10, g.at(middle));
  await sleep(SHARP_WAIT_MS);

  // One pixel column across the stroke at the zoom centre; zoomed, the editor's canvas spans the screen band (device
  // px = CSS px, the driver forces 1x).
  const view = await session.sheetView();
  const { x, y } = (({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }))(g.band(middle, view));
  const span = 80;
  const pixels = await session.editCanvasPixels(x, y - span, 1, 2 * span);
  const alpha = Array.from({ length: 2 * span }, (_, i) => pixels[i * 4 + 3]);
  const inked = alpha.map((a) => a >= 0.95 * 255);
  const first = inked.indexOf(true);
  const last = inked.lastIndexOf(true);
  expect(first, `stroke in the column: ${alpha.join(",")}`).toBeGreaterThan(0);
  // Pixels between background (< 5 %) and the stroke colour (>= 95 %) on each edge.
  const partial = (from: number, step: number) => {
    let count = 0;
    for (let i = from; i >= 0 && i < alpha.length && alpha[i] >= 0.05 * 255 && alpha[i] < 0.95 * 255; i += step) count++;
    return count;
  };
  expect(partial(first - 1, -1), `upper edge: ${alpha.join(",")}`).toBeLessThanOrEqual(3);
  expect(partial(last + 1, 1), `lower edge: ${alpha.join(",")}`).toBeLessThanOrEqual(3);
  expect(session.networkRequests()).toEqual([]);
});

test("a symbol group stays sharp at 10x and saves no cache flag", { timeout: 5 * 60_000 }, async () => {
  // Markup holding a group, like an SVG symbol of the old app, saved in the PDF the way the app saves it
  // (points). Its child, a disc, is far too large for fabric's object cache at 10x.
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const radius = 150;
  const group = {
    type: "Group",
    originX: "left",
    originY: "top",
    left: 150,
    top: 200,
    width: 2 * radius,
    height: 2 * radius,
    objects: [{ type: "Circle", originX: "center", originY: "center", left: 0, top: 0, radius, fill: "#000000", strokeWidth: 0 }],
  };
  const saved = await saveMarkupToFile({
    path: pdf,
    pages: [
      {
        page: 1,
        payload: { version: 1, width: PAGE.width, height: PAGE.height, fabric: { version: "7", objects: [group] } },
        pngBase64: Buffer.from(makePng(300, 300)).toString("base64"),
      },
    ],
  });
  expect(saved).toEqual({ status: "pdf" });

  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);
  // A point of the disc's edge inside its bounding box (an edge on the box's border would stay sharp even
  // from a cache, as the border of the cache image): 0.6 radius above and 0.8 radius left of its centre.
  const edgePt = { x: group.left + radius - 0.8 * radius, y: group.top + radius - 0.6 * radius };
  const edge = { x: (edgePt.x * g.size.width) / PAGE.width, y: (edgePt.y * g.size.height) / PAGE.height };
  await zoomTo(session, 10, g.at(edge));
  await sleep(SHARP_WAIT_MS);

  // One pixel row across the left edge (device px = CSS px, the driver forces 1x).
  const view = await session.sheetView();
  const { x, y } = (({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }))(g.band(edge, view));
  const span = 40;
  const pixels = await session.editCanvasPixels(x - span, y, 2 * span, 1);
  const alpha = Array.from({ length: 2 * span }, (_, i) => pixels[i * 4 + 3]);
  expect(alpha[0], `left of the edge: ${alpha.join(",")}`).toBeLessThan(0.05 * 255);
  expect(alpha[2 * span - 1], `right of the edge: ${alpha.join(",")}`).toBeGreaterThanOrEqual(0.95 * 255);
  const partial = alpha.filter((a) => a >= 0.05 * 255 && a < 0.95 * 255).length;
  expect(partial, `pixels between background and fill: ${alpha.join(",")}`).toBeLessThanOrEqual(3);

  // A change saves the page: the cache switch of the group and its child is not saved with it.
  await session.zoomFit();
  await session.addText("x", g.at({ x: 500, y: 800 }));
  await waitUntil("save of the change", async () => (await savedObjects(pdf)).length === 2);
  const json = JSON.stringify(await savedObjects(pdf));
  expect(json, "saved objects").not.toContain("objectCaching");
  expect(json, "saved group").toContain('"Circle"');
  expect(session.networkRequests()).toEqual([]);
});

test("the zoomed page lies exactly where marks are saved", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  fs.writeFileSync(path.join(folder, "a.pdf"), squarePdf);
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);
  // The square's corner in canvas points under the mapping of the save (a canvas point p is saved at p * page size /
  // canvas size, each axis on its own).
  const corner = { x: (SQUARE.left * g.size.width) / PAGE.width, y: (SQUARE.top * g.size.height) / PAGE.height };
  await zoomTo(session, 10, g.at(corner));
  await sleep(SHARP_WAIT_MS);
  await expectSharp(session);
  const view = await session.sheetView();

  // Where a mark at the corner is drawn on screen (CSS px relative to the sheet, = device px at 1x).
  const expected = g.at(corner, view);
  const dark = (data: number[], i: number) => data[i * 4 + 3] === 255 && data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] < 3 * 128;
  const span = 40;
  const first = await session.sheetPicturePixels(0, 0, 1, 1);
  // Picture px of a screen point.
  const px = (p: Point) => ({ x: Math.round(p.x - first.offsetX), y: Math.round(p.y - first.offsetY) });
  const rowAt = px({ x: expected.x - span, y: expected.y + 40 });
  const row = await session.sheetPicturePixels(rowAt.x, rowAt.y, 2 * span, 1);
  const left = Array.from({ length: 2 * span }, (_, i) => dark(row.data, i)).indexOf(true);
  const columnAt = px({ x: expected.x + 40, y: expected.y - span });
  const column = await session.sheetPicturePixels(columnAt.x, columnAt.y, 1, 2 * span);
  const top = Array.from({ length: 2 * span }, (_, i) => dark(column.data, i)).indexOf(true);
  expect(left, "square's left edge in the row").toBeGreaterThan(0);
  expect(top, "square's top edge in the column").toBeGreaterThan(0);
  const edge = { x: row.offsetX + rowAt.x + left, y: column.offsetY + columnAt.y + top };
  expect(Math.abs(edge.x - expected.x), `left edge at ${edge.x}, marks at ${expected.x}`).toBeLessThanOrEqual(1);
  expect(Math.abs(edge.y - expected.y), `top edge at ${edge.y}, marks at ${expected.y}`).toBeLessThanOrEqual(1);
  expect(session.networkRequests()).toEqual([]);
});

// --- Fingers with the pen on (touch through the DevTools protocol, spec 2026-11-23-edit-zoom „Bedienung“) ---

type Finger = { x: number; y: number; id: number };
/** `points` moved by (dx, dy). */
const moved = (points: Finger[], dx: number, dy: number) => points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));

/** Moves the fingers in `steps` from `from` to `to` (same ids, same order). */
async function moveFingers(session: SheetSession, from: Finger[], to: Finger[], steps = 10): Promise<void> {
  for (let i = 1; i <= steps; i++) {
    await session.touch(
      "touchMove",
      from.map((p, k) => ({ id: p.id, x: p.x + ((to[k].x - p.x) * i) / steps, y: p.y + ((to[k].y - p.y) * i) / steps })),
    );
  }
}

test("a pinch zooms and leaves no stroke, also after the first finger drew a little", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const { centre } = await geometryOf(session);

  await session.pinch(centre, 100, 300);
  const zoom = await zoomOf(session);
  expect(Math.abs(zoom - 3), `zoom ${zoom}`).toBeLessThanOrEqual(0.3);

  // The first finger draws a little before the second one lands (well within 300 ms): its stroke is undone.
  const first = { x: centre.x - 50, y: centre.y, id: 1 };
  const [drawn] = moved([first], 20, 15);
  await session.touch("touchStart", [first]);
  await moveFingers(session, [first], [drawn], 3);
  const pair = [drawn, { x: drawn.x + 100, y: drawn.y, id: 2 }];
  await session.touch("touchStart", pair);
  await moveFingers(session, pair, [...moved([pair[0]], -20, 0), ...moved([pair[1]], 20, 0)]);
  await session.touch("touchEnd", []);
  expect(await zoomOf(session), "zoomed further").toBeGreaterThan(zoom);

  await session.toggleEdit();
  await sleep(3000);
  expect(unchanged(pdf), "PDF bytes unchanged: no stroke saved").toBe(true);
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

test("a slow second finger keeps the first stroke", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);

  // Finger 1 draws for 400 ms ...
  const start = { ...g.at({ x: 200, y: 400 }), id: 1 };
  await session.touch("touchStart", [start]);
  for (let i = 1; i <= 8; i++) {
    await sleep(50);
    await session.touch("touchMove", moved([start], 10 * i, 5 * i));
  }
  // ... then finger 2 lands and both spread.
  const [a] = moved([start], 80, 40);
  const pair = [a, { x: a.x + 100, y: a.y, id: 2 }];
  await session.touch("touchStart", pair);
  await moveFingers(session, pair, [...moved([pair[0]], -50, 0), ...moved([pair[1]], 50, 0)]);
  await session.touch("touchEnd", []);
  expect(await zoomOf(session), "zoomed").toBeGreaterThan(1.5);

  await waitUntil("save of the stroke", async () => (await savedObjects(pdf)).length > 0);
  await sleep(1000);
  const objects = await savedObjects(pdf);
  expect(objects.map((o) => o.type), "saved objects").toHaveLength(1);
  expect(objects[0].type, "saved object").toMatch(/path/i);
  expect(session.networkRequests()).toEqual([]);
});

test("two fingers move the zoomed view", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const { centre } = await geometryOf(session);
  await zoomTo(session, 3, centre);
  const before = await session.sheetView();

  const pair = [
    { x: centre.x - 60, y: centre.y, id: 1 },
    { x: centre.x + 60, y: centre.y, id: 2 },
  ];
  await session.touch("touchStart", [pair[0]]);
  await session.touch("touchStart", pair);
  await moveFingers(session, pair, moved(pair, -100, 0));
  await session.touch("touchEnd", []);
  const after = await session.sheetView();
  expect(after.zoom, "zoom").toBeCloseTo(before.zoom, 6);
  expect(Math.abs(after.x - (before.x - 100)), `x ${before.x} -> ${after.x}`).toBeLessThanOrEqual(2);
  expect(Math.abs(after.y - before.y), `y ${before.y} -> ${after.y}`).toBeLessThanOrEqual(2);

  await session.toggleEdit();
  await sleep(3000);
  expect(unchanged(pdf), "PDF bytes unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("fingers do nothing while the pen is down, and zoom again once it lifted", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);

  // The pen itself never starts a gesture.
  await session.pen("down", g.at({ x: 200, y: 300 }));
  await session.pen("move", g.at({ x: 240, y: 330 }));
  await session.pinch(g.centre, 100, 300);
  expect(await zoomOf(session), "no zoom while the pen is down").toBe(1);
  await session.pen("move", g.at({ x: 280, y: 360 }));
  await session.pen("up", g.at({ x: 280, y: 360 }));
  expect(await zoomOf(session), "no zoom by the pen").toBe(1);

  await session.pinch(g.centre, 100, 300);
  expect(await zoomOf(session), "zoom after the pen lifted").toBeGreaterThan(2.5);

  // The pen's stroke is kept; the fingers left nothing.
  await waitUntil("save of the stroke", async () => (await savedObjects(pdf)).length > 0);
  await sleep(1000);
  const objects = await savedObjects(pdf);
  expect(objects, "saved objects").toHaveLength(1);
  expect(objects[0].type, "saved object").toMatch(/path/i);
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

test("a single finger draws", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);

  const start = { ...g.at({ x: 300, y: 300 }), id: 1 };
  await session.touch("touchStart", [start]);
  await moveFingers(session, [start], moved([start], 150, 100));
  await session.touch("touchEnd", []);
  expect(await zoomOf(session), "no zoom").toBe(1);

  await waitUntil("save of the stroke", async () => (await savedObjects(pdf)).length > 0);
  await sleep(1000);
  const objects = await savedObjects(pdf);
  expect(objects, "saved objects").toHaveLength(1);
  expect(objects[0].type, "saved object").toMatch(/path/i);
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

test("a pen that arrives as touch events draws", { timeout: 5 * 60_000 }, async () => {
  // Chromium on Windows delivers a pen on the page as pen pointer events, each followed by a touch event at
  // the same point; fabric draws from the touch events. They are the pen's, not a finger's.
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);

  await session.stylusTouch("down", g.at({ x: 200, y: 300 }));
  for (let i = 1; i <= 10; i++) await session.stylusTouch("move", g.at({ x: 200 + i * 15, y: 300 + i * 10 }));
  await session.stylusTouch("up", g.at({ x: 350, y: 400 }));
  expect(await zoomOf(session), "no zoom").toBe(1);

  await waitUntil("save of the stroke", async () => (await savedObjects(pdf)).length > 0);
  await sleep(1000);
  const objects = await savedObjects(pdf);
  expect(objects, "saved objects").toHaveLength(1);
  expect(objects[0].type, "saved object").toMatch(/path/i);
  expect(await session.rollMark(), "no turn").toBe(0);
});

test("a resting hand neither zooms nor stops a pen that arrives as touch events", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);

  await session.stylusTouch("down", g.at({ x: 200, y: 300 }));
  await session.stylusTouch("move", g.at({ x: 215, y: 310 }));
  // The hand lands and moves like a pinch while the pen writes on.
  const palm = [
    { ...g.at({ x: 400, y: 500 }), id: 1 },
    { ...g.at({ x: 480, y: 560 }), id: 2 },
  ];
  await session.touch("touchStart", palm);
  for (let i = 2; i <= 10; i++) {
    await session.touch("touchMove", moved(palm, i * 10, i * 8));
    await session.stylusTouch("move", g.at({ x: 200 + i * 15, y: 300 + i * 10 }));
  }
  await session.stylusTouch("up", g.at({ x: 350, y: 400 }));
  await session.touch("touchEnd", []);
  expect(await zoomOf(session), "no zoom").toBe(1);

  await waitUntil("save of the stroke", async () => (await savedObjects(pdf)).length > 0);
  await sleep(1000);
  const objects = await savedObjects(pdf);
  expect(objects, "saved objects").toHaveLength(1);
  expect(objects[0].type, "saved object").toMatch(/path/i);
  expect(await session.rollMark(), "no turn").toBe(0);
});

test("shift + wheel pans sideways with the pen on, also when the wheel arrives horizontal", { timeout: 5 * 60_000 }, async () => {
  const session = await open(newFolder());
  await session.startDrawing();
  const { centre } = await geometryOf(session);
  await zoomTo(session, 3, centre);
  const before = await session.sheetView();

  // The vertical delta with Shift held ...
  await session.sheetWheel(centre, { deltaY: 50, shift: true });
  await expect.poll(() => session.sheetView(), { message: "after Shift + vertical wheel" }).toEqual({ ...before, x: before.x - 50 });
  // ... and a horizontal one, as Chromium on Windows delivers Shift + wheel.
  await session.sheetWheel(centre, { deltaX: 50, shift: true });
  await expect.poll(() => session.sheetView(), { message: "after Shift + horizontal wheel" }).toEqual({ ...before, x: before.x - 100 });
  expect(session.networkRequests()).toEqual([]);
});

test("a cancelled finger ends its stroke and the next finger draws again", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const g = await geometryOf(session);

  const first = { ...g.at({ x: 200, y: 300 }), id: 1 };
  await session.touch("touchStart", [first]);
  await moveFingers(session, [first], moved([first], 150, 100));
  await session.touch("touchCancel", []);
  const second = { ...g.at({ x: 200, y: 600 }), id: 1 };
  await session.touch("touchStart", [second]);
  await moveFingers(session, [second], moved([second], 150, 100));
  await session.touch("touchEnd", []);

  await waitUntil("save of both strokes", async () => (await savedObjects(pdf)).length >= 2);
  await sleep(1000);
  const objects = await savedObjects(pdf);
  expect(objects.map((o) => o.type), "saved objects").toHaveLength(2);
  expect(objects.every((o) => /path/i.test(o.type ?? "")), "both paths").toBe(true);
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

test("a finger placed again beside the remaining one goes on zooming", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const pdf = path.join(folder, "a.pdf");
  const session = await open(folder);
  await session.startDrawing();
  const { centre } = await geometryOf(session);

  const pair = [
    { x: centre.x - 50, y: centre.y, id: 1 },
    { x: centre.x + 50, y: centre.y, id: 2 },
  ];
  await session.touch("touchStart", [pair[0]]);
  await session.touch("touchStart", pair);
  const spread = [...moved([pair[0]], -50, 0), ...moved([pair[1]], 50, 0)];
  await moveFingers(session, pair, spread);
  const zoom = await zoomOf(session);
  expect(Math.abs(zoom - 2), `zoom ${zoom}`).toBeLessThanOrEqual(0.2);

  // Finger 1 lifts, finger 2 stays; a new finger lands beside it and both spread.
  await session.touch("touchEnd", [spread[0]]);
  const again = [spread[1], { x: spread[1].x - 100, y: centre.y, id: 3 }];
  await session.touch("touchStart", again);
  await moveFingers(session, again, [...moved([again[0]], 50, 0), ...moved([again[1]], -50, 0)]);
  await session.touch("touchEnd", []);
  const zoomAgain = await zoomOf(session);
  expect(Math.abs(zoomAgain - 2 * zoom), `zoom ${zoom} -> ${zoomAgain}`).toBeLessThanOrEqual(0.3);

  await session.toggleEdit();
  await sleep(3000);
  expect(unchanged(pdf), "PDF bytes unchanged: no stroke saved").toBe(true);
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});
