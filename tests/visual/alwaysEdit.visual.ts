import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeAll, expect, test } from "vitest";
import { saveMarkupToFile } from "../../src/pdfMarkup/markupFile";
import { readMarkup } from "../../src/pdfMarkup/readMarkup";
import type { PlayOrder } from "../../src/playOrder";
import { makePdf, makePng } from "../pdfMarkup/fixtures";
import { repoRoot } from "./corpus";
import { type AppUnderTest, currentApp, launchApp, openSheet, type SheetSession } from "./electronDriver";
import { heavyPdf } from "./heavyPdf";
import { diffRatio, type Img } from "./imageCompare";

/**
 * Editing without a pen mode (spec 2026-12-28-always-on-editing, „Grundzustand“), headless, on synthetic folders below
 * test-results/visual/work/ (no corpus needed): a short tap turns, also on a mark; a long press selects; the release
 * after it never turns, the next tap only deselects; a drag after the long press moves the mark, a drag on a mark that
 * is not selected does nothing; the delete and clone controls work; a slow tap on empty paper turns; a long press on
 * paper and a drag select every mark in the rectangle; the pedal turns and deselects; a page shown twice shows a move
 * on both pieces; changes are saved about 2 s after the last one and when the sheet is left; touching without a
 * change writes nothing; a piece not drawn yet and the white past the roll end select nothing and a tap there turns.
 * Zoom without a pen (spec „Zoom“): two fingers and Ctrl+wheel zoom with sharp pages, the wheel pans only zoomed,
 * turning keeps the zoom, „ganze Seite“ and a resize reset it, a long press zoomed selects the mark under the finger.
 * Every case checks the PDF stays byte-identical unless it saves, and that there was no network request.
 * The driver's default `SMV_DISABLE_BULK_MIGRATION=1` lets every folder count as migrated.
 */
const workDir = path.join(repoRoot, "test-results", "visual", "work");
const PAGE = { width: 595, height: 842 };
/** Time for a save after the last change: the autosave pause (2 s) plus the save itself. */
const SAVED_WITHIN_MS = 5000;

/** A symbol (♮) as the app saves it (font size 1, ×50), centred at (420, 400) points: right of the window's middle. */
const SYMBOL = {
  type: "Text",
  version: "7.4.0",
  originX: "center",
  originY: "center",
  left: 420,
  top: 400,
  width: 2,
  height: 1.13,
  fill: "red",
  strokeWidth: 1,
  scaleX: 50,
  scaleY: 50,
  text: "\u266E",
  fontSize: 1,
  fontWeight: 500,
  fontFamily: "noto-icons",
};
/** A user's text at (100, 100) points, in the page's top quarter. */
const TEXT = {
  type: "Text",
  version: "7.4.0",
  originX: "left",
  originY: "top",
  left: 100,
  top: 100,
  text: "Probe",
  fontSize: 30,
  fill: "red",
  __isText: true,
};
/** Points (page 1) inside the marks and on empty paper. */
const ON_SYMBOL = { x: SYMBOL.left, y: SYMBOL.top };
const ON_TEXT = { x: 130, y: 115 };
const PAPER_RIGHT = { x: 500, y: 700 };
const PAPER_TOP_LEFT = { x: 60, y: 60 };

let app: AppUnderTest;
/** Three blank pages; page 1 holds TEXT and SYMBOL (saved the way the app saves markup). */
let pdfBytes: Uint8Array;
const cleanups: (() => Promise<void> | void)[] = [];

beforeAll(async () => {
  app = await currentApp();
  pdfBytes = await markedPdf();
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
}, 3 * 60_000);

const isBelow = (dir: string, file: string) => {
  const rel = path.relative(dir, file);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

function newWorkFolder(): string {
  fs.mkdirSync(workDir, { recursive: true });
  const folder = fs.mkdtempSync(path.join(workDir, "always-edit-"));
  cleanups.push(() => {
    if (!isBelow(fs.realpathSync(workDir), fs.realpathSync(folder))) throw new Error(`not a work folder: ${folder}`);
    fs.rmSync(folder, { recursive: true, force: true });
  });
  return folder;
}

async function markedPdf(): Promise<Uint8Array> {
  const folder = newWorkFolder();
  const file = path.join(folder, "template.pdf");
  fs.writeFileSync(file, await makePdf({ pages: 3, xref: "table" }));
  const saved = await saveMarkupToFile({
    path: file,
    pages: [
      {
        page: 1,
        payload: { version: 1, width: PAGE.width, height: PAGE.height, fabric: { version: "7.4.0", objects: [TEXT, SYMBOL] } },
        pngBase64: Buffer.from(makePng(100, 100)).toString("base64"),
      },
    ],
  });
  expect(saved).toEqual({ status: "pdf" });
  return new Uint8Array(fs.readFileSync(file));
}

/** A fresh folder with `a.pdf` (and `.config.json` with `playOrder`, if given). */
function newFolder(playOrder?: PlayOrder, bytes: Uint8Array = pdfBytes): string {
  const folder = newWorkFolder();
  fs.writeFileSync(path.join(folder, "a.pdf"), bytes);
  if (playOrder) {
    fs.writeFileSync(path.join(folder, ".config.json"), JSON.stringify({ version: 1, sheets: { "a.pdf": { playOrder } } }, null, 2));
  }
  return folder;
}

const pdfOf = (folder: string) => path.join(folder, "a.pdf");
const pdfUnchanged = (folder: string, bytes: Uint8Array = pdfBytes) => fs.readFileSync(pdfOf(folder)).equals(Buffer.from(bytes));

async function open(folder: string): Promise<SheetSession> {
  const session = await openSheet(app, folder, "a.pdf");
  cleanups.push(() => session.close());
  return session;
}

type Saved = Record<string, unknown> & { left: number; top: number; text?: string };

async function savedObjects(folder: string, page = 1): Promise<Saved[]> {
  const doc = await PDFDocument.load(fs.readFileSync(pdfOf(folder)), { updateMetadata: false });
  return (readMarkup(doc).pages.find((p) => p.page === page)?.payload.fabric.objects ?? []) as Saved[];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Longer than the autosave pause: a change would be saved by then. */
const settle = () => sleep(3000);

/** Maps points of page 1 to the screen (CSS px relative to `#sheetViewerWrapper`) for its piece starting at `screenTop`. */
async function geometryOf(session: SheetSession) {
  const sizes = await session.pageSizes();
  const wrapperWidth = await session.page.evaluate(() => document.querySelector<HTMLElement>("#sheetViewerWrapper")?.clientWidth ?? 0);
  const displayed = sizes[1];
  // The editor's canvas has the truncated page size, one canvas px per CSS px, at the page's left edge.
  const scene = { width: Math.trunc(displayed.width), height: Math.trunc(displayed.height) };
  const left = (wrapperWidth - displayed.width) / 2;
  const kx = scene.width / PAGE.width;
  const ky = scene.height / PAGE.height;
  return {
    kx,
    ky,
    displayed,
    left,
    at: (p: { x: number; y: number }, screenTop = 0) => ({ x: left + p.x * kx, y: screenTop + p.y * ky }),
  };
}

async function expectMark(session: SheetSession, mark: number): Promise<void> {
  await expect.poll(() => session.rollMark(), { timeout: 5000 }).toBe(mark);
}

test("tapOnMarkTurns", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  expect(await session.rollMark()).toBe(0);
  await session.tapAt(g.at(ON_SYMBOL));
  await expectMark(session, 1);
  expect(await session.selection(), "a tap selects nothing").toBeNull();
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("longPressSelects", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selection()).toBe("1:1");
  const box = await session.selectionBox();
  expect(box, "box around the symbol").not.toBeNull();
  const symbol = g.at(ON_SYMBOL);
  expect(box && box.x < symbol.x && symbol.x < box.x + box.width && box.y < symbol.y && symbol.y < box.y + box.height).toBe(true);
  expect(await session.rollMark(), "no turn").toBe(0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("releaseAfterLongPressDoesNotTurn, then nextTapOnlyDeselects, then thirdTapTurns", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selection()).toBe("1:1");
  await sleep(300);
  expect(await session.rollMark(), "releaseAfterLongPressDoesNotTurn").toBe(0);
  // Quick taps right away, as when turning in a rehearsal.
  await session.tapAt(g.at(PAPER_RIGHT));
  await sleep(300);
  expect(await session.selection(), "nextTapOnlyDeselects: deselected").toBeNull();
  expect(await session.rollMark(), "nextTapOnlyDeselects: no turn").toBe(0);
  await session.tapAt(g.at(PAPER_RIGHT));
  await expectMark(session, 1);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("longPressDragMoves", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  const from = g.at(ON_SYMBOL);
  await session.touchDrag(from, { x: from.x + 80, y: from.y }, { holdMs: 700 });
  expect(await session.selection(), "still selected after lifting").toBe("1:1");
  expect(await session.rollMark(), "no turn").toBe(0);
  const started = Date.now();
  await expect
    .poll(async () => (await savedObjects(folder)).find((o) => o.text === SYMBOL.text)?.left, { timeout: SAVED_WITHIN_MS })
    .not.toBe(SYMBOL.left);
  expect(Date.now() - started, "saved within 5 s").toBeLessThanOrEqual(SAVED_WITHIN_MS);
  const objects = await savedObjects(folder);
  const symbol = objects.find((o) => o.text === SYMBOL.text);
  expect(Math.abs((symbol?.left ?? 0) - (SYMBOL.left + 80 / g.kx)), "±1 pt").toBeLessThanOrEqual(1);
  expect(Math.abs((symbol?.top ?? 0) - SYMBOL.top), "top unchanged ±1 pt").toBeLessThanOrEqual(1);
  expect(objects.find((o) => o.text === TEXT.text)?.left, "the text stays").toBeCloseTo(TEXT.left, 3);
  expect(session.networkRequests()).toEqual([]);
});

test("dragUnselectedDoesNothing", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  const from = g.at(ON_SYMBOL);
  await session.touchDrag(from, { x: from.x + 80, y: from.y + 40 });
  await sleep(300);
  expect(await session.selection()).toBeNull();
  expect(await session.rollMark(), "no turn").toBe(0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("deleteControl", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  const box = await session.selectionBox();
  if (!box) throw new Error("no selection box");
  // The delete control: 50 px right of and above the box's top right corner.
  await session.tapAt({ x: box.x + box.width + 50, y: box.y - 50 });
  await expect.poll(() => session.selection()).toBeNull();
  await expect.poll(async () => (await savedObjects(folder)).length, { timeout: SAVED_WITHIN_MS }).toBe(1);
  expect((await savedObjects(folder))[0].text).toBe(TEXT.text);
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

test("cloneControl", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  const box = await session.selectionBox();
  if (!box) throw new Error("no selection box");
  // The clone control: 50 px left of and above the box's top left corner.
  await session.tapAt({ x: box.x - 50, y: box.y - 50 });
  await expect.poll(async () => (await savedObjects(folder)).length, { timeout: SAVED_WITHIN_MS }).toBe(3);
  expect((await savedObjects(folder)).filter((o) => o.text === SYMBOL.text)).toHaveLength(2);
  expect(await session.selection(), "the clone is selected").toBe("1:1");
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

test("slowTapOnPaperTurns", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(PAPER_RIGHT), 700);
  await expectMark(session, 1);
  expect(await session.selection()).toBeNull();
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("rubberBandSelectsTwo", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.touchDrag(g.at(PAPER_TOP_LEFT), g.at({ x: 480, y: 460 }), { holdMs: 700 });
  expect(await session.selection()).toBe("1:2");
  expect(await session.rollMark(), "no turn").toBe(0);
  // The rectangle is gone once the finger lifted.
  expect(await session.page.locator("#sheetViewerWrapper .selectionBand").count()).toBe(0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("pedalTurnsAndDeselects", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selection()).toBe("1:1");
  await session.pressNext();
  expect(await session.rollMark()).toBe(1);
  expect(await session.selection()).toBeNull();
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

/** The `width`×`height` block of `img` at (`x`, `y`). */
function crop(img: Img, x: number, y: number, width: number, height: number): Img {
  const out: Img = { width, height, data: new Uint8Array(width * height * 4) };
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * img.width + x) * 4;
    out.data.set(img.data.subarray(from, from + width * 4), row * width * 4);
  }
  return out;
}

/** A mouse press from `from` to `to` (CSS px relative to `#sheetViewerWrapper`). */
async function mouseTap(session: SheetSession, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const box = await session.page.locator("#sheetViewerWrapper").boundingBox();
  if (!box) throw new Error("no sheet shown");
  const { mouse } = session.page;
  await mouse.move(box.x + from.x, box.y + from.y);
  await mouse.down();
  await mouse.move(box.x + to.x, box.y + to.y, { steps: 3 });
  await mouse.up();
}

test("mouseTapAcrossEditorEdgeTurnsOnce", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  expect(g.left, "room beside the page").toBeGreaterThan(10);
  // Down on the piece 3 px inside the page's right edge, up beside the page 3 px outside (within the tap slop): the
  // browser's click goes to the sheet, not to the editor.
  const y = g.at(PAPER_RIGHT).y;
  const inside = { x: g.left + g.displayed.width - 3, y };
  const beside = { x: g.left + g.displayed.width + 3, y };
  await mouseTap(session, inside, beside);
  await sleep(500);
  expect(await session.rollMark(), "exactly one turn").toBe(1);
  await session.pressPrev();
  await expectMark(session, 0);

  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selection()).toBe("1:1");
  await mouseTap(session, inside, beside);
  await sleep(500);
  expect(await session.selection(), "the tap deselected").toBeNull();
  expect(await session.rollMark(), "and did not turn").toBe(0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("pedalDuringDragThenTap", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  const from = g.at(ON_SYMBOL);
  await session.longPress(from);
  const original = await session.selectionBox();
  expect(original, "selected").not.toBeNull();
  await session.tapAt(g.at(PAPER_RIGHT));
  expect(await session.selection(), "deselected").toBeNull();

  // Long press, drag 80 px; the pedal turns while the finger is still down.
  await session.sheetTouch("touchStart", from);
  await sleep(700);
  for (let i = 1; i <= 8; i++) await session.sheetTouch("touchMove", { x: from.x + i * 10, y: from.y });
  // Chromium hands pointer moves over once per frame: the last one comes with the next.
  await expect.poll(async () => (await session.selectionBox())?.x, { message: "the mark follows the finger", timeout: 2000 }).toBeCloseTo((original?.x ?? 0) + 80, 0);
  await session.page.keyboard.press("ArrowRight");
  await expectMark(session, 1);
  expect(await session.selection(), "the pedal deselected").toBeNull();
  // Page 1's top half (with the mark) left the screen; the finger lifts there.
  await session.sheetTouch("touchEnd");
  await sleep(300);

  // The next tap turns.
  await session.tapAt({ x: g.left + g.displayed.width * 0.75, y: 300 });
  await expectMark(session, 2);
  await session.pressPrev();
  await session.pressPrev();
  await expectMark(session, 0);
  // The mark went back to its place.
  await session.longPress(from);
  expect(await session.selection()).toBe("1:1");
  const back = await session.selectionBox();
  expect(back?.x, "x as before").toBeCloseTo(original?.x ?? 0, 0);
  expect(back?.y, "y as before").toBeCloseTo(original?.y ?? 0, 0);
  await settle();
  expect(pdfUnchanged(folder), "nothing saved").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("closeWithinOneSecondSaves", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  // A dialog on closing would keep the window open ("Abbrechen"): the app must close without one.
  await session.stubMessageBox(2);
  const from = g.at(ON_SYMBOL);
  await session.touchDrag(from, { x: from.x + 80, y: from.y }, { holdMs: 700 });
  const movedAt = performance.now();
  await session.requestWindowClose();
  expect(performance.now() - movedAt, "closed within 1 s of the change").toBeLessThan(1000);
  expect(await session.waitForExit(30_000), "the app exits").toBe(true);
  const symbol = (await savedObjects(folder)).find((o) => o.text === SYMBOL.text);
  expect(Math.abs((symbol?.left ?? 0) - (SYMBOL.left + 80 / g.kx)), "the move is in the PDF, ±1 pt").toBeLessThanOrEqual(1);
  expect(session.networkRequests()).toEqual([]);
});

test("samePageTwiceSyncs", { timeout: 5 * 60_000 }, async () => {
  // Page 1 without its second quarter, then page 1 again: its top quarter (with the text) shows twice at the start.
  const order: PlayOrder = { version: 1, steps: [{ page: 1, holes: [[0.25, 0.5]] }, { page: 1, marks: [0] }] };
  const folder = newFolder(order);
  const session = await open(folder);
  const g = await geometryOf(session);
  const pieces = await session.pieces();
  const tops = pieces.filter((p) => p.page === 1 && p.src[0] === 0);
  expect(tops.length, "page 1's top quarter twice on screen").toBe(2);
  const [first, second] = tops;
  const height = Math.floor(first.src[1]) - 14;
  const width = Math.floor(g.displayed.width) - 2;
  const x = Math.ceil(g.left) + 1;
  // Below the app bar's shadow and one row off the seams.
  const region = (img: Img, piece: (typeof tops)[number]) => crop(img, x, Math.ceil(piece.screen) + 10, width, height);
  const before = await session.captureScreen();
  expect(diffRatio(region(before, first), region(before, second)).ratio, "both pieces alike before").toBeLessThanOrEqual(0.002);

  const from = g.at(ON_TEXT, first.screen);
  await session.touchDrag(from, { x: from.x + 80, y: from.y }, { holdMs: 700 });
  expect(await session.selection()).toBe("1:1");
  // Deselect (the border would differ), on empty paper of the middle piece.
  await session.tapAt(g.at(PAPER_RIGHT, pieces[1].screen - pieces[1].src[0]));
  expect(await session.selection()).toBeNull();
  expect(await session.rollMark(), "no turn").toBe(0);

  await expect
    .poll(async () => {
      const after = await session.captureScreen();
      return diffRatio(region(after, first), region(after, second)).ratio;
    }, { timeout: 5000 })
    .toBeLessThanOrEqual(0.002);
  const after = await session.captureScreen();
  expect(diffRatio(region(before, second), region(after, second)).ratio, "the other piece shows the move").toBeGreaterThan(0.001);
  await expect
    .poll(async () => (await savedObjects(folder)).find((o) => o.text === TEXT.text)?.left, { timeout: SAVED_WITHIN_MS })
    .not.toBe(TEXT.left);
  const text = (await savedObjects(folder)).find((o) => o.text === TEXT.text);
  expect(Math.abs((text?.left ?? 0) - (TEXT.left + 80 / g.kx)), "saved once on page 1, moved ±1 pt").toBeLessThanOrEqual(1);
  expect(await savedObjects(folder), "page 1 keeps both marks").toHaveLength(2);
  expect(session.networkRequests()).toEqual([]);
});

test("leaveWithinTwoSecondsSaves", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  const from = g.at(ON_SYMBOL);
  await session.touchDrag(from, { x: from.x + 80, y: from.y }, { holdMs: 700 });
  const moved = Date.now();
  await session.leaveSheet();
  expect(Date.now() - moved, "left before the autosave").toBeLessThan(2000);
  await expect
    .poll(async () => (await savedObjects(folder)).find((o) => o.text === SYMBOL.text)?.left, { timeout: 10_000 })
    .not.toBe(SYMBOL.left);
  const symbol = (await savedObjects(folder)).find((o) => o.text === SYMBOL.text);
  expect(Math.abs((symbol?.left ?? 0) - (SYMBOL.left + 80 / g.kx)), "moved ±1 pt").toBeLessThanOrEqual(1);
  expect(session.networkRequests()).toEqual([]);
});

test("openAndTouchWithoutChangeWritesNothing", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.tapAt(g.at(PAPER_RIGHT));
  await expectMark(session, 1);
  await session.pressPrev();
  expect(await session.rollMark()).toBe(0);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selection()).toBe("1:1");
  await session.tapAt(g.at(PAPER_RIGHT));
  expect(await session.selection()).toBeNull();
  await session.touchDrag(g.at(PAPER_TOP_LEFT), g.at({ x: 480, y: 460 }), { holdMs: 700 });
  expect(await session.selection()).toBe("1:2");
  await session.pressNext();
  expect(await session.selection()).toBeNull();
  await session.pressPrev();
  await session.longPress(g.at(ON_TEXT));
  expect(await session.selection()).toBe("1:1");
  await session.tapAt(g.at(PAPER_RIGHT));
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged after touching").toBe(true);
  await session.leaveSheet();
  await sleep(1000);
  expect(pdfUnchanged(folder), "PDF unchanged after leaving").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("rollEndTapTurns", { timeout: 5 * 60_000 }, async () => {
  // The roll ends at the middle of page 2; at its last mark the screen places 0.5–0.75 H are white past the end.
  const order: PlayOrder = { version: 1, steps: [{ page: 1, marks: [0.75] }, { page: 2, holes: [[0.5, 1]] }] };
  const folder = newFolder(order);
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.pressNext();
  expect(await session.rollMark()).toBe(1);
  const blank = await session.page.evaluate(() => {
    const el = document.querySelector<HTMLElement>("#sheetViewerWrapper .rollEnd");
    return el ? { top: parseFloat(el.style.top), height: parseFloat(el.style.height) } : null;
  });
  if (!blank) throw new Error("no white past the roll end");
  const at = { x: g.left + 100, y: blank.top + blank.height / 2 };
  await session.longPress(at);
  await sleep(300);
  expect(await session.selection(), "a long press past the roll end selects nothing").toBeNull();
  // Whether the browser makes a click of a long touch there is its own matter: back to the last mark if it did.
  if ((await session.rollMark()) === 0) await session.pressNext();
  await session.tapAt(at);
  await expectMark(session, 0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

/** The heavy sheet of sheetLoading.visual.ts (drawing it takes seconds) with SYMBOL on page 1. */
async function heavyMarkedPdf(): Promise<Uint8Array> {
  const folder = newWorkFolder();
  const file = path.join(folder, "heavy.pdf");
  fs.writeFileSync(file, await heavyPdf());
  const saved = await saveMarkupToFile({
    path: file,
    pages: [
      {
        page: 1,
        payload: { version: 1, width: PAGE.width, height: PAGE.height, fabric: { version: "7.4.0", objects: [SYMBOL] } },
        pngBase64: Buffer.from(makePng(100, 100)).toString("base64"),
      },
    ],
  });
  expect(saved).toEqual({ status: "pdf" });
  return new Uint8Array(fs.readFileSync(file));
}

test("notDrawnPieceTapTurns", { timeout: 10 * 60_000 }, async () => {
  const bytes = await heavyMarkedPdf();
  const folder = newFolder(undefined, bytes);
  const launched = await launchApp(app, folder);
  cleanups.push(() => launched.close());
  const { page } = launched;
  await page.waitForFunction(() => document.documentElement.dataset.migrationGate === "passed", undefined, { timeout: 30_000 });
  await launched.showSheet(pdfOf(folder));
  await page.waitForSelector('#sheetViewerWrapper canvas[data-page="1"][data-rendered]', { timeout: 120_000 });
  const state = () =>
    page.evaluate(() => {
      const wrapper = document.querySelector<HTMLElement>("#sheetViewerWrapper");
      return {
        mark: Number(wrapper?.dataset.rollMark),
        selection: wrapper?.dataset.selection ?? null,
        loaded: wrapper?.dataset.sheetLoaded === "true",
      };
    });
  const sizes = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#sheetViewerWrapper canvas[data-page="1"]');
    const wrapper = document.querySelector<HTMLElement>("#sheetViewerWrapper");
    return { width: parseFloat(canvas?.style.width ?? "0"), height: parseFloat(canvas?.style.height ?? "0"), wrapper: wrapper?.clientWidth ?? 0 };
  });
  const left = (sizes.wrapper - sizes.width) / 2;
  const onSymbol = { x: left + (SYMBOL.left * Math.trunc(sizes.width)) / PAGE.width, y: (SYMBOL.top * Math.trunc(sizes.height)) / PAGE.height };

  // While the sheet loads, page 1 is drawn with its mark: a long press there selects nothing (editing waits).
  expect((await state()).loaded, "still loading").toBe(false);
  await launched.sheetTouch("touchStart", onSymbol);
  await sleep(700);
  await launched.sheetTouch("touchEnd");
  await sleep(200);
  const afterPress = await state();
  expect(afterPress.selection, "no selection while loading").toBeNull();
  // The release counts as a tap (right half): it turns.
  expect(afterPress.mark, "the slow tap turned").toBe(1);

  // Far ahead, where no page is drawn yet: white pieces without editors.
  await page.evaluate(() => {
    for (let i = 0; i < 50; i++) window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
  });
  const ahead = await page.evaluate(() => {
    const wrapper = document.querySelector<HTMLElement>("#sheetViewerWrapper");
    const shown = [...document.querySelectorAll<HTMLElement>("#sheetViewerWrapper [data-piece]")].map((el) =>
      Number(el.dataset.pageWrapper ?? el.dataset.copyOf),
    );
    return {
      mark: Number(wrapper?.dataset.rollMark),
      shown,
      drawn: shown.filter((p) => document.querySelector(`#sheetViewerWrapper canvas[data-page="${p}"][data-rendered]`)),
      editors: document.querySelectorAll("#sheetViewerWrapper > .pieceEditors > .pieceEditor").length,
    };
  });
  expect(ahead.mark).toBe(51);
  expect(ahead.drawn, `pages ${ahead.shown.join(", ")} not drawn yet`).toEqual([]);
  expect(ahead.editors, "no editors on white pieces").toBe(0);
  const right = { x: left + sizes.width * 0.75, y: sizes.height * 0.3 };
  await launched.sheetTouch("touchStart", right);
  await sleep(700);
  await launched.sheetTouch("touchEnd");
  await sleep(200);
  expect((await state()).selection, "a long press on a white piece selects nothing").toBeNull();
  const before = (await state()).mark;
  await launched.sheetTouch("touchStart", right);
  await launched.sheetTouch("touchEnd");
  await expect.poll(async () => (await state()).mark, { timeout: 5000 }).toBe(before + 1);
  expect((await state()).loaded, "the tap came while the sheet was still loading").toBe(false);
  expect(pdfUnchanged(folder, bytes), "PDF unchanged").toBe(true);
  await launched.refreshRequests();
  expect(launched.networkRequests()).toEqual([]);
});

// --- Zoom without a pen (spec „Zoom“): two fingers, Ctrl+wheel, the wheel pans only zoomed, turning keeps it ---

/** More than the wait before the sharp render (200 ms) plus the render itself. */
const SHARP_WAIT_MS = 800;

/**
 * Where a point of page 1 (PDF points) lies on the screen at `view` (CSS px relative to `#sheetViewerWrapper`): the
 * view's frame is the band of the widest page on screen, which here is page 1 at the page's left edge.
 */
function zoomedAt(g: Awaited<ReturnType<typeof geometryOf>>, view: { zoom: number; x: number; y: number }, p: { x: number; y: number }) {
  return { x: g.left + view.x + view.zoom * p.x * g.kx, y: view.y + view.zoom * p.y * g.ky };
}

/** Every piece's sharp picture shows `zoom` sharply and has the screen's resolution (as editZoom.visual.ts checks). */
async function expectSharp(session: SheetSession, zoom: number): Promise<void> {
  const { devicePixelRatio } = await session.appZoom();
  await expect
    .poll(async () => (await session.sheetPictures()).map((p) => p.zoom), { timeout: 5000 })
    .toEqual(expect.arrayContaining([zoom]));
  const pictures = await session.sheetPictures();
  expect(pictures.length, "a picture per drawn piece").toBeGreaterThan(0);
  for (const picture of pictures) {
    expect(picture.zoom, "zoom of the sharp picture").toBe(zoom);
    expect(picture.width, "picture width").toBe(Math.round(picture.cssWidth * devicePixelRatio));
    expect(picture.height, "picture height").toBe(Math.round(picture.cssHeight * devicePixelRatio));
  }
}

/** The middle of the screen band (the page), in CSS px relative to `#sheetViewerWrapper`. */
const bandCentre = (g: Awaited<ReturnType<typeof geometryOf>>) => ({ x: g.left + g.displayed.width / 2, y: g.displayed.height / 2 });

test("pinchZoomsWithoutPen", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.sheetPinch(bandCentre(g), 100, 300);
  const view = await session.sheetView();
  expect(view.zoom, "data-sheet-zoom").toBeCloseTo(3, 2);
  expect(Number(await session.page.evaluate(() => document.querySelector<HTMLElement>("#sheetViewerWrapper")?.dataset.sheetZoom)))
    .toBeCloseTo(3, 2);
  await sleep(SHARP_WAIT_MS);
  await expectSharp(session, view.zoom);
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(await session.selection(), "no selection").toBeNull();
  expect(await session.zoomFitShown(), "„ganze Seite“ in the app bar").toBe(true);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("turnKeepsZoom", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.sheetPinch(bandCentre(g), 100, 300);
  const view = await session.sheetView();
  expect(view.zoom).toBeGreaterThan(2.9);
  await session.pressNext();
  expect(await session.rollMark()).toBe(1);
  expect(await session.sheetView(), "the pedal keeps the view").toEqual(view);
  await sleep(SHARP_WAIT_MS);
  await expectSharp(session, view.zoom);
  // A tap turns by the window half, also zoomed: the right half forward, the left half back.
  const width = await session.page.evaluate(() => window.innerWidth);
  const box = await session.page.locator("#sheetViewerWrapper").boundingBox();
  const x = (share: number) => width * share - (box?.x ?? 0);
  await session.tapAt({ x: x(0.8), y: 400 });
  await expectMark(session, 2);
  expect(await session.sheetView(), "a tap keeps the view").toEqual(view);
  await session.tapAt({ x: x(0.2), y: 400 });
  await expectMark(session, 1);
  expect(await session.sheetView()).toEqual(view);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("zoomFitResets", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  expect(await session.zoomFitShown(), "no button at 1x").toBe(false);
  await session.sheetPinch(bandCentre(g), 100, 300);
  expect(await session.zoomFitShown(), "button zoomed").toBe(true);
  await session.zoomFit();
  await expect.poll(() => session.sheetView()).toEqual({ zoom: 1, x: 0, y: 0 });
  expect(await session.zoomFitShown(), "button after the reset").toBe(false);
  expect(await session.sheetPictures(), "no sharp pictures at 1x").toEqual([]);
  expect(await session.rollMark(), "no turn").toBe(0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("ctrlWheelZooms", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  const before = await session.appZoom();
  const at = zoomedAt(g, { zoom: 1, x: 0, y: 0 }, ON_SYMBOL);
  await session.sheetWheel(at, { deltaY: -400, ctrl: true });
  const view = await session.sheetView();
  expect(view.zoom, "zoomed").toBeGreaterThan(1);
  expect(await session.appZoom(), "the app does not zoom").toEqual(before);
  // The point under the pointer stays where it was.
  const after = zoomedAt(g, view, ON_SYMBOL);
  expect(Math.abs(after.x - at.x), "x under the pointer").toBeLessThanOrEqual(1);
  expect(Math.abs(after.y - at.y), "y under the pointer").toBeLessThanOrEqual(1);
  await sleep(SHARP_WAIT_MS);
  await expectSharp(session, view.zoom);
  expect(await session.rollMark(), "no turn").toBe(0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("plainWheelPansOnlyWhenZoomed", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  const centre = bandCentre(g);
  await session.sheetWheel(centre, { deltaY: 120 });
  await session.sheetWheel(centre, { deltaY: 120, shift: true });
  await sleep(300);
  expect(await session.sheetView(), "not zoomed: the wheel does nothing").toEqual({ zoom: 1, x: 0, y: 0 });
  expect(await session.rollMark(), "no turn").toBe(0);

  await session.sheetWheel(centre, { deltaY: -400, ctrl: true });
  const zoomed = await session.sheetView();
  expect(zoomed.zoom).toBeGreaterThan(1);
  await session.sheetWheel(centre, { deltaY: 120 });
  await expect.poll(() => session.sheetView()).toEqual({ ...zoomed, y: zoomed.y - 120 });
  await session.sheetWheel(centre, { deltaY: 100, shift: true });
  await expect.poll(() => session.sheetView()).toEqual({ ...zoomed, x: zoomed.x - 100, y: zoomed.y - 120 });
  expect(await session.rollMark(), "no turn").toBe(0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("longPressWhileZoomedHitsMarkUnderFinger", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  const unzoomed = await session.selectionBox();
  if (!unzoomed) throw new Error("no selection at 1x");
  await session.tapAt(g.at(PAPER_RIGHT));
  expect(await session.selection(), "deselected").toBeNull();

  // Around the symbol: it stays on the screen, under the pinch's middle.
  await session.sheetPinch(g.at(ON_SYMBOL), 100, 300);
  const view = await session.sheetView();
  expect(view.zoom).toBeGreaterThan(2.9);
  const symbol = zoomedAt(g, view, ON_SYMBOL);
  await session.longPress(symbol);
  expect(await session.selection(), "the symbol under the finger").toBe("1:1");
  const box = await session.selectionBox();
  if (!box) throw new Error("no selection box zoomed");
  expect(box.x < symbol.x && symbol.x < box.x + box.width && box.y < symbol.y && symbol.y < box.y + box.height, "box around the finger").toBe(true);
  // The glyph's box lies around its ink, not centred on the symbol's point: zoomed, that offset grows with the zoom.
  const at1x = g.at(ON_SYMBOL);
  const offset1x = { x: unzoomed.x + unzoomed.width / 2 - at1x.x, y: unzoomed.y + unzoomed.height / 2 - at1x.y };
  expect(Math.abs(box.x + box.width / 2 - symbol.x - view.zoom * offset1x.x), "where the glyph is (x)").toBeLessThanOrEqual(3);
  expect(Math.abs(box.y + box.height / 2 - symbol.y - view.zoom * offset1x.y), "where the glyph is (y)").toBeLessThanOrEqual(3);
  // The box is drawn with the zoom (its padding stays in screen px).
  expect(box.width, "zoomed box").toBeGreaterThan(2 * unzoomed.width);
  expect(await session.rollMark(), "no turn").toBe(0);
  // Paper below the selection, on the screen.
  await session.tapAt({ x: symbol.x, y: box.y + box.height + 60 });
  expect(await session.selection(), "deselected").toBeNull();
  expect(await session.rollMark(), "no turn").toBe(0);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("resizeWhileSelectedAndZoomed", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  // Around the symbol: it stays on the screen, under the pinch's middle.
  await session.sheetPinch(g.at(ON_SYMBOL), 100, 300);
  const view = await session.sheetView();
  expect(view.zoom).toBeGreaterThan(2.9);
  await session.longPress(zoomedAt(g, view, ON_SYMBOL));
  expect(await session.selection()).toBe("1:1");

  await session.resizeContent(1000, 1300);
  expect(await session.selection(), "selection gone").toBeNull();
  expect(await session.sheetView(), "zoom reset").toEqual({ zoom: 1, x: 0, y: 0 });
  expect(await session.zoomFitShown(), "no „ganze Seite“").toBe(false);
  expect(await session.sheetPictures(), "no sharp pictures").toEqual([]);
  // The mark is where it was.
  const resized = await geometryOf(session);
  await session.longPress(resized.at(ON_SYMBOL));
  expect(await session.selection(), "the symbol where it was").toBe("1:1");
  await session.tapAt(resized.at(PAPER_RIGHT));
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged, nothing saved without a change").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});
