import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeAll, expect, test } from "vitest";
import { saveMarkupToFile } from "../../src/pdfMarkup/markupFile";
import { readMarkup } from "../../src/pdfMarkup/readMarkup";
import type { PlayOrder } from "../../src/playOrder";
import { isWhiteout } from "../../src/markup/whiteout";
import { makeEncryptedPdf, makePdf, makePng } from "../pdfMarkup/fixtures";
import { repoRoot } from "./corpus";
import { type AppUnderTest, currentApp, launchApp, openSheet, type SheetSession } from "./electronDriver";
import { heavyPdf } from "./heavyPdf";
import { diffRatio, type Img, markupMask } from "./imageCompare";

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
 * The pen and inserting in the title bar (spec „Stift“, „Symbole und Text“): a finger draws on the piece where it
 * began and the stroke is saved whole on that page, a tap does not turn but the pedal does (also during a stroke, which
 * stays); a symbol or text is placed by a tap with its centre there, also after a turn or a jump, never on the strip;
 * the edit control changes a text (also when a resize laid the pieces out anew while its dialog was open); the arrows
 * typed in the text or symbol dialog turn nothing; a blocked PDF says why on ✏ ♪ T, and its readable marks show but
 * cannot be selected; the overview turns them off, the pen hides the overview's, the favorite's and the set list's
 * buttons.
 * Dragging a mark across the piece's edge (spec „Über die Teilgrenze ziehen“): off its piece a ghost follows the
 * finger; dropped on another page it moves there (both pages saved, the same size on the screen also between pages of
 * different sizes, a multi-selection as a whole, zoomed too), on another piece of the same page it moves within the
 * page, on the strip or beside the pages and with the pedal it goes back and nothing is saved.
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

// --- The pen and inserting in the title bar (spec „Stift“, „Symbole und Text“, „Wann Bearbeiten gesperrt ist“) ---

/** The centre of a saved object in its page's points (its origin may be its centre or its top left corner). */
function centreOf(o: Saved): { x: number; y: number } {
  const w = Number(o.width ?? 0) * Number(o.scaleX ?? 1);
  const h = Number(o.height ?? 0) * Number(o.scaleY ?? 1);
  return { x: o.originX === "left" ? o.left + w / 2 : o.left, y: o.originY === "top" ? o.top + h / 2 : o.top };
}

/** The bounds of a saved path in its page's points: its box around its centre (`centreOf`). */
function boundsOf(o: Saved): { left: number; top: number; right: number; bottom: number } {
  const c = centreOf(o);
  const w = Number(o.width ?? 0) * Number(o.scaleX ?? 1);
  const h = Number(o.height ?? 0) * Number(o.scaleY ?? 1);
  return { left: c.x - w / 2, top: c.y - h / 2, right: c.x + w / 2, bottom: c.y + h / 2 };
}

const isPath = (o: Saved) => /path/i.test(String(o.type ?? ""));

/** Where page `pageNumber`'s piece lies on the screen now: its piece, and a page point (PDF points) on the screen. */
async function pieceOf(session: SheetSession, pageNumber: number, which: "first" | "last" = "first") {
  const g = await geometryOf(session);
  const all = (await session.pieces()).filter((p) => p.page === pageNumber);
  const piece = which === "first" ? all[0] : all[all.length - 1];
  if (!piece) throw new Error(`no piece of page ${pageNumber} on screen`);
  const origin = piece.screen - piece.src[0];
  return { piece, g, at: (p: { x: number; y: number }) => g.at(p, origin), toPage: (s: { x: number; y: number }) => ({ x: (s.x - g.left) / g.kx, y: (s.y - origin) / g.ky }) };
}

/** One finger draws through `points` (CSS px relative to `#sheetViewerWrapper`), a few moves between each. */
async function fingerStroke(session: SheetSession, points: { x: number; y: number }[]): Promise<void> {
  const [first, ...rest] = points;
  await session.sheetTouch("touchStart", first);
  let last = first;
  for (const p of rest) {
    for (let i = 1; i <= 6; i++) await session.sheetTouch("touchMove", { x: last.x + ((p.x - last.x) * i) / 6, y: last.y + ((p.y - last.y) * i) / 6 });
    last = p;
  }
  await session.sheetTouch("touchEnd");
}

const penIsOn = async (session: SheetSession) => (await session.page.getByTestId("pen-toggle").locator(".mdi-close").count()) > 0;
const placing = (session: SheetSession) =>
  session.page.evaluate(() => document.querySelector<HTMLElement>("#sheetViewerWrapper")?.dataset.placing === "true");

/** ♪ in the title bar, the first symbol of the dialog; then the symbol waits to be placed. */
async function chooseSymbol(session: SheetSession): Promise<string> {
  await session.page.getByTestId("insert-icon").click();
  const dialog = session.page.locator(".v-overlay--active .v-card").filter({ hasText: "Add Symbol" });
  await dialog.waitFor({ state: "visible" });
  const icon = dialog.locator(".music-icon").first();
  const code = (await icon.getAttribute("data-icon-code")) ?? "";
  await icon.click();
  await dialog.waitFor({ state: "detached" });
  await session.page.waitForSelector(".v-overlay__scrim", { state: "detached" });
  await expect.poll(() => placing(session)).toBe(true);
  expect(await session.page.getByTestId("place-hint").textContent(), "the hint").toBe("Tippe auf die Stelle");
  return code;
}

test("penDrawsOnPiece", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  await session.pressNext();
  expect(await session.rollMark()).toBe(1);
  // Mark 1: page 2's top half above the strip, page 1's bottom half below it.
  const p2 = await pieceOf(session, 2);
  await session.toggleEdit();
  expect(await penIsOn(session), "the pen is on").toBe(true);
  const from = p2.at({ x: 100, y: 80 });
  const to = p2.at({ x: 300, y: 200 });
  await fingerStroke(session, [from, to]);
  await sleep(300);
  expect(await session.rollMark(), "drawing does not turn").toBe(1);
  // A tap with the pen on does not turn either (beside the pages as well).
  await session.tapAt({ x: p2.g.left + p2.g.displayed.width * 0.9, y: 40 });
  await session.tapAt({ x: p2.g.left / 2, y: 300 });
  await sleep(500);
  expect(await session.rollMark(), "a tap does not turn").toBe(1);
  await session.pressNext();
  expect(await session.rollMark(), "the pedal turns").toBe(2);
  await expect.poll(async () => (await savedObjects(folder, 2)).filter(isPath).length, { timeout: SAVED_WITHIN_MS }).toBeGreaterThan(0);
  const stroke = (await savedObjects(folder, 2)).filter(isPath).map(boundsOf).find((b) => b.right - b.left > 100);
  if (!stroke) throw new Error("no stroke saved on page 2");
  const a = p2.toPage(from);
  const b = p2.toPage(to);
  expect(Math.abs(stroke.left - a.x), `left ${stroke.left} vs ${a.x}`).toBeLessThanOrEqual(5);
  expect(Math.abs(stroke.right - b.x), `right ${stroke.right} vs ${b.x}`).toBeLessThanOrEqual(5);
  expect(Math.abs(stroke.top - a.y), `top ${stroke.top} vs ${a.y}`).toBeLessThanOrEqual(5);
  expect(Math.abs(stroke.bottom - b.y), `bottom ${stroke.bottom} vs ${b.y}`).toBeLessThanOrEqual(5);
  expect(await savedObjects(folder, 1), "page 1 keeps its marks").toHaveLength(2);
  expect(session.networkRequests()).toEqual([]);
});

test("strokePastPieceKeptWhole", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  await session.pressNext();
  const p2 = await pieceOf(session, 2);
  await session.toggleEdit();
  // From page 2's top piece down across the strip into page 1's piece below it.
  const from = { x: p2.g.left + 200, y: p2.piece.screen + 100 };
  const to = { x: p2.g.left + 260, y: p2.piece.screen + (p2.piece.src[1] - p2.piece.src[0]) + 200 };
  await fingerStroke(session, [from, to]);
  await expect.poll(async () => (await savedObjects(folder, 2)).filter(isPath).length, { timeout: SAVED_WITHIN_MS }).toBe(1);
  const [stroke] = (await savedObjects(folder, 2)).filter(isPath).map(boundsOf);
  // The saved path reaches past the piece's bottom (only its picture was cut there).
  const pieceBottom = p2.piece.src[1] / p2.g.ky;
  expect(stroke.bottom, `bottom ${stroke.bottom} past the piece's bottom ${pieceBottom}`).toBeGreaterThan(pieceBottom + 150 / p2.g.ky);
  expect(Math.abs(stroke.bottom - p2.toPage(to).y), "to where the finger went").toBeLessThanOrEqual(5);
  expect(await savedObjects(folder, 1), "page 1 keeps its marks only").toHaveLength(2);
  expect(session.networkRequests()).toEqual([]);
});

test("pedalDuringStrokeKeepsIt", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.toggleEdit();
  const from = g.at({ x: 100, y: 600 });
  await session.sheetTouch("touchStart", from);
  for (let i = 1; i <= 8; i++) await session.sheetTouch("touchMove", { x: from.x + i * 20, y: from.y });
  await sleep(200);
  await session.page.keyboard.press("ArrowRight");
  await expectMark(session, 1);
  // The finger goes on after the turn: nothing more is drawn.
  for (let i = 9; i <= 14; i++) await session.sheetTouch("touchMove", { x: from.x + i * 20, y: from.y });
  await session.sheetTouch("touchEnd");
  await expect.poll(async () => (await savedObjects(folder, 1)).filter(isPath).length, { timeout: SAVED_WITHIN_MS }).toBe(1);
  const [stroke] = (await savedObjects(folder, 1)).filter(isPath).map(boundsOf);
  expect(Math.abs(stroke.left - 100), `left ${stroke.left}`).toBeLessThanOrEqual(5);
  expect(Math.abs(stroke.right - (100 + 160 / g.kx)), `ends where the pedal came: ${stroke.right}`).toBeLessThanOrEqual(5);
  expect(await savedObjects(folder, 1), "the stroke beside page 1's marks").toHaveLength(3);
  expect(await session.rollMark(), "one turn").toBe(1);
  expect(session.networkRequests()).toEqual([]);
});

test("insertSymbolOnTwoPages", { timeout: 5 * 60_000 }, async () => {
  // Page 1, page 2, then back to page 1's bottom half (a jump).
  const order: PlayOrder = { version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] }, { page: 1, holes: [[0, 0.5]], marks: [0.5] }] };
  const folder = newFolder(order);
  const session = await open(folder);
  await session.pressNext();
  expect(await session.rollMark()).toBe(1);
  // Page 2's top piece.
  const p2 = await pieceOf(session, 2);
  expect(p2.piece.src[0], "page 2 from its top").toBe(0);
  const code = await chooseSymbol(session);
  const tap2 = p2.at({ x: 200, y: 150 });
  await session.tapAt(tap2);
  await expect.poll(() => placing(session)).toBe(false);
  expect(await session.rollMark(), "the tap does not turn").toBe(1);

  // To the jump back (the roll's end is then on the screen): page 1's bottom half below page 2's.
  for (let i = 0; i < 2; i++) await session.pressNext();
  expect(await session.rollMark()).toBe(3);
  const p1 = await pieceOf(session, 1);
  expect(p1.piece.src[0], "page 1's bottom half").toBeGreaterThan(0);
  await chooseSymbol(session);
  const tap1 = { x: p1.g.left + 400 * p1.g.kx, y: p1.piece.screen + 60 };
  await session.tapAt(tap1);
  await expect.poll(() => placing(session)).toBe(false);
  expect(await session.rollMark(), "the tap does not turn").toBe(3);

  await expect.poll(async () => (await savedObjects(folder, 2)).length, { timeout: SAVED_WITHIN_MS }).toBe(1);
  await expect.poll(async () => (await savedObjects(folder, 1)).length, { timeout: SAVED_WITHIN_MS }).toBe(3);
  const [onPage2] = await savedObjects(folder, 2);
  expect(onPage2.text, "the symbol on page 2").toBe(code);
  const want2 = p2.toPage(tap2);
  expect(Math.abs(centreOf(onPage2).x - want2.x), "x ±1 pt").toBeLessThanOrEqual(1);
  expect(Math.abs(centreOf(onPage2).y - want2.y), "y ±1 pt").toBeLessThanOrEqual(1);
  // The new symbol comes last (the dialog's first symbol may be the ♮ page 1 holds already).
  const onPage1 = (await savedObjects(folder, 1))[2];
  expect(onPage1.text, "the symbol on page 1").toBe(code);
  const want1 = p1.toPage(tap1);
  expect(want1.y, "in page 1's bottom half").toBeGreaterThan(PAGE.height / 2);
  expect(Math.abs(centreOf(onPage1).x - want1.x), "x ±1 pt").toBeLessThanOrEqual(1);
  expect(Math.abs(centreOf(onPage1).y - want1.y), "y ±1 pt").toBeLessThanOrEqual(1);
  expect(session.networkRequests()).toEqual([]);
});

test("tapOnStripPlacesNothing", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.pressNext();
  const strip = await session.page.evaluate(() => {
    const el = document.querySelector<HTMLElement>("#sheetViewerWrapper .rollStrip");
    return el ? parseFloat(el.style.top) : null;
  });
  if (strip === null) throw new Error("no strip");
  await chooseSymbol(session);
  await session.tapAt({ x: g.left + 200, y: strip + 2.5 });
  await sleep(500);
  expect(await placing(session), "the strip places nothing").toBe(true);
  // Beside the page neither.
  await session.tapAt({ x: g.left / 2, y: strip + 100 });
  await sleep(500);
  expect(await placing(session), "beside the page places nothing").toBe(true);
  expect(await session.rollMark(), "no turn").toBe(1);
  await session.page.getByTestId("place-cancel").click();
  await expect.poll(() => placing(session)).toBe(false);
  expect(await session.page.getByTestId("place-hint").count(), "the hint is gone").toBe(0);
  // Then a tap turns again.
  await session.tapAt(g.at(PAPER_RIGHT, 0));
  await expectMark(session, 2);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("placingStaysAcrossTurn", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  await session.page.getByTestId("insert-text").click();
  const dialog = session.page.locator(".v-overlay--active .v-card").filter({ hasText: "Add Text" });
  await dialog.waitFor({ state: "visible" });
  await dialog.locator("input").fill("Hallo");
  await dialog.getByRole("button", { name: "Ok" }).click();
  await dialog.waitFor({ state: "detached" });
  await session.page.waitForSelector(".v-overlay__scrim", { state: "detached" });
  await expect.poll(() => placing(session)).toBe(true);
  await session.pressNext();
  expect(await session.rollMark(), "the pedal turns while placing").toBe(1);
  expect(await placing(session), "and the text still waits").toBe(true);
  const p2 = await pieceOf(session, 2);
  const at = p2.at({ x: 300, y: 200 });
  await session.tapAt(at);
  await expect.poll(() => placing(session)).toBe(false);
  expect(await session.rollMark(), "the placing tap does not turn").toBe(1);
  await expect.poll(async () => (await savedObjects(folder, 2)).map((o) => o.text), { timeout: SAVED_WITHIN_MS }).toEqual(["Hallo"]);
  const [text] = await savedObjects(folder, 2);
  const want = p2.toPage(at);
  expect(Math.abs(centreOf(text).x - want.x), "x ±1 pt").toBeLessThanOrEqual(1);
  expect(Math.abs(centreOf(text).y - want.y), "y ±1 pt").toBeLessThanOrEqual(1);
  expect(session.networkRequests()).toEqual([]);
});

test("editText", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_TEXT));
  expect(await session.selection()).toBe("1:1");
  const box = await session.selectionBox();
  if (!box) throw new Error("no selection box");
  // The edit control: 50 px above the middle of the box's top edge.
  await session.tapAt({ x: box.x + box.width / 2, y: box.y - 50 });
  await expect.poll(() => session.textDialogShown()).toBe(true);
  const dialog = session.page.locator(".v-overlay--active .v-card").filter({ hasText: "Add Text" });
  expect(await dialog.locator("input").inputValue(), "the dialog shows the text").toBe(TEXT.text);
  await dialog.locator("input").fill("Geändert");
  await dialog.getByRole("button", { name: "Ok" }).click();
  await dialog.waitFor({ state: "detached" });
  await expect
    .poll(async () => (await savedObjects(folder)).map((o) => o.text).sort(), { timeout: SAVED_WITHIN_MS })
    .toEqual(["Geändert", SYMBOL.text].sort());
  const text = (await savedObjects(folder)).find((o) => o.text === "Geändert");
  expect(text?.left, "where it was").toBeCloseTo(TEXT.left, 3);
  expect(text?.top, "where it was").toBeCloseTo(TEXT.top, 3);
  expect(await placing(session), "nothing waits to be placed").toBe(false);
  expect(await textEditPath(session), "through the shown editor").toBe("live");
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

/** How the last Ok of the text dialog took its change (`data-text-edit`: live, recorded or lost). */
const textEditPath = (session: SheetSession) =>
  session.page.evaluate(() => document.querySelector<HTMLElement>("#sheetViewerWrapper")?.dataset.textEdit ?? null);

test("blockedPdfShowsReason", { timeout: 5 * 60_000 }, async () => {
  const bytes = makeEncryptedPdf();
  const folder = newFolder(undefined, bytes);
  const session = await open(folder);
  expect(await session.writeBlockText(), "the dialog on open").not.toBeNull();
  await session.confirmWriteBlock();
  const reason = "Die PDF ist verschlüsselt. Bitte den Kennwortschutz entfernen.";
  for (const id of ["pen-toggle", "insert-icon", "insert-text"]) {
    const button = session.page.getByTestId(id);
    expect(await button.evaluate((el) => el.classList.contains("blocked")), `${id} looks off`).toBe(true);
    await button.click();
    await expect.poll(() => session.snackbarText(), { message: `${id} says why` }).toBe(reason);
    await session.dismissSnackbar();
  }
  expect(await penIsOn(session), "the pen stays off").toBe(false);
  expect(await placing(session), "nothing waits to be placed").toBe(false);
  expect(await session.textDialogShown(), "no text dialog").toBe(false);
  expect(await session.editButtonEnabled(), "the pen counts as off").toBe(false);
  // A long press selects nothing.
  const g = await geometryOf(session);
  await session.longPress(g.at({ x: 300, y: 300 }));
  expect(await session.selection()).toBeNull();
  await settle();
  expect(pdfUnchanged(folder, bytes), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("overviewHidesEditing", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const { page } = session;
  const bar = page.locator("header.v-app-bar");
  const enabled = (id: string) => page.getByTestId(id).isEnabled();
  // The overview: ✏ ♪ T off.
  await page.getByTestId("play-order-button").click();
  await page.getByTestId("po-roll").waitFor({ state: "visible" });
  for (const id of ["pen-toggle", "insert-icon", "insert-text"]) expect(await enabled(id), `${id} in the overview`).toBe(false);
  const cancel = await page.getByTestId("po-cancel").boundingBox();
  if (!cancel) throw new Error("no Abbrechen");
  await session.touchAt("touchStart", [{ x: cancel.x + cancel.width / 2, y: cancel.y + cancel.height / 2, id: 1 }]);
  await session.touchAt("touchEnd", []);
  await page.getByTestId("po-roll").waitFor({ state: "detached" });
  for (const id of ["pen-toggle", "insert-icon", "insert-text"]) expect(await enabled(id), `${id} after the overview`).toBe(true);

  // The pen on: the bar is red, the overview, the favorite and the set list are hidden, ♪ T and the back arrow stay.
  await session.toggleEdit();
  expect(await bar.evaluate((el) => el.classList.contains("bg-red")), "red bar").toBe(true);
  for (const id of ["play-order-button", "favorite-current"]) expect(await page.getByTestId(id).count(), `${id} hidden`).toBe(0);
  expect(await page.locator("header .v-btn").filter({ has: page.locator(".mdi-plus") }).count(), "set list hidden").toBe(0);
  for (const id of ["insert-icon", "insert-text", "pen-pencil", "pen-marker", "pen-color", "pen-size"]) {
    expect(await enabled(id), `${id} with the pen on`).toBe(true);
  }
  // The marker has no white and no width.
  await page.getByTestId("pen-marker").click();
  expect(await page.getByTestId("pen-size").count(), "no width for the marker").toBe(0);
  await page.getByTestId("pen-color").click();
  await page.getByTestId("pen-color-blue").waitFor({ state: "visible" });
  expect(await page.getByTestId("pen-color-white").count(), "no white for the marker").toBe(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("pen-color-blue").waitFor({ state: "hidden" });
  // The back arrow switches the pen off.
  await session.leaveSheet();
  await session.reopenSheet();
  expect(await penIsOn(session), "the pen is off after leaving").toBe(false);
  expect(await bar.evaluate((el) => el.classList.contains("bg-red")), "no red bar").toBe(false);
  expect(await page.getByTestId("play-order-button").count(), "the overview's button is back").toBe(1);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

/** Opens the text dialog for page 1's TEXT by its edit control (long press, then the control 50 px above the box). */
async function editTextDialog(session: SheetSession) {
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_TEXT));
  expect(await session.selection()).toBe("1:1");
  const box = await session.selectionBox();
  if (!box) throw new Error("no selection box");
  await session.tapAt({ x: box.x + box.width / 2, y: box.y - 50 });
  const dialog = session.page.locator(".v-overlay--active .v-card").filter({ hasText: "Add Text" });
  await dialog.waitFor({ state: "visible" });
  expect(await dialog.locator("input").inputValue(), "the dialog shows the text").toBe(TEXT.text);
  return dialog;
}

test("arrowsInDialogsDoNotTurn", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const { page } = session;
  // Editing a text: the arrows move the caret, nothing turns, and Ok keeps the change.
  const dialog = await editTextDialog(session);
  const input = dialog.locator("input");
  await input.press("End");
  await input.press("ArrowLeft");
  await input.press("ArrowLeft");
  await input.pressSequentially("-");
  await input.press("ArrowRight");
  await input.press("ArrowRight");
  await input.pressSequentially("!");
  expect(await input.inputValue(), "the caret moved").toBe("Pro-be!");
  await sleep(500);
  expect(await session.rollMark(), "no turn while typing").toBe(0);
  await dialog.getByRole("button", { name: "Ok" }).click();
  await dialog.waitFor({ state: "detached" });
  await expect
    .poll(async () => (await savedObjects(folder)).map((o) => o.text).sort(), { timeout: SAVED_WITHIN_MS })
    .toEqual(["Pro-be!", SYMBOL.text].sort());
  expect(await textEditPath(session), "through the shown editor").toBe("live");
  expect(await session.rollMark(), "no turn").toBe(0);

  // A new text (T): the same.
  await page.getByTestId("insert-text").click();
  const fresh = page.locator(".v-overlay--active .v-card").filter({ hasText: "Add Text" });
  await fresh.waitFor({ state: "visible" });
  await fresh.locator("input").pressSequentially("ab");
  await fresh.locator("input").press("ArrowLeft");
  await fresh.locator("input").press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await sleep(500);
  expect(await session.rollMark(), "no turn in the new text's dialog").toBe(0);
  await fresh.getByRole("button", { name: "Cancel" }).click();
  await fresh.waitFor({ state: "detached" });

  // The symbol dialog (♪): no turn either.
  await page.getByTestId("insert-icon").click();
  const symbols = page.locator(".v-overlay--active .v-card").filter({ hasText: "Add Symbol" });
  await symbols.waitFor({ state: "visible" });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await sleep(500);
  expect(await session.rollMark(), "no turn in the symbol dialog").toBe(0);
  await page.keyboard.press("Escape");
  await symbols.waitFor({ state: "detached" });
  await page.waitForSelector(".v-overlay__scrim", { state: "detached" });

  // Once the dialogs are closed the pedal turns again.
  await session.pressNext();
  expect(await session.rollMark(), "the pedal turns").toBe(1);
  expect(await placing(session), "nothing waits to be placed").toBe(false);
  expect(session.networkRequests()).toEqual([]);
});

test("textEditSurvivesResize", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const dialog = await editTextDialog(session);
  // The window changes size while the dialog is open: the pages are drawn again and their editors laid out anew, so the
  // text is no longer on a shown canvas and the marks recorded when the dialog opened take the change (`editText` and
  // `arrowsInDialogsDoNotTurn` pin the other way, through the shown editor).
  await session.resizeContent(1000, 1300);
  await dialog.locator("input").fill("Neu");
  await dialog.getByRole("button", { name: "Ok" }).click();
  await dialog.waitFor({ state: "detached" });
  await expect
    .poll(async () => (await savedObjects(folder)).map((o) => o.text).sort(), { timeout: SAVED_WITHIN_MS })
    .toEqual(["Neu", SYMBOL.text].sort());
  const text = (await savedObjects(folder)).find((o) => o.text === "Neu");
  expect(Math.abs((text?.left ?? 0) - TEXT.left), "where it was (x)").toBeLessThanOrEqual(0.5);
  expect(Math.abs((text?.top ?? 0) - TEXT.top), "where it was (y)").toBeLessThanOrEqual(0.5);
  expect(await savedObjects(folder), "nothing else changed").toHaveLength(2);
  expect(await textEditPath(session), "through the marks recorded when the dialog opened").toBe("recorded");
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

test("textEditSurvivesRedraw", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const sizes = await session.pageSizes();
  const dialog = await editTextDialog(session);
  // One px wider: the pages fit the height, so they keep their size and the text's editor stays, but they are drawn
  // again and the page is reloaded into that editor: the text is no longer on its canvas.
  await session.resizeContent(1201, 1600);
  expect(await session.pageSizes(), "the pages keep their size").toEqual(sizes);
  await dialog.locator("input").fill("Neu");
  await dialog.getByRole("button", { name: "Ok" }).click();
  await dialog.waitFor({ state: "detached" });
  await expect
    .poll(async () => (await savedObjects(folder)).map((o) => o.text).sort(), { timeout: SAVED_WITHIN_MS })
    .toEqual(["Neu", SYMBOL.text].sort());
  const text = (await savedObjects(folder)).find((o) => o.text === "Neu");
  expect(Math.abs((text?.left ?? 0) - TEXT.left), "where it was (x)").toBeLessThanOrEqual(0.5);
  expect(Math.abs((text?.top ?? 0) - TEXT.top), "where it was (y)").toBeLessThanOrEqual(0.5);
  expect(await textEditPath(session), "through the marks recorded when the dialog opened").toBe("recorded");
  expect(await session.rollMark(), "no turn").toBe(0);
  expect(session.networkRequests()).toEqual([]);
});

/** chmod-based read-only files do not work as root or on Windows. */
const canMakeReadOnly = process.getuid?.() !== 0 && process.platform !== "win32";

test.skipIf(!canMakeReadOnly)("blockedPdfWithMarksSelectsNothing", { timeout: 5 * 60_000 }, async () => {
  // A read-only PDF with readable marks (the write check blocks it, its markup is shown).
  const folder = newFolder();
  fs.chmodSync(pdfOf(folder), 0o444);
  const session = await open(folder);
  expect(await session.writeBlockText(), "the dialog on open").toContain("schreibgeschützt");
  await session.confirmWriteBlock();
  const view = await session.captureView(1);
  expect(markupMask(view.with, view.without).reduce((sum, v) => sum + v, 0), "the marks show").toBeGreaterThan(0);

  // A long press on the symbol selects nothing; its release is a slow tap on the right half and turns.
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selection(), "nothing selected").toBeNull();
  await expectMark(session, 1);
  await session.pressPrev();
  await expectMark(session, 0);

  // ✏ says why and stays off.
  await session.page.getByTestId("pen-toggle").click();
  await expect.poll(() => session.snackbarText()).toBe("Die PDF oder ihr Ordner ist schreibgeschützt. Bitte den Schreibschutz entfernen.");
  expect(await penIsOn(session), "the pen stays off").toBe(false);
  // A drag on the symbol after a long press moves nothing either.
  const from = g.at(ON_SYMBOL);
  await session.touchDrag(from, { x: from.x - 80, y: from.y }, { holdMs: 700 });
  expect(await session.selection(), "nothing selected by the drag").toBeNull();
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

// --- Dragging a mark onto another page (spec „Über die Teilgrenze ziehen“) ---

/** The spec's D.S. example (as in playOrder.visual.ts): after three presses page 1 from the Segno stands on top. */
const DS_ORDER: PlayOrder = {
  version: 1,
  steps: [
    { page: 1, marks: [0.5] },
    { page: 2, marks: [0, 0.5] },
    { page: 1, holes: [[0, 0.5]], marks: [0.5] },
    { page: 2, marks: [0, 0.5] },
  ],
};
/** The symbol in a page's bottom half (A4). */
const SYMBOL_LOW = { ...SYMBOL, top: 600 };
const ON_SYMBOL_LOW = { x: SYMBOL_LOW.left, y: SYMBOL_LOW.top };

type Pt = { x: number; y: number };
type PdfSize = { width: number; height: number };

/** `pages` blank pages (of the given sizes, else A4) with `marks[p]` saved on page p, the way the app saves them. */
async function pdfWithMarks(pages: number, marks: Record<number, object[]>, sizes: PdfSize[] = []): Promise<Uint8Array> {
  const folder = newWorkFolder();
  const file = path.join(folder, "template.pdf");
  const mediaBoxes = sizes.length > 0 ? sizes.map((s): [number, number, number, number] => [0, 0, s.width, s.height]) : undefined;
  fs.writeFileSync(file, await makePdf({ pages, xref: "table", mediaBoxes }));
  const saved = await saveMarkupToFile({
    path: file,
    pages: Object.entries(marks).map(([page, objects]) => {
      const size = sizes[Number(page) - 1] ?? PAGE;
      return {
        page: Number(page),
        payload: { version: 1, width: size.width, height: size.height, fabric: { version: "7.4.0", objects } },
        pngBase64: Buffer.from(makePng(100, 100)).toString("base64"),
      };
    }),
  });
  expect(saved).toEqual({ status: "pdf" });
  return new Uint8Array(fs.readFileSync(file));
}

/**
 * Page points of a piece on the screen (CSS px relative to `#sheetViewerWrapper`, at 1x) and back; `pdf` is the size
 * of the piece's page in points.
 */
async function mapperOf(session: SheetSession, piece: { page: number; src: [number, number]; screen: number }, pdf: PdfSize = PAGE) {
  const displayed = (await session.pageSizes())[piece.page];
  const wrapperWidth = await session.page.evaluate(() => document.querySelector<HTMLElement>("#sheetViewerWrapper")?.clientWidth ?? 0);
  // The editor's canvas has the truncated page size, one canvas px per CSS px, at the page's left edge.
  const kx = Math.trunc(displayed.width) / pdf.width;
  const ky = Math.trunc(displayed.height) / pdf.height;
  const left = (wrapperWidth - displayed.width) / 2;
  const origin = piece.screen - piece.src[0];
  return {
    at: (p: Pt): Pt => ({ x: left + p.x * kx, y: origin + p.y * ky }),
    toPage: (s: Pt): Pt => ({ x: (s.x - left) / kx, y: (s.y - origin) / ky }),
  };
}

/** The piece of `pageNumber` whose part starts below (`lower`) or at its top. */
async function pieceWith(session: SheetSession, pageNumber: number, lower: boolean) {
  const pieces = await session.pieces();
  const piece = pieces.find((p) => p.page === pageNumber && (p.src[0] > 0) === lower);
  if (!piece) throw new Error(`no piece of page ${pageNumber} (${lower ? "lower part" : "from its top"}): ${JSON.stringify(pieces)}`);
  return piece;
}

const plus = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const minus = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });

/** The image of the selection that follows the finger outside its piece: its box and its inked pixels. */
const ghostOf = (session: SheetSession) =>
  session.page.evaluate(() => {
    const ghosts = [...document.querySelectorAll<HTMLCanvasElement>("#sheetViewerWrapper .dragGhost")].filter(
      (el) => el.style.display !== "none",
    );
    if (ghosts.length !== 1) return { count: ghosts.length, ink: 0, box: null };
    const [ghost] = ghosts;
    const data = ghost.getContext("2d")?.getImageData(0, 0, ghost.width, ghost.height).data ?? new Uint8ClampedArray();
    let ink = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) ink++;
    const wrapper = document.querySelector<HTMLElement>("#sheetViewerWrapper")?.getBoundingClientRect();
    const rect = ghost.getBoundingClientRect();
    return {
      count: 1,
      ink,
      box: { x: rect.left - (wrapper?.left ?? 0), y: rect.top - (wrapper?.top ?? 0), width: rect.width, height: rect.height },
    };
  });

/** The finger is down at `from` (on the selection, or a long press first): moves to `to` in `steps`, stays down. */
async function moveFinger(session: SheetSession, from: Pt, to: Pt, steps = 8): Promise<void> {
  for (let i = 1; i <= steps; i++) {
    await session.sheetTouch("touchMove", { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
  }
}

/** Long press at `from`, then a drag to `to`, finger up. */
async function longPressDrag(session: SheetSession, from: Pt, to: Pt): Promise<void> {
  await session.sheetTouch("touchStart", from);
  await sleep(700);
  await moveFinger(session, from, to);
  await sleep(100);
  await session.sheetTouch("touchEnd");
  await sleep(300);
}

test("dragToOtherPage", { timeout: 5 * 60_000 }, async () => {
  const bytes = await pdfWithMarks(3, { 1: [TEXT], 2: [SYMBOL_LOW] });
  const folder = newFolder(DS_ORDER, bytes);
  const session = await open(folder);
  for (let i = 0; i < 3; i++) await session.pressNext();
  await expectMark(session, 3);
  // Page 1 from the Segno on top, page 2's bottom half below it.
  const p1 = await mapperOf(session, await pieceWith(session, 1, true));
  const p2 = await mapperOf(session, await pieceWith(session, 2, true));
  const symbol = p2.at(ON_SYMBOL_LOW);
  // Off the symbol's centre: the offset to the finger stays (the mark does not jump under the finger at the drop).
  const from = plus(symbol, { x: 4, y: 8 });
  const to = p1.at({ x: 250, y: 700 });

  await session.sheetTouch("touchStart", from);
  await sleep(700);
  expect(await session.selection(), "selected on page 2").toBe("2:1");
  const before = await session.selectionBox();
  if (!before) throw new Error("no selection box");
  // Inside its piece the drag looks as before: no ghost.
  await moveFinger(session, from, plus(from, { x: 30, y: 0 }), 3);
  await expect.poll(async () => (await session.selectionBox())?.x, { timeout: 2000 }).toBeCloseTo(before.x + 30, 0);
  expect((await ghostOf(session)).count, "no ghost inside the piece").toBe(0);
  // Onto page 1's piece: the ghost follows the finger above everything, with the selection's ink.
  await moveFinger(session, plus(from, { x: 30, y: 0 }), to);
  const shift = minus(to, from);
  const ghostAt = { x: before.x + before.width / 2 + shift.x, y: before.y + before.height / 2 + shift.y };
  // Chromium hands pointer moves over once per frame: the last one comes with the next.
  const offBy = async () => {
    const box = (await ghostOf(session)).box;
    return box ? Math.max(Math.abs(box.x + box.width / 2 - ghostAt.x), Math.abs(box.y + box.height / 2 - ghostAt.y)) : Infinity;
  };
  await expect.poll(offBy, { message: "the ghost's centre keeps the offset to the finger", timeout: 2000 }).toBeLessThanOrEqual(3);
  expect((await ghostOf(session)).ink, "the ghost shows the symbol").toBeGreaterThan(50);
  await session.sheetTouch("touchEnd");

  await expect.poll(async () => (await ghostOf(session)).count, { message: "the ghost goes" }).toBe(0);
  expect(await session.selection(), "the moved symbol is selected on page 1").toBe("1:1");
  expect(await session.rollMark(), "no turn").toBe(3);
  await expect.poll(async () => (await savedObjects(folder, 2)).length, { timeout: SAVED_WITHIN_MS }).toBe(0);
  await expect.poll(async () => (await savedObjects(folder, 1)).length, { timeout: SAVED_WITHIN_MS }).toBe(2);
  const moved = (await savedObjects(folder, 1)).find((o) => o.text === SYMBOL.text);
  if (!moved) throw new Error("the symbol is not on page 1");
  const want = p1.toPage(plus(symbol, shift));
  expect(Math.abs(centreOf(moved).x - want.x), `x ${centreOf(moved).x} vs ${want.x} ±1 pt`).toBeLessThanOrEqual(1);
  expect(Math.abs(centreOf(moved).y - want.y), `y ${centreOf(moved).y} vs ${want.y} ±1 pt`).toBeLessThanOrEqual(1);
  expect(Number(moved.scaleX), "same size").toBeCloseTo(SYMBOL.scaleX, 1);
  expect((await savedObjects(folder, 1)).find((o) => o.text === TEXT.text)?.left, "page 1's text stays").toBeCloseTo(TEXT.left, 3);
  expect(session.networkRequests()).toEqual([]);
});

test("dropOnStripReturns", { timeout: 5 * 60_000 }, async () => {
  const bytes = await pdfWithMarks(3, { 1: [TEXT], 2: [SYMBOL_LOW] });
  const folder = newFolder(DS_ORDER, bytes);
  const session = await open(folder);
  for (let i = 0; i < 3; i++) await session.pressNext();
  await expectMark(session, 3);
  const p2 = await mapperOf(session, await pieceWith(session, 2, true));
  const from = p2.at(ON_SYMBOL_LOW);
  await session.longPress(from);
  expect(await session.selection()).toBe("2:1");
  const original = await session.selectionBox();
  if (!original) throw new Error("no selection box");
  const strip = await session.page.locator("#sheetViewerWrapper .rollStrip").boundingBox();
  const wrapper = await session.page.locator("#sheetViewerWrapper").boundingBox();
  if (!strip || !wrapper) throw new Error("no strip on the screen");
  const g = await geometryOf(session);
  // On the strip and beside the pages: both drops go back.
  const targets = [
    { x: from.x, y: strip.y - wrapper.y + strip.height / 2 },
    { x: g.left / 2, y: from.y - 300 },
  ];
  for (const to of targets) {
    await session.sheetTouch("touchStart", from);
    await moveFinger(session, from, to);
    await expect.poll(async () => (await ghostOf(session)).count, { timeout: 2000 }).toBe(1);
    await session.sheetTouch("touchEnd");
    await expect.poll(async () => (await ghostOf(session)).count).toBe(0);
    expect(await session.selection(), "still selected on page 2").toBe("2:1");
    expect(await session.selectionBox(), "back where it was").toEqual(original);
  }
  expect(await session.rollMark(), "no turn").toBe(3);
  await settle();
  expect(pdfUnchanged(folder, bytes), "PDF unchanged after 3 s").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("pedalDuringCrossPieceDragReturns", { timeout: 5 * 60_000 }, async () => {
  const bytes = await pdfWithMarks(3, { 1: [TEXT], 2: [SYMBOL_LOW] });
  const folder = newFolder(DS_ORDER, bytes);
  const session = await open(folder);
  for (let i = 0; i < 3; i++) await session.pressNext();
  await expectMark(session, 3);
  const p1 = await mapperOf(session, await pieceWith(session, 1, true));
  const p2 = await mapperOf(session, await pieceWith(session, 2, true));
  const from = p2.at(ON_SYMBOL_LOW);
  await session.sheetTouch("touchStart", from);
  await sleep(700);
  const original = await session.selectionBox();
  await moveFinger(session, from, p1.at({ x: 250, y: 700 }));
  await expect.poll(async () => (await ghostOf(session)).count, { timeout: 2000 }).toBe(1);
  await session.page.keyboard.press("ArrowRight");
  await expectMark(session, 4);
  expect((await ghostOf(session)).count, "the ghost goes with the pedal").toBe(0);
  expect(await session.selection(), "the pedal deselected").toBeNull();
  await session.sheetTouch("touchEnd");
  await sleep(300);
  expect(await session.rollMark(), "the finger's release does not turn").toBe(4);
  await session.pressPrev();
  await expectMark(session, 3);
  await session.longPress(from);
  expect(await session.selection(), "the symbol back on page 2").toBe("2:1");
  expect(await session.selectionBox(), "where it was").toEqual(original);
  await settle();
  expect(pdfUnchanged(folder, bytes), "nothing saved").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("dragOntoCopyOfSamePage", { timeout: 5 * 60_000 }, async () => {
  // Page 1 without its second quarter, then page 1 again: its top quarter (with the text) at the screen's top and
  // bottom, its bottom half between them.
  const order: PlayOrder = { version: 1, steps: [{ page: 1, holes: [[0.25, 0.5]] }, { page: 1, marks: [0] }] };
  const folder = newFolder(order);
  const session = await open(folder);
  const pieces = await session.pieces();
  const tops = pieces.filter((p) => p.page === 1 && p.src[0] === 0);
  const half = pieces.find((p) => p.page === 1 && p.src[0] > 0);
  if (tops.length !== 2 || !half) throw new Error(`unexpected pieces: ${JSON.stringify(pieces)}`);
  // From the lower copy of the top quarter into the bottom half: another place of the page on the screen.
  const source = await mapperOf(session, tops[1]);
  const target = await mapperOf(session, half);
  const text = source.at(ON_TEXT);
  const from = plus(text, { x: -4, y: 6 });
  const to = target.at({ x: 300, y: 600 });
  await longPressDrag(session, from, to);
  expect((await ghostOf(session)).count, "no ghost after the drop").toBe(0);
  expect(await session.selection(), "selected on page 1").toBe("1:1");
  expect(await session.rollMark(), "no turn").toBe(0);
  await expect
    .poll(async () => (await savedObjects(folder)).find((o) => o.text === TEXT.text)?.top, { timeout: SAVED_WITHIN_MS })
    .not.toBe(TEXT.top);
  const objects = await savedObjects(folder);
  expect(objects, "a move within the page: still the text and the symbol").toHaveLength(2);
  const moved = objects.find((o) => o.text === TEXT.text);
  if (!moved) throw new Error("no text on page 1");
  const shift = minus(to, from);
  const want = target.toPage(plus(source.at({ x: TEXT.left, y: TEXT.top }), shift));
  expect(Math.abs(moved.left - want.x), `x ${moved.left} vs ${want.x} ±1 pt`).toBeLessThanOrEqual(1);
  expect(Math.abs(moved.top - want.y), `y ${moved.top} vs ${want.y} ±1 pt`).toBeLessThanOrEqual(1);
  // The selection lies where the text shows now, on the piece it was dropped on.
  const box = await session.selectionBox();
  const at = plus(text, shift);
  expect(box && box.x < at.x && at.x < box.x + box.width && box.y < at.y && at.y < box.y + box.height, "box around the moved text").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("differentPageSizesKeepSize", { timeout: 5 * 60_000 }, async () => {
  // Page 1 is A4 (842 pt high), page 2 1191 pt high: both fill the window's height, page 2 narrower.
  const sizes = [PAGE, { width: PAGE.width, height: 1191 }];
  const bytes = await pdfWithMarks(2, { 1: [SYMBOL_LOW] }, sizes);
  const folder = newFolder(undefined, bytes);
  const session = await open(folder);
  await session.pressNext();
  await expectMark(session, 1);
  // Page 2's top half above the strip, page 1's bottom half (with the symbol) below it.
  const p1 = await mapperOf(session, await pieceWith(session, 1, true), sizes[0]);
  const p2 = await mapperOf(session, await pieceWith(session, 2, false), sizes[1]);
  const symbol = p1.at(ON_SYMBOL_LOW);
  const from = plus(symbol, { x: 3, y: -5 });
  const to = p2.at({ x: 300, y: 400 });
  await session.longPress(from);
  const before = await session.selectionBox();
  if (!before) throw new Error("no selection box");
  await session.sheetTouch("touchStart", from);
  await moveFinger(session, from, to);
  await expect.poll(async () => (await ghostOf(session)).count, { timeout: 2000 }).toBe(1);
  const ghost = (await ghostOf(session)).box;
  expect(Math.abs((ghost?.width ?? 0) - before.width), "the ghost has the selection's size").toBeLessThanOrEqual(2 * 8 + 2);
  await session.sheetTouch("touchEnd");
  await expect.poll(() => session.selection()).toBe("2:1");
  const after = await session.selectionBox();
  if (!after) throw new Error("no selection box after the drop");
  expect(Math.abs(after.width - before.width), `on-screen width ${after.width} vs ${before.width}`).toBeLessThanOrEqual(1);
  expect(Math.abs(after.height - before.height), `on-screen height ${after.height} vs ${before.height}`).toBeLessThanOrEqual(1);
  const shift = minus(to, from);
  expect(Math.abs(after.x - (before.x + shift.x)), "under the finger (x)").toBeLessThanOrEqual(1);
  expect(Math.abs(after.y - (before.y + shift.y)), "under the finger (y)").toBeLessThanOrEqual(1);
  await expect.poll(async () => (await savedObjects(folder, 2)).length, { timeout: SAVED_WITHIN_MS }).toBe(1);
  expect(await savedObjects(folder, 1), "gone from page 1").toHaveLength(0);
  const [moved] = await savedObjects(folder, 2);
  const want = p2.toPage(plus(symbol, shift));
  expect(Math.abs(centreOf(moved).x - want.x), `x ${centreOf(moved).x} vs ${want.x} ±1 pt`).toBeLessThanOrEqual(1);
  expect(Math.abs(centreOf(moved).y - want.y), `y ${centreOf(moved).y} vs ${want.y} ±1 pt`).toBeLessThanOrEqual(1);
  // Page 2 is shown smaller: in its points the symbol is larger.
  const ratio = (await session.pageSizes())[1].height / sizes[0].height / ((await session.pageSizes())[2].height / sizes[1].height);
  expect(Number(moved.scaleX) / SYMBOL.scaleX, "scaled into page 2's points").toBeCloseTo(ratio, 2);
  expect(session.networkRequests()).toEqual([]);
});

/** A horizontal stroke of the white pen from x0 to x1 at y (points), as the app saves a path. */
const whiteStroke = (x0: number, x1: number, y: number) => ({
  type: "Path",
  version: "7.4.0",
  originX: "left",
  originY: "top",
  left: x0 - 9,
  top: y - 9,
  width: x1 - x0,
  height: 0,
  fill: null,
  stroke: "rgba(255,255,255,1)",
  strokeWidth: 18,
  strokeLineCap: "round",
  path: [
    ["M", x0, y],
    ["L", x1, y],
  ],
});

test("multiSelectionToOtherPage", { timeout: 5 * 60_000 }, async () => {
  // Page 1: text, symbol and two white strokes; page 2 holds a white stroke and a text of its own in its bottom half.
  const target = { ...TEXT, left: 300, top: 700, text: "Ziel" };
  const bytes = await pdfWithMarks(3, {
    1: [TEXT, SYMBOL, whiteStroke(100, 300, 200), whiteStroke(100, 300, 250)],
    2: [whiteStroke(350, 500, 650), target],
  });
  // Page 2, then page 1: at mark 1 page 1's top half stands above page 2's bottom half.
  const order: PlayOrder = { version: 1, steps: [{ page: 2, marks: [0.5] }, { page: 1, marks: [0, 0.5] }] };
  const folder = newFolder(order, bytes);
  const session = await open(folder);
  await session.pressNext();
  await expectMark(session, 1);
  const p1 = await mapperOf(session, await pieceWith(session, 1, false));
  const p2 = await mapperOf(session, await pieceWith(session, 2, true));
  await session.touchDrag(p1.at(PAPER_TOP_LEFT), p1.at({ x: 480, y: 410 }), { holdMs: 700 });
  expect(await session.selection(), "all four selected").toBe("1:4");
  const before = await session.selectionBox();
  if (!before) throw new Error("no selection box");
  const from = p1.at(ON_TEXT);
  const to = plus(from, { x: 20, y: 800 });
  await session.sheetTouch("touchStart", from);
  await moveFinger(session, from, to);
  await expect.poll(async () => (await ghostOf(session)).count, { timeout: 2000 }).toBe(1);
  expect((await ghostOf(session)).ink, "the ghost shows both").toBeGreaterThan(200);
  await session.sheetTouch("touchEnd");
  await expect.poll(() => session.selection()).toBe("2:4");
  const after = await session.selectionBox();
  expect(Math.abs((after?.x ?? 0) - (before.x + 20)), "moved as a whole (x)").toBeLessThanOrEqual(1);
  expect(Math.abs((after?.y ?? 0) - (before.y + 800)), "moved as a whole (y)").toBeLessThanOrEqual(1);
  await expect.poll(async () => (await savedObjects(folder, 2)).length, { timeout: SAVED_WITHIN_MS }).toBe(6);
  expect(await savedObjects(folder, 1), "gone from page 1").toHaveLength(0);
  const saved = await savedObjects(folder, 2);
  // Saved in the target canvas's order: every white stroke below every other mark, page 2's own one lowest.
  expect(saved.map(isWhiteout), "the white strokes first").toEqual([true, true, true, false, false, false]);
  expect(saved[0].left, "page 2's own white stroke lowest").toBeGreaterThan(300);
  expect(saved.find((o) => o.text === "Ziel")?.left, "page 2's text stays").toBeCloseTo(target.left, 3);
  const shift = { x: 20, y: 800 };
  for (const [mark, at] of [
    [TEXT, { x: TEXT.left, y: TEXT.top }],
    [SYMBOL, { x: SYMBOL.left, y: SYMBOL.top }],
  ] as const) {
    const moved = saved.find((o) => o.text === mark.text);
    if (!moved) throw new Error(`${mark.text} not on page 2`);
    const want = p2.toPage(plus(p1.at(at), shift));
    expect(Math.abs(moved.left - want.x), `${mark.text} x ${moved.left} vs ${want.x} ±1 pt`).toBeLessThanOrEqual(1);
    expect(Math.abs(moved.top - want.y), `${mark.text} y ${moved.top} vs ${want.y} ±1 pt`).toBeLessThanOrEqual(1);
  }
  expect(session.networkRequests()).toEqual([]);
});

test("dragToOtherPageZoomed", { timeout: 5 * 60_000 }, async () => {
  const bytes = await pdfWithMarks(3, { 1: [TEXT], 2: [SYMBOL_LOW] });
  const folder = newFolder(DS_ORDER, bytes);
  const session = await open(folder);
  for (let i = 0; i < 3; i++) await session.pressNext();
  await expectMark(session, 3);
  const p1 = await mapperOf(session, await pieceWith(session, 1, true));
  const p2 = await mapperOf(session, await pieceWith(session, 2, true));
  const g = await geometryOf(session);
  // Zoomed around the strip between page 1 (above) and page 2 (below).
  await session.sheetPinch(bandCentre(g), 100, 200);
  const view = await session.sheetView();
  expect(view.zoom).toBeGreaterThan(1.9);
  const zoomed = (s: Pt): Pt => ({ x: g.left + view.x + view.zoom * (s.x - g.left), y: view.y + view.zoom * s.y });
  const unzoomed = (s: Pt): Pt => ({ x: g.left + (s.x - g.left - view.x) / view.zoom, y: (s.y - view.y) / view.zoom });
  const symbol = zoomed(p2.at(ON_SYMBOL_LOW));
  const from = plus(symbol, { x: 6, y: 10 });
  const to = zoomed(p1.at({ x: 250, y: 750 }));
  await longPressDrag(session, from, to);
  expect(await session.selection(), "selected on page 1").toBe("1:1");
  expect(await session.sheetView(), "the zoom stays").toEqual(view);
  await expect.poll(async () => (await savedObjects(folder, 2)).length, { timeout: SAVED_WITHIN_MS }).toBe(0);
  await expect.poll(async () => (await savedObjects(folder, 1)).length, { timeout: SAVED_WITHIN_MS }).toBe(2);
  const moved = (await savedObjects(folder, 1)).find((o) => o.text === SYMBOL.text);
  if (!moved) throw new Error("the symbol is not on page 1");
  const want = p1.toPage(unzoomed(plus(symbol, minus(to, from))));
  expect(Math.abs(centreOf(moved).x - want.x), `x ${centreOf(moved).x} vs ${want.x} ±1 pt`).toBeLessThanOrEqual(1);
  expect(Math.abs(centreOf(moved).y - want.y), `y ${centreOf(moved).y} vs ${want.y} ±1 pt`).toBeLessThanOrEqual(1);
  expect(Number(moved.scaleX), "same size").toBeCloseTo(SYMBOL.scaleX, 1);
  expect(session.networkRequests()).toEqual([]);
});

// --- Final review: taps on and beside the selection, controls cut away by the piece, aborted control drags ---

test("tapOnSelectionDeselects", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selection()).toBe("1:1");
  await sleep(300);
  // A long press on it keeps it selected.
  await session.longPress(g.at(ON_SYMBOL));
  await sleep(300);
  expect(await session.selection(), "a long press on the selection keeps it").toBe("1:1");
  // A short tap on the selected mark itself only deselects.
  await session.tapAt(g.at(ON_SYMBOL));
  await sleep(300);
  expect(await session.selection(), "deselected").toBeNull();
  expect(await session.rollMark(), "no turn").toBe(0);
  await session.tapAt(g.at(ON_SYMBOL));
  await expectMark(session, 1);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("slowTapBesideSelectionOnlyDeselects", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selection()).toBe("1:1");
  await sleep(300);
  // A slow tap on empty paper while something is selected: it only deselects, as a short one does.
  await session.longPress(g.at(PAPER_RIGHT), 700);
  await sleep(300);
  expect(await session.selection(), "deselected").toBeNull();
  expect(await session.rollMark(), "no turn").toBe(0);
  await session.longPress(g.at(PAPER_RIGHT), 700);
  await expectMark(session, 1);
  await settle();
  expect(pdfUnchanged(folder), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

/** The symbol just below the middle of page 1: at mark 1 it lies right below the strip, its top controls above it. */
const SYMBOL_BELOW_STRIP = { ...SYMBOL, top: 438 };
/** A rectangle on page 2 above its middle, x 150–550, y 150–415 points: at mark 1 it fills the screen above the strip. */
const RECT_ABOVE_STRIP = {
  type: "Rect",
  version: "7.4.0",
  originX: "left",
  originY: "top",
  left: 150,
  top: 150,
  width: 400,
  height: 265,
  fill: "rgba(0,0,255,0.3)",
  strokeWidth: 0,
};

test("controlCutAwayIsNoControl", { timeout: 5 * 60_000 }, async () => {
  const bytes = await pdfWithMarks(3, { 1: [SYMBOL_BELOW_STRIP], 2: [RECT_ABOVE_STRIP] });
  const folder = newFolder(undefined, bytes);
  const session = await open(folder);
  await session.pressNext();
  expect(await session.rollMark()).toBe(1);
  const p1Piece = await pieceWith(session, 1, true);
  const p2Piece = await pieceWith(session, 2, false);
  const p1 = await mapperOf(session, p1Piece);
  const p2 = await mapperOf(session, p2Piece);
  await session.longPress(p1.at({ x: SYMBOL_BELOW_STRIP.left, y: SYMBOL_BELOW_STRIP.top }));
  expect(await session.selection()).toBe("1:1");
  const box = await session.selectionBox();
  if (!box) throw new Error("no selection box");
  // The clone control (50 px left of and above the box's top left corner) lies on page 2's piece, on its rectangle: the
  // symbol's piece cuts it away.
  const clone = { x: box.x - 50, y: box.y - 50 };
  const p2Bottom = p2Piece.screen + (p2Piece.src[1] - p2Piece.src[0]);
  expect(clone.y + 15, `the control (${clone.y}) well above page 2's piece bottom (${p2Bottom}) and the strip`).toBeLessThan(p2Bottom - 5);
  const onPage2 = p2.toPage(clone);
  expect(onPage2.x > 160 && onPage2.x < 540 && onPage2.y > 160 && onPage2.y < 405, `on the rectangle: ${JSON.stringify(onPage2)}`).toBe(true);
  await sleep(300);

  // A tap there is a tap beside the selection: it deselects, clones nothing, does not turn.
  await session.tapAt(clone);
  await sleep(300);
  expect(await session.selection(), "deselected").toBeNull();
  expect(await session.rollMark(), "no turn").toBe(1);

  // A drag from there moves nothing: neither the selection nor the rectangle of page 2 below the finger.
  await session.longPress(p1.at({ x: SYMBOL_BELOW_STRIP.left, y: SYMBOL_BELOW_STRIP.top }));
  expect(await session.selection()).toBe("1:1");
  await sleep(300);
  await session.touchDrag(clone, { x: clone.x + 60, y: clone.y + 40 });
  await sleep(300);
  expect(await session.selectionBox(), "the selection stays where it was").toEqual(box);
  expect(await session.rollMark(), "no turn").toBe(1);
  await session.tapAt(clone);
  await sleep(300);
  expect(await session.selection(), "deselected").toBeNull();
  // Then a tap turns.
  await session.tapAt(clone);
  await expectMark(session, 2);
  await settle();
  expect(pdfUnchanged(folder, bytes), "nothing cloned or moved: PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

/** Inked pixels of the first piece editor's marks in `rect` (CSS px relative to `#sheetViewerWrapper`, at 1x). */
async function inkIn(session: SheetSession, left: number, rect: { x: number; y: number; width: number; height: number }): Promise<number> {
  const pixels = await session.editCanvasPixels(Math.round(rect.x - left), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height));
  return pixels.filter((value, i) => i % 4 === 3 && value > 0).length;
}

test("pedalDuringControlDragReturns", { timeout: 5 * 60_000 }, async () => {
  const folder = newFolder();
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.longPress(g.at(ON_SYMBOL));
  const original = await session.selectionBox();
  if (!original) throw new Error("no selection box");
  const shifted = { ...original, x: original.x + 80 };
  expect(await inkIn(session, g.left, original), "the glyph in its box").toBeGreaterThan(0);
  expect(await inkIn(session, g.left, { ...shifted, x: original.x + original.width + 10, width: 60 }), "nothing right of it").toBe(0);

  // The move handle: 40 px below the middle of the box's bottom edge. fabric drags the mark (the selection's box on the
  // wrapper follows only our own drags: the glyph's pixels tell).
  const handle = { x: original.x + original.width / 2, y: original.y + original.height + 40 };
  await session.sheetTouch("touchStart", handle);
  await moveFinger(session, handle, { x: handle.x + 80, y: handle.y });
  await expect.poll(() => inkIn(session, g.left, { ...shifted, x: original.x + original.width + 10, width: 60 }), { message: "the handle moves the mark", timeout: 2000 }).toBeGreaterThan(0);
  await session.page.keyboard.press("ArrowRight");
  await expectMark(session, 1);
  expect(await session.selection(), "the pedal deselected").toBeNull();
  await session.sheetTouch("touchEnd");
  await sleep(300);
  await session.pressPrev();
  await expectMark(session, 0);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selectionBox(), "the move went back").toEqual(original);

  // A corner scales: 24 px right of and below the box's bottom right corner.
  const corner = { x: original.x + original.width + 24, y: original.y + original.height + 24 };
  const beyond = { x: original.x + original.width + 4, y: original.y, width: 40, height: original.height + 40 };
  await session.sheetTouch("touchStart", corner);
  await moveFinger(session, corner, { x: corner.x + 40, y: corner.y + 40 });
  await expect.poll(() => inkIn(session, g.left, beyond), { message: "the corner scales the mark", timeout: 2000 }).toBeGreaterThan(0);
  await session.page.keyboard.press("ArrowRight");
  await expectMark(session, 1);
  await session.sheetTouch("touchEnd");
  await sleep(300);
  await session.pressPrev();
  await expectMark(session, 0);
  await session.longPress(g.at(ON_SYMBOL));
  expect(await session.selectionBox(), "the scale went back").toEqual(original);
  await settle();
  expect(pdfUnchanged(folder), "nothing saved").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});

test("penOnMarksNotLoadedDrawsNothing", { timeout: 5 * 60_000 }, async () => {
  // Page 1's marks cannot be shown (an object of a kind fabric does not know): its editor holds none of them.
  const bytes = await pdfWithMarks(3, { 1: [SYMBOL, { type: "NoSuchKind", version: "7.4.0", left: 10, top: 10 }] });
  const folder = newFolder(undefined, bytes);
  const session = await open(folder);
  const g = await geometryOf(session);
  await session.toggleEdit();
  expect(await penIsOn(session), "the pen is on").toBe(true);
  const from = g.at({ x: 100, y: 600 });
  const to = g.at({ x: 300, y: 650 });
  await fingerStroke(session, [from, to]);
  await sleep(500);
  // A stroke there would never be saved: none is drawn.
  const x = Math.round(from.x - g.left) - 5;
  const y = Math.round(from.y) - 10;
  const pixels = await session.editCanvasPixels(x, y, Math.round(to.x - from.x) + 10, Math.round(to.y - from.y) + 20);
  const inked = pixels.filter((value, i) => i % 4 === 3 && value > 0).length;
  expect(inked, "no stroke on page 1").toBe(0);
  expect(await session.rollMark(), "no turn").toBe(0);
  await settle();
  expect(pdfUnchanged(folder, bytes), "PDF unchanged").toBe(true);
  expect(session.networkRequests()).toEqual([]);
});
