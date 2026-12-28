import fs from "node:fs";
import path from "node:path";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { afterEach, beforeAll, expect, test } from "vitest";
import { saveMarkupToFile } from "../../src/pdfMarkup/markupFile";
import {
  buildRoll,
  defaultPlayOrder,
  indexAtOrBefore,
  normalizePlayOrder,
  type PlayOrder,
  playOrderDamagedText,
  playOrderLoadFailedText,
  playOrderNewerText,
  ring,
  type Roll,
  type ScreenLayout,
  screenLayout,
} from "../../src/playOrder";
import { makePdf, makePng } from "../pdfMarkup/fixtures";
import { repoRoot } from "./corpus";
import {
  type AppUnderTest,
  type Capture,
  currentApp,
  launchApp,
  openSheet,
  SHEET_LOADED,
  type SheetSession,
} from "./electronDriver";
import { fifoSupported, holdFile } from "./fifo";
import { diffRatio, encodePng, type Img, sideBySide } from "./imageCompare";

/**
 * Playing a stored play order (spec 2026-12-27, `.config.json` → `sheets["a.pdf"].playOrder`), headless, on
 * synthetic folders below test-results/visual/work/ (no corpus needed). The PDF has three ruled A4 pages, each
 * with its own markup texts, so every piece of a page is identifiable. After each press the pieces on screen
 * equal the model's `screenLayout` (page heights from the page canvases), and the screen equals a composition of
 * `captureView(page)` crops at the model's places (plus strip, seams and red marks). Every case checks that the
 * PDF and `.config.json` stay byte-identical and that there was no network request. A failing screen writes
 * screen | composition | diff to test-results/visual/diff/playOrder/<case>/.
 * The overview („Gesamtübersicht“, `src/components/PlayOrderEditor.vue`) is driven by touch only (`touchAt`: taps
 * and drags through the DevTools protocol); its cases check what „Fertig“ stores (only `playOrder` of the sheet)
 * and that opening, cancelling and closing it without a change write nothing.
 * The driver's default `SMV_DISABLE_BULK_MIGRATION=1` lets every folder count as migrated.
 */
const workDir = path.join(repoRoot, "test-results", "visual", "work");
const diffDir = path.join(repoRoot, "test-results", "visual", "diff", "playOrder");
/** Share of pixels that may differ between a screen and its composition (resampling of the page pictures). */
const MAX_DIFF = 0.002;
const STRIP_PX = 5;
/** Rows at the top of the sheet area darkened by the app bar's shadow. */
const SHADOW_ROWS = 8;

/** The spec's example: Segno in the middle of page 1, D.S. at the end of page 2, then to the end of page 2. */
const DS_ORDER: PlayOrder = {
  version: 1,
  steps: [
    { page: 1, marks: [0.5] },
    { page: 2, marks: [0, 0.5] },
    { page: 1, holes: [[0, 0.5]], marks: [0.5] },
    { page: 2, marks: [0, 0.5] },
  ],
};

/** DS_ORDER as built by touch: the last page without the middle mark that playing never reaches. */
const DS_BUILT: PlayOrder = { version: 1, steps: [...DS_ORDER.steps.slice(0, 3), { page: 2, marks: [0] }] };

let app: AppUnderTest;
/** Three ruled pages, each with its markup texts (saved into the PDF the way the app saves them). */
let pdfBytes: Uint8Array;
/** The same with two pages. */
let pdf2Bytes: Uint8Array;
/** Everything a test created: removed after each test, also when it failed. */
const cleanups: (() => Promise<void> | void)[] = [];

beforeAll(async () => {
  app = await currentApp();
  pdfBytes = await markedPdf(3);
  pdf2Bytes = await markedPdf(2);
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

/** A fresh folder below workDir, removed after the test. */
function newWorkFolder(): string {
  fs.mkdirSync(workDir, { recursive: true });
  const folder = fs.mkdtempSync(path.join(workDir, "play-order-"));
  cleanups.push(() => {
    if (!isBelow(fs.realpathSync(workDir), fs.realpathSync(folder))) throw new Error(`not a work folder: ${folder}`);
    fs.rmSync(folder, { recursive: true, force: true });
  });
  return folder;
}

/** Ruled A4 pages: lines naming page and line, so every part of a page differs from the others. */
async function ruledPdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makePdf({ pages, xref: "table" }));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.getPages().forEach((page, index) => {
    const { width, height } = page.getSize();
    for (let line = 0, y = height - 120; y > 30; line++, y -= 40) {
      page.drawText(`Seite ${index + 1}, Zeile ${line + 1}`, { x: 60 + (line % 5) * 40, y, size: 18, font });
      page.drawLine({ start: { x: 40, y: y - 8 }, end: { x: width - 40, y: y - 8 }, thickness: 1, color: rgb(0.2, 0.2, 0.6) });
    }
  });
  return doc.save({ useObjectStreams: false });
}

/** `pages` ruled pages; page p has red markup texts „M p.i“ at a sixth, a third, … of its height (p shifts them right). */
async function markedPdf(pages: number): Promise<Uint8Array> {
  const folder = newWorkFolder();
  const file = path.join(folder, "template.pdf");
  fs.writeFileSync(file, await ruledPdf(pages));
  const texts = (page: number) =>
    [0.08, 0.3, 0.45, 0.62, 0.85].map((share, i) => ({
      type: "Text",
      version: "7.4.0",
      originX: "left",
      originY: "top",
      left: 250 + page * 50,
      top: share * 842,
      text: `M ${page}.${i + 1}`,
      fontSize: 30,
      fill: "red",
    }));
  const saved = await saveMarkupToFile({
    path: file,
    pages: Array.from({ length: pages }, (_, i) => ({
      page: i + 1,
      payload: { version: 1, width: 595, height: 842, fabric: { version: "7.4.0", objects: texts(i + 1) } },
      pngBase64: Buffer.from(makePng(200, 120)).toString("base64"),
    })),
  });
  expect(saved).toEqual({ status: "pdf" });
  return new Uint8Array(fs.readFileSync(file));
}

const configWith = (playOrder: unknown) => ({ version: 1, sheets: { "a.pdf": { playOrder } } });
const configPath = (folder: string) => path.join(folder, ".config.json");

/** A fresh folder with `a.pdf` (three pages unless `pdf` is given) and, if given, `.config.json` (a string as it is). */
function newFolder(config?: unknown, pdf: Uint8Array = pdfBytes): string {
  const folder = newWorkFolder();
  fs.writeFileSync(path.join(folder, "a.pdf"), pdf);
  if (config !== undefined) {
    fs.writeFileSync(configPath(folder), typeof config === "string" ? config : JSON.stringify(config, null, 2));
  }
  return folder;
}

/** The bytes of the PDF and of `.config.json` (null while there is none). */
function folderBytes(folder: string): { pdf: Buffer; config: Buffer | null } {
  const config = configPath(folder);
  return { pdf: fs.readFileSync(path.join(folder, "a.pdf")), config: fs.existsSync(config) ? fs.readFileSync(config) : null };
}

function expectUnchanged(folder: string, before: { pdf: Buffer; config: Buffer | null }): void {
  const after = folderBytes(folder);
  expect(after.pdf.equals(before.pdf), "PDF bytes unchanged").toBe(true);
  const sameConfig = after.config === null ? before.config === null : before.config !== null && after.config.equals(before.config);
  expect(sameConfig, ".config.json unchanged (or still missing)").toBe(true);
}

/**
 * Opens `a.pdf` of `folder`, runs `script`, closes the app; no network request, the folder's files unchanged
 * (with `writes`, only the PDF: the case checks `.config.json` itself).
 */
async function withSheet(
  folder: string,
  script: (session: SheetSession) => Promise<void>,
  { writes = false }: { writes?: boolean } = {},
): Promise<void> {
  const before = folderBytes(folder);
  const session = await openSheet(app, folder, "a.pdf");
  try {
    await script(session);
    expect(session.networkRequests(), "network requests").toEqual([]);
  } finally {
    await session.close();
  }
  if (writes) expect(folderBytes(folder).pdf.equals(before.pdf), "PDF bytes unchanged").toBe(true);
  else expectUnchanged(folder, before);
}

// --- the model's view of the open sheet ---

type Sizes = Record<number, { width: number; height: number }>;
type Piece = { page: number; src: [number, number]; screen: number };

/** The roll of `order` with the page heights as the viewer shows them, on a screen of the largest. */
function modelRoll(order: PlayOrder, sizes: Sizes): Roll {
  const screenHeight = Math.max(...Object.values(sizes).map((size) => size.height));
  return buildRoll(order, (page) => sizes[page].height, screenHeight);
}

const oneDecimal = (value: number) => Math.round(value * 10) / 10;
/** The model's pieces in the driver's form (`SheetSession.pieces`). */
const piecesOf = (layout: ScreenLayout): Piece[] =>
  layout.pieces.map((p) => ({ page: p.page, src: [oneDecimal(p.srcTop), oneDecimal(p.srcBottom)], screen: oneDecimal(p.screenTop) }));

/** A range of screen rows (CSS px). */
type Rows = { top: number; height: number };

/**
 * Where the window at mark `index` goes past the roll end: the screen places of [L, a + H) on the ring (spec:
 * „bleibt leer (weiß)“), two ranges when they wrap round.
 */
function pastTheEnd(roll: Roll, index: number): Rows[] {
  const H = roll.screenHeight;
  const past = roll.marks[index] + H - roll.length;
  if (past <= 0.5) return [];
  const top = ring(roll.length, H);
  return top + past > H ? [{ top, height: H - top }, { top: 0, height: top + past - H }] : [{ top, height: past }];
}

/**
 * The screen the model expects: black, each piece cut from the page's capture with its markup and put at its
 * place (pages centred), white past the roll end (`blank`), the black strip below the new part, the seams (1 px,
 * 35 % black) and the red marks (10×5 px at both page edges, centred 2 px below the next mark).
 */
function compose(
  size: { width: number; height: number },
  layout: ScreenLayout,
  views: Map<number, Capture>,
  sizes: Sizes,
  layer: "with" | "without" = "with",
  blank: Rows[] = [],
): Img {
  const img: Img = { width: size.width, height: size.height, data: new Uint8Array(size.width * size.height * 4) };
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  const leftOf = (width: number) => Math.round((size.width - width) / 2);
  const setPixel = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
    const at = (y * img.width + x) * 4;
    img.data.set([r, g, b, 255], at);
  };
  for (const piece of layout.pieces) {
    const view = views.get(piece.page);
    if (!view) throw new Error(`no capture of page ${piece.page}`);
    const source = view[layer];
    const x0 = leftOf(sizes[piece.page].width);
    const top = Math.round(piece.srcTop);
    const bottom = Math.round(piece.srcBottom);
    const screenTop = Math.round(piece.screenTop);
    for (let y = top; y < bottom && y < source.height; y++) {
      const dy = screenTop + y - top;
      if (dy < 0 || dy >= img.height) continue;
      const from = y * source.width * 4;
      const width = Math.min(source.width, img.width - x0);
      img.data.set(source.data.subarray(from, from + width * 4), (dy * img.width + x0) * 4);
    }
  }
  const layoutWidth = Math.max(0, ...layout.pieces.map((piece) => sizes[piece.page].width));
  const left = leftOf(layoutWidth);
  const right = left + Math.round(layoutWidth);
  for (const rows of blank) {
    for (let y = Math.round(rows.top); y < Math.round(rows.top + rows.height); y++) {
      for (let x = left; x < right; x++) setPixel(x, y, 255, 255, 255);
    }
  }
  if (layout.stripAt !== null) {
    for (let y = Math.round(layout.stripAt); y < Math.round(layout.stripAt) + STRIP_PX; y++) {
      for (let x = 0; x < img.width; x++) setPixel(x, y, 0, 0, 0);
    }
  }
  for (const seam of layout.seams) {
    const y = Math.round(seam);
    for (let x = left; x < right; x++) {
      const at = (y * img.width + x) * 4;
      if (y < 0 || y >= img.height) continue;
      setPixel(x, y, img.data[at] * 0.65, img.data[at + 1] * 0.65, img.data[at + 2] * 0.65);
    }
  }
  if (layout.nextMarkAt !== null) {
    const top = Math.round(layout.nextMarkAt - 0.5);
    for (let y = top; y < top + 5; y++) {
      for (let x = 0; x < 10; x++) {
        setPixel(left + x, y, 255, 0, 0);
        setPixel(right - 10 + x, y, 255, 0, 0);
      }
    }
  }
  return img;
}

/** An open sheet with the model of its roll and a capture of each page. */
interface Viewer {
  session: SheetSession;
  sizes: Sizes;
  views: Map<number, Capture>;
  /**
   * Fails the test if the screen does not show `layout` (`label` names it in the message and the diff file);
   * returns the screen and its composition.
   */
  expectScreen(label: string, layout: ScreenLayout, blank?: Rows[]): Promise<{ screen: Img; expected: Img }>;
}

async function viewerOf(session: SheetSession, name: string, pages: number[]): Promise<Viewer> {
  const sizes = await session.pageSizes();
  const views = new Map<number, Capture>();
  for (const page of pages) views.set(page, await session.captureView(page));
  fs.rmSync(path.join(diffDir, name), { recursive: true, force: true });
  let count = 0;
  return {
    session,
    sizes,
    views,
    async expectScreen(label, layout, blank = []) {
      expect(await session.pieces(), `pieces at ${label}`).toEqual(piecesOf(layout));
      const screen = await session.captureScreen();
      const expected = compose({ width: screen.width, height: screen.height }, layout, views, sizes, "with", blank);
      // The app bar's shadow falls on the top rows of the sheet area: those rows are taken from the screen.
      expected.data.set(screen.data.subarray(0, SHADOW_ROWS * screen.width * 4));
      const { ratio, diff } = diffRatio(screen, expected);
      if (ratio > MAX_DIFF) {
        fs.mkdirSync(path.join(diffDir, name), { recursive: true });
        const file = path.join(diffDir, name, `${String(count).padStart(2, "0")}-${label.replace(/\W+/g, "-")}.png`);
        fs.writeFileSync(file, encodePng(sideBySide(screen, expected, diff)));
      }
      count++;
      expect(ratio, `${label}: share of pixels that differ from the composition (diff in ${path.join(diffDir, name)})`).toBeLessThanOrEqual(MAX_DIFF);
      return { screen, expected };
    },
  };
}

/**
 * Rows of the screen that a press from mark `from` to mark `to` must leave as they were: all but the newly shown
 * part (the screen places of [a, m) on the ring), the strip before and after, and the red marks before and
 * after; one row of margin around each of those.
 */
function keptRows(roll: Roll, from: number, to: number, height: number): boolean[] {
  const H = roll.screenHeight;
  const modulo = (value: number, size: number) => ((value % size) + size) % size;
  const kept = new Array<boolean>(height).fill(true);
  const drop = (start: number, end: number) => {
    for (let y = Math.floor(start) - 1; y <= Math.ceil(end) + 1; y++) kept[modulo(y, height)] = false;
  };
  const a = roll.marks[from];
  const m = roll.marks[to];
  if (m - a >= H - 0.5) return kept.fill(false);
  const start = ring(a, H);
  const end = start + (m - a);
  drop(start, end);
  for (const index of [from, to]) {
    const layout = screenLayout(roll, index);
    if (layout.stripAt !== null) drop(layout.stripAt, layout.stripAt + STRIP_PX);
    if (layout.nextMarkAt !== null) drop(layout.nextMarkAt - 3, layout.nextMarkAt + 5);
  }
  return kept;
}

/** Pixels in the kept rows that differ between two screens. */
function changedKeptPixels(before: Img, after: Img, kept: boolean[]): number {
  let changed = 0;
  for (let y = 0; y < before.height; y++) {
    if (!kept[y]) continue;
    for (let i = y * before.width * 4, end = (y + 1) * before.width * 4; i < end; i++) {
      if (before.data[i] !== after.data[i]) {
        changed++;
        i += 3 - (i % 4);
      }
    }
  }
  return changed;
}

/** A key press that must change nothing cannot be awaited; this gives it time to show. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

/** Waits until the snackbar shows `text` and closes it (it would cover part of the sheet in the screens). */
async function expectNotice(session: SheetSession, text: string): Promise<void> {
  await expect.poll(() => session.snackbarText(), { timeout: 30_000 }).toBe(text);
  await session.dismissSnackbar();
}

// --- the cases ---

test("dsExamplePressByPress", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith(DS_ORDER));
  await withSheet(folder, async (session) => {
    expect(await session.snackbarText(), "no notice for a stored order that fits").toBe("");
    await expectDsPressByPress(session, "dsExamplePressByPress");
  });
});

/**
 * The D.S. example played from the start, press by press: each screen is the model's, the part kept on screen
 * stays pixel for pixel, the Segno lands at the top after press 3; at the end and back at the start a press
 * changes nothing.
 */
async function expectDsPressByPress(session: SheetSession, name: string): Promise<void> {
  const viewer = await viewerOf(session, name, [1, 2]);
  const roll = modelRoll(DS_ORDER, viewer.sizes);
  // Marks at 0, ½, 1, 1½ (page 2 halves), 2 (the Segno), 2½ and 3 page heights; from 2½ the rest shows whole.
  expect(roll.lastIndex, "last reachable mark").toBe(5);
  expect(await session.rollMark()).toBe(0);
  let before = (await viewer.expectScreen("start", screenLayout(roll, 0))).screen;
  for (let k = 1; k <= roll.lastIndex; k++) {
    await session.pressNext();
    expect(await session.rollMark(), `mark after press ${k}`).toBe(k);
    const after = (await viewer.expectScreen(`press ${k}`, screenLayout(roll, k))).screen;
    const kept = keptRows(roll, k - 1, k, after.height);
    expect(kept.some(Boolean), `press ${k} keeps a part on screen`).toBe(true);
    expect(changedKeptPixels(before, after, kept), `pixels of the part kept on screen by press ${k}`).toBe(0);
    if (k === 3) {
      // After the D.S.: the Segno (page 1 from its middle) at the screen top.
      const top = (await session.pieces()).find((piece) => piece.screen === 0);
      expect(top?.page, "page at the screen top after press 3").toBe(1);
      expect(top?.src[0], "page 1 from the Segno").toBe(oneDecimal(0.5 * viewer.sizes[1].height));
    }
    before = after;
  }
  // At the end a press changes nothing.
  const atEnd = await session.pieces();
  await session.pressNext();
  await settle();
  expect(await session.rollMark(), "mark after a press at the end").toBe(roll.lastIndex);
  expect(await session.pieces(), "pieces after a press at the end").toEqual(atEnd);
  // Back to the start, and one press more.
  for (let k = roll.lastIndex - 1; k >= 0; k--) {
    await session.pressPrev();
    expect(await session.rollMark(), `mark back at ${k}`).toBe(k);
    expect(await session.pieces(), `pieces back at ${k}`).toEqual(piecesOf(screenLayout(roll, k)));
  }
  await session.pressPrev();
  await settle();
  expect(await session.rollMark(), "mark after a press back at the start").toBe(0);
  await viewer.expectScreen("back at the start", screenLayout(roll, 0));
}

test("codaDirectlyBelow", { timeout: 10 * 60_000 }, async () => {
  // „To Coda“ in the middle of page 2: the rest of page 2 is a hole, the Coda (page 3) follows.
  const order: PlayOrder = {
    version: 1,
    steps: [
      { page: 1, marks: [0.5] },
      { page: 2, holes: [[0.5, 1]], marks: [0] },
      { page: 3, marks: [0, 0.5] },
    ],
  };
  const folder = newFolder(configWith(order));
  await withSheet(folder, async (session) => {
    const viewer = await viewerOf(session, "codaDirectlyBelow", [1, 2, 3]);
    const roll = modelRoll(order, viewer.sizes);
    await viewer.expectScreen("start", screenLayout(roll, 0));
    for (let k = 1; k <= roll.lastIndex; k++) {
      await session.pressNext();
      expect(await session.rollMark(), `mark after press ${k}`).toBe(k);
      await viewer.expectScreen(`press ${k}`, screenLayout(roll, k));
      if (k === 2) {
        // Page 2's upper half on top, page 3 from its top directly below it, a seam between them.
        const h2 = viewer.sizes[2].height;
        const h3 = viewer.sizes[3].height;
        expect(await session.pieces(), "pieces at the To Coda").toEqual([
          { page: 2, src: [0, oneDecimal(0.5 * h2)], screen: 0 },
          { page: 3, src: [0, oneDecimal(roll.screenHeight - 0.5 * h2)], screen: oneDecimal(0.5 * h2) },
        ]);
        expect(screenLayout(roll, k).seams, "seam below page 2's upper half").toEqual([0.5 * h2]);
        expect(roll.screenHeight - 0.5 * h2, "page 3 shows its upper half").toBeCloseTo(0.5 * h3, 6);
      }
    }
  });
});

test("pastTheRollEndIsWhite", { timeout: 10 * 60_000 }, async () => {
  // The roll ends at the middle of page 2 (1.5 page heights); its last reachable mark is at 0.75, so the window
  // [0.75, 1.75) goes past the end: [1.5, 1.75) shows white at the screen places 0.5–0.75 (spec: „bleibt leer (weiß)“).
  const order: PlayOrder = { version: 1, steps: [{ page: 1, marks: [0.75] }, { page: 2, holes: [[0.5, 1]] }] };
  const folder = newFolder(configWith(order));
  await withSheet(folder, async (session) => {
    const viewer = await viewerOf(session, "pastTheRollEndIsWhite", [1, 2]);
    const roll = modelRoll(order, viewer.sizes);
    expect(roll.lastIndex, "last reachable mark").toBe(1);
    expect(pastTheEnd(roll, 0), "nothing past the end at the start").toEqual([]);
    await viewer.expectScreen("start", screenLayout(roll, 0));
    await session.pressNext();
    expect(await session.rollMark()).toBe(1);
    const H = roll.screenHeight;
    const blank = pastTheEnd(roll, 1);
    expect(blank.map((rows) => [rows.top / H, rows.height / H]), "past the end on screen").toEqual([[0.5, 0.25]]);
    const { screen } = await viewer.expectScreen("at the end", screenLayout(roll, 1), blank);
    // The region itself is white across the page (one row of margin at its edges), the strip below stays black.
    const width = Math.floor(viewer.sizes[1].width) - 2;
    const left = Math.round((screen.width - viewer.sizes[1].width) / 2) + 1;
    const white = crop(screen, left, Math.round(blank[0].top) + 1, width, Math.round(blank[0].height) - 2);
    expect(white.data.every((value) => value === 255), "past the end is white").toBe(true);
    const strip = crop(screen, left, Math.round(screenLayout(roll, 1).stripAt as number) + 1, width, STRIP_PX - 2);
    expect(strip.data.every((value, i) => i % 4 === 3 || value === 0), "the strip below the part just read").toBe(true);
    // Back: nothing past the end any more.
    await session.pressPrev();
    expect(await session.rollMark()).toBe(0);
    await viewer.expectScreen("back at the start", screenLayout(roll, 0));
  });
});

test("samePageTwiceOnScreen", { timeout: 10 * 60_000 }, async () => {
  const order: PlayOrder = {
    version: 1,
    steps: [{ page: 1, holes: [[0.25, 0.5]] }, { page: 1, marks: [0] }],
  };
  const folder = newFolder(configWith(order));
  await withSheet(folder, async (session) => {
    const viewer = await viewerOf(session, "samePageTwiceOnScreen", [1]);
    const roll = modelRoll(order, viewer.sizes);
    for (let k = 0; k <= roll.lastIndex; k++) {
      if (k > 0) await session.pressNext();
      expect(await session.rollMark(), "mark").toBe(k);
      const layout = screenLayout(roll, k);
      expect(layout.pieces.length, `pieces of page 1 at mark ${k}`).toBeGreaterThanOrEqual(2);
      expect(layout.pieces.every((piece) => piece.page === 1), `only page 1 at mark ${k}`).toBe(true);
      const { screen, expected } = await viewer.expectScreen(`mark ${k}`, layout);
      // Each piece on its own: page 1 with its markup there, not the page alone.
      const bare = compose({ width: screen.width, height: screen.height }, layout, viewer.views, viewer.sizes, "without");
      bare.data.set(screen.data.subarray(0, SHADOW_ROWS * screen.width * 4));
      const x0 = Math.round((screen.width - viewer.sizes[1].width) / 2);
      const width = (viewer.views.get(1) as Capture).with.width;
      for (const [i, piece] of layout.pieces.entries()) {
        const at = [x0, Math.round(piece.screenTop), width, Math.round(piece.srcBottom) - Math.round(piece.srcTop)] as const;
        const shown = crop(screen, ...at);
        expect(diffRatio(shown, crop(expected, ...at)).ratio, `piece ${i} at mark ${k}: page 1 with its markup`).toBeLessThanOrEqual(MAX_DIFF);
        expect(diffRatio(shown, crop(bare, ...at)).ratio, `piece ${i} at mark ${k}: its markup shows`).toBeGreaterThan(0.001);
      }
    }
  });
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

test("resizeKeepsMark", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith(DS_ORDER));
  await withSheet(folder, async (session) => {
    for (let k = 1; k <= 3; k++) await session.pressNext();
    expect(await session.rollMark()).toBe(3);
    const before = await session.pageSizes();
    await session.resizeContent(1000, 1400);
    const sizes = await session.pageSizes();
    expect(sizes[1].height, "page height after the resize").not.toBeCloseTo(before[1].height, 0);
    expect(await session.rollMark(), "mark after the resize").toBe(3);
    expect(await session.pieces(), "pieces after the resize").toEqual(piecesOf(screenLayout(modelRoll(DS_ORDER, sizes), 3)));
    const viewer = await viewerOf(session, "resizeKeepsMark", [1, 2]);
    await viewer.expectScreen("mark 3 after the resize", screenLayout(modelRoll(DS_ORDER, viewer.sizes), 3));
  });
});

test("editAfterJump", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith(DS_ORDER));
  await withSheet(folder, async (session) => {
    for (let k = 1; k <= 3; k++) await session.pressNext();
    expect(await session.rollMark()).toBe(3);
    const pieces = await session.pieces();
    // At the screen top: page 1 from the Segno (its bottom half), where „M 1.4“ lies (a share of 0.62 of the page).
    const segno = pieces.find((p) => p.page === 1 && p.src[0] > 0);
    if (!segno) throw new Error(`no piece of page 1's bottom half: ${JSON.stringify(pieces)}`);
    const displayed = (await session.pageSizes())[1];
    const width = await session.page.evaluate(() => document.querySelector<HTMLElement>("#sheetViewerWrapper")?.clientWidth ?? 0);
    const kx = Math.trunc(displayed.width) / 595;
    const ky = Math.trunc(displayed.height) / 842;
    const onText = { x: (width - displayed.width) / 2 + (300 + 20) * kx, y: segno.screen - segno.src[0] + (0.62 * 842 + 15) * ky };
    // The mark is edited where it is shown: a long press selects it on page 1, nothing is laid out anew.
    await session.longPress(onText);
    expect(await session.selection(), "„M 1.4“ selected on page 1").toBe("1:1");
    expect(await session.rollMark(), "no turn").toBe(3);
    expect(await session.pieces(), "the pieces stay").toEqual(pieces);
    // A tap on the paper beside it only deselects.
    await session.tapAt({ x: onText.x - 250 * kx, y: onText.y });
    await expect.poll(() => session.selection(), { message: "deselected" }).toBeNull();
    expect(await session.rollMark(), "no turn").toBe(3);
    // The pen on and off keeps the mark and the pieces (no whole page any more).
    await session.toggleEdit();
    expect(await session.rollMark(), "mark with the pen on").toBe(3);
    expect(await session.pieces(), "pieces with the pen on").toEqual(pieces);
    await session.toggleEdit();
    expect(await session.rollMark(), "mark after the pen").toBe(3);
    expect(await session.pieces(), "pieces after the pen").toEqual(pieces);
  });
});

test.skipIf(!fifoSupported)("lateSettingsKeepPosition", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  const pdfBefore = fs.readFileSync(path.join(folder, "a.pdf"));
  const launched = await launchApp(app, folder);
  cleanups.push(() => launched.close());
  const { page } = launched;
  await page.waitForFunction(() => document.documentElement.dataset.migrationGate === "passed", undefined, { timeout: 30_000 });
  const push = (to: { name: string; params?: Record<string, string> }) =>
    page.evaluate((target) => {
      const vueApp = (document.querySelector("#app") as unknown as {
        __vue_app__: { config: { globalProperties: { $router: { push(to: unknown): Promise<unknown> } } } };
      }).__vue_app__;
      return vueApp.config.globalProperties.$router.push(target);
    }, to);
  // The main page has read `.config.json` (set lists, favorites); from now on only the sheet reads it.
  await push({ name: "Overview" });
  await page.getByTestId("favorites-empty").waitFor({ timeout: 30_000 });
  await settle();
  // The sheet's settings arrive only when the test releases them, after every page is drawn and two presses.
  const held = holdFile(configPath(folder));
  cleanups.push(() => held.abandon());
  await push({ name: "SheetViewer", params: { path: path.join(folder, "a.pdf") } });
  await page.waitForSelector(SHEET_LOADED, { state: "attached", timeout: 60_000 });
  const wrapper = page.locator("#sheetViewerWrapper");
  const mark = async () => Number(await wrapper.getAttribute("data-roll-mark"));
  const sizes: Sizes = await page.evaluate(() => {
    const out: Record<number, { width: number; height: number }> = {};
    document.querySelectorAll<HTMLCanvasElement>("#sheetViewerWrapper canvas[data-page]").forEach((canvas) => {
      out[Number(canvas.dataset.page)] = { width: parseFloat(canvas.style.width), height: parseFloat(canvas.style.height) };
    });
    return out;
  });
  const pieces = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("#sheetViewerWrapper [data-piece]")]
        .sort((a, b) => Number(a.dataset.piece) - Number(b.dataset.piece))
        .map((el) => {
          const [top, bottom] = (el.dataset.pieceSrc ?? "").split(",").map(Number);
          return { page: Number(el.dataset.pageWrapper ?? el.dataset.copyOf), src: [top, bottom], screen: Number(el.dataset.pieceScreen) };
        }),
    );

  const oldRoll = modelRoll(defaultPlayOrder(3, {}), sizes);
  for (const k of [1, 2]) {
    await page.keyboard.press("ArrowRight");
    await expect.poll(mark).toBe(k);
  }
  expect(await pieces(), "pieces on the default roll").toEqual(piecesOf(screenLayout(oldRoll, 2)));
  // Every page is drawn and the check returned, but the pencil waits for the settings (the order could change).
  const editButton = page.getByTestId("pen-toggle");
  await settle();
  expect(await editButton.isEnabled(), "pencil before the settings arrived").toBe(false);

  // Marks at other places than the default's before the position reached (page 2 in quarters): keeping the index
  // (2, a quarter into page 2) and going by the position (1, page 2 from its top) differ.
  const order: PlayOrder = {
    version: 1,
    steps: [{ page: 1 }, { page: 2, marks: [0, 0.25, 0.5, 0.75] }, { page: 3, marks: [0] }],
  };
  const config = JSON.stringify(configWith(order), null, 2);
  await held.release(config);
  const newRoll = modelRoll(order, sizes);
  const h = sizes[1].height;
  expect(oldRoll.marks[2], "position reached: page 2 from its top").toBeCloseTo(h, 6);
  expect(newRoll.marks.map((m) => m / h), "marks of the stored order (page heights)").toEqual([0, 1, 1.25, 1.5, 1.75, 2]);
  const expected = indexAtOrBefore(newRoll, oldRoll.marks[2]);
  expect(expected, "the last mark at or before page 2's top").toBe(1);
  // The stored order is played from the last mark at or before the roll position reached.
  await expect.poll(async () => JSON.stringify(await pieces()), { timeout: 30_000 }).toBe(
    JSON.stringify(piecesOf(screenLayout(newRoll, expected))),
  );
  expect(await mark(), "mark after the settings arrived").toBe(expected);
  await expect.poll(() => editButton.isEnabled(), { timeout: 10_000 }).toBe(true);
  // From there the presses follow the stored order, a quarter of page 2 at a time, to its end.
  for (let k = expected + 1; k <= newRoll.lastIndex; k++) {
    await page.keyboard.press("ArrowRight");
    await expect.poll(mark).toBe(k);
    expect(await pieces(), `pieces at mark ${k} of the stored order`).toEqual(piecesOf(screenLayout(newRoll, k)));
  }
  await launched.refreshRequests();
  expect(launched.networkRequests()).toEqual([]);
  expect(fs.readFileSync(path.join(folder, "a.pdf")).equals(pdfBefore), "PDF bytes unchanged").toBe(true);
  expect(fs.readFileSync(configPath(folder), "utf8"), ".config.json unchanged").toBe(config);
});

/** Every press forward to the end and back shows the default roll (pages in turn, cut in the middle). */
async function expectDefaultRoll(viewer: Viewer): Promise<void> {
  const roll = modelRoll(defaultPlayOrder(3, {}), viewer.sizes);
  expect(roll.lastIndex).toBe(4);
  await viewer.expectScreen("start", screenLayout(roll, 0));
  for (let k = 1; k <= roll.lastIndex; k++) {
    await viewer.session.pressNext();
    expect(await viewer.session.rollMark(), `mark after press ${k}`).toBe(k);
    await viewer.expectScreen(`press ${k}`, screenLayout(roll, k));
  }
  for (let k = roll.lastIndex - 1; k >= 0; k--) {
    await viewer.session.pressPrev();
    expect(await viewer.session.pieces(), `pieces back at ${k}`).toEqual(piecesOf(screenLayout(roll, k)));
  }
}

test("damagedOrderPlaysDefault", { timeout: 10 * 60_000 }, async () => {
  // A page the PDF does not have.
  const folder = newFolder(configWith({ version: 1, steps: [{ page: 9 }] }));
  await withSheet(folder, async (session) => {
    await expectNotice(session, playOrderDamagedText);
    await expectDefaultRoll(await viewerOf(session, "damagedOrderPlaysDefault", [1, 2, 3]));
    expect(await session.snackbarText(), "the notice once per open").toBe("");
  });
});

test("newerOrderPlaysDefault", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith({ version: 2 }));
  await withSheet(folder, async (session) => {
    await expectNotice(session, playOrderNewerText);
    await expectDefaultRoll(await viewerOf(session, "newerOrderPlaysDefault", [1, 2, 3]));
    expect(await session.snackbarText(), "the notice once per open").toBe("");
  });
});

test("gapBreakingOrderPlaysDefault", { timeout: 10 * 60_000 }, async () => {
  // Fits the PDF (its pages exist, all of them visible) but has no mark: three screens between the start and the end.
  const folder = newFolder(configWith({ version: 1, steps: [{ page: 1 }, { page: 2 }, { page: 3 }] }));
  await withSheet(folder, async (session) => {
    await expectNotice(session, playOrderDamagedText);
    await expectDefaultRoll(await viewerOf(session, "gapBreakingOrderPlaysDefault", [1, 2, 3]));
    expect(await session.snackbarText(), "the notice once per open").toBe("");
    // The overview starts with the default played and says that saving replaces the stored order.
    await openOverview(session);
    expect(await session.page.getByTestId("po-replace-hint").count(), "replace hint").toBe(1);
    expect((await shownOrder(session)).row, "starts with the default").toEqual([1, 2, 3]);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

// --- the overview (Gesamtübersicht), driven by touch only ---

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };
const byTestId = (id: string) => `[data-testid="${id}"]`;

/** The box of `selector` once it is shown, in window CSS px. */
async function boxOf(session: SheetSession, selector: string): Promise<Box> {
  const locator = session.page.locator(selector);
  await locator.waitFor({ state: "visible", timeout: 30_000 });
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  return box;
}

/** One finger down at `at` (window CSS px) and up again. */
async function tapAt(session: SheetSession, at: Point): Promise<void> {
  await session.touchAt("touchStart", [{ ...at, id: 1 }]);
  await session.touchAt("touchEnd", []);
}

/** Taps `selector` at a share of its box (the middle by default). */
async function tap(session: SheetSession, selector: string, share: Point = { x: 0.5, y: 0.5 }): Promise<void> {
  const box = await boxOf(session, selector);
  await tapAt(session, { x: box.x + box.width * share.x, y: box.y + box.height * share.y });
}

/**
 * One finger from `from` to `to` (window CSS px) in `steps` moves; it rests there a moment before it lifts, as a
 * finger that places something does (no fling: a tap during a fling only stops it, Chromium sends no click).
 */
async function dragTouch(session: SheetSession, from: Point, to: Point, steps = 12): Promise<void> {
  await session.touchAt("touchStart", [{ ...from, id: 1 }]);
  for (let i = 1; i <= steps; i++) {
    await session.touchAt("touchMove", [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps, id: 1 }]);
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
  await session.touchAt("touchEnd", []);
}

const middleOf = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/**
 * Scrolls the roll (sideways: the pages lie side by side) so that the middle between the given places ([step, share
 * of its page]) lies in the middle of the roll, and returns their window points, 40 % across the step's page (left of
 * the hole edges' grips).
 */
async function rollPoints(session: SheetSession, places: [number, number][]): Promise<Point[]> {
  await session.page.evaluate((targets) => {
    const roll = document.querySelector<HTMLElement>('[data-testid="po-roll"]');
    if (!roll) throw new Error("no roll");
    const rollLeft = roll.getBoundingClientRect().left;
    const xs = targets.map(([step]) => {
      const box = document.querySelector(`[data-testid="po-roll-step-${step}"]`)?.getBoundingClientRect();
      if (!box) throw new Error(`no roll step ${step}`);
      return box.left - rollLeft + roll.scrollLeft + 0.4 * box.width;
    });
    roll.scrollLeft = (Math.min(...xs) + Math.max(...xs)) / 2 - roll.clientWidth / 2;
  }, places);
  const points: Point[] = [];
  for (const [step, share] of places) {
    const box = await boxOf(session, byTestId(`po-roll-step-${step}`));
    points.push({ x: box.x + box.width * 0.4, y: box.y + share * box.height });
  }
  return points;
}

/** Taps the roll at `share` of step `step`'s page (scrolled there first). */
async function tapRoll(session: SheetSession, step: number, share: number): Promise<void> {
  const [at] = await rollPoints(session, [[step, share]]);
  await tapAt(session, at);
}

/** What the overview shows: the pages of the order row, the roll's step labels, its holes and marks ([step, index]). */
function shownOrder(session: SheetSession) {
  return session.page.evaluate(() => {
    const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
    const pair = (el: HTMLElement, key: string) => [Number(el.dataset.step), Number(el.dataset[key])];
    return {
      row: all('[data-testid^="po-step-"]')
        .filter((el) => /^po-step-\d+$/.test(el.dataset.testid ?? ""))
        .map((el) => Number(el.dataset.stepPage)),
      roll: all('[data-testid^="po-roll-step-"]').map((el) => (el.textContent ?? "").trim()),
      holes: all(".poHole").map((el) => pair(el, "hole")),
      marks: all(".poMark").map((el) => pair(el, "mark")),
    };
  });
}

/** Opens the overview with the app bar's button and waits until its roll is laid out. */
async function openOverview(session: SheetSession): Promise<void> {
  await tap(session, byTestId("play-order-button"));
  await boxOf(session, byTestId("po-roll-step-0"));
}

/** Waits until the overview is closed. */
async function overviewClosed(session: SheetSession): Promise<void> {
  await session.page.getByTestId("po-roll").waitFor({ state: "detached", timeout: 30_000 });
}

const readConfig = (folder: string) => JSON.parse(fs.readFileSync(configPath(folder), "utf8"));
/** The sheet's entry in `.config.json` once it holds a `playOrder` (or none, `present` false); fails after 30 s. */
async function savedEntry(folder: string, present: boolean): Promise<Record<string, unknown>> {
  await expect
    .poll(() => (fs.existsSync(configPath(folder)) ? readConfig(folder).sheets?.["a.pdf"]?.playOrder !== undefined : false), {
      timeout: 30_000,
    })
    .toBe(present);
  return readConfig(folder).sheets?.["a.pdf"] ?? {};
}

/** Closes notices until the one starting with `prefix` shows (others, e.g. about the set lists, may come first). */
async function expectNoticeStartingWith(session: SheetSession, prefix: string): Promise<string> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const text = await session.snackbarText();
    if (text.startsWith(prefix)) {
      await session.dismissSnackbar();
      return text;
    }
    if (Date.now() > deadline) throw new Error(`no notice starting with ${prefix}; shown: ${text}`);
    if (text !== "") await session.dismissSnackbar();
    else await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const buttonIcon = (session: SheetSession) =>
  session.page.getByTestId("play-order-button").evaluate((el) => (el.querySelector(".mdi-close") ? "mdi-close" : el.querySelector(".mdi-playlist-edit") ? "mdi-playlist-edit" : ""));

test("buildDsOrderByTouch", { timeout: 10 * 60_000 }, async () => {
  // Everything else in the file must stay as it is.
  const config = { version: 1, markupMigrated: { at: "2026-12-01T10:00:00.000Z" }, sheets: { "a.pdf": { kept: "unknown field" }, "b.pdf": { favorite: true } } };
  const folder = newFolder(config, pdf2Bytes);
  await withSheet(
    folder,
    async (session) => {
      await openOverview(session);
      expect(await shownOrder(session), "the default order").toMatchObject({ row: [1, 2], roll: ["Seite 1", "Seite 2"], holes: [] });
      await tap(session, byTestId("po-page-1"));
      await tap(session, byTestId("po-page-2"));
      await expect.poll(() => shownOrder(session)).toMatchObject({
        row: [1, 2, 1, 2],
        roll: ["Seite 1", "Seite 2", "Seite 1", "Seite 2"],
      });
      // The hole on the second page 1: the finger lands just above it (between the steps) and goes to its middle.
      await tap(session, byTestId("po-tool-hole"));
      const [top, middle] = await rollPoints(session, [[2, 0], [2, 0.5]]);
      await dragTouch(session, { x: top.x, y: top.y - 6 }, middle);
      await expect.poll(async () => (await shownOrder(session)).holes, { message: "holes" }).toEqual([[2, 0]]);
      // A mark at the middle of the first page 2.
      await tap(session, byTestId("po-tool-mark"));
      await tapRoll(session, 1, 0.5);
      await expect.poll(async () => (await shownOrder(session)).marks).toContainEqual([1, 1]);
      await tap(session, byTestId("po-tool-mark"));
      // The appended step's mark at its top lies on the hole's edge: tapped and deleted.
      await rollPoints(session, [[2, 0]]);
      await tap(session, '.poMark[data-step="2"][data-mark="0"]', { x: 0.3, y: 0.5 });
      await tap(session, byTestId("po-delete"));
      await expect.poll(async () => (await shownOrder(session)).marks.filter(([step]) => step === 2)).toEqual([[2, 0]]);
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);

      const entry = await savedEntry(folder, true);
      // The last page's middle mark of DS_ORDER lies in the end zone: appending does not give it (it was never reached).
      expect(entry.playOrder, "the stored order").toEqual(normalizePlayOrder(DS_BUILT));
      const after = readConfig(folder);
      delete after.sheets["a.pdf"].playOrder;
      delete after.sheets["a.pdf"].fingerprint;
      expect(after, "everything else in .config.json").toEqual(config);
      expect(await session.snackbarText(), "no notice").toBe("");
      await expectDsPressByPress(session, "buildDsOrderByTouch");
    },
    { writes: true },
  );
});

test("reorderAndRemove", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith(DS_ORDER));
  await withSheet(folder, async (session) => {
    await openOverview(session);
    expect(await shownOrder(session), "the stored order").toMatchObject({ row: [1, 2, 1, 2], holes: [[2, 0]] });
    // The third step (page 1 with the hole) dragged before the first.
    const to = await boxOf(session, byTestId("po-step-0"));
    await dragTouch(session, middleOf(await boxOf(session, byTestId("po-step-2"))), { x: to.x + to.width * 0.2, y: to.y + to.height / 2 });
    await expect.poll(() => shownOrder(session)).toMatchObject({
      row: [1, 1, 2, 2],
      roll: ["Seite 1", "Seite 1", "Seite 2", "Seite 2"],
      holes: [[0, 0]],
    });
    await tap(session, byTestId("po-step-remove-3"));
    await expect.poll(() => shownOrder(session)).toMatchObject({ row: [1, 1, 2], roll: ["Seite 1", "Seite 1", "Seite 2"], holes: [[0, 0]] });
    // Without a tool a sideways drag scrolls the roll and changes nothing (on the labels above the pages).
    const shown = await shownOrder(session);
    const roll = await boxOf(session, byTestId("po-roll"));
    const scrollLeft = () => session.page.getByTestId("po-roll").evaluate((el) => el.scrollLeft);
    expect(await scrollLeft(), "roll at its start").toBe(0);
    await dragTouch(session, { x: roll.x + roll.width * 0.8, y: roll.y + 14 }, { x: roll.x + roll.width * 0.3, y: roll.y + 14 });
    await expect.poll(scrollLeft, { message: "roll scrolled" }).toBeGreaterThan(100);
    expect(await shownOrder(session), "order after scrolling").toEqual(shown);
    // A tap on the hole offers „Löschen“.
    await tapRoll(session, 0, 0.25);
    await tap(session, byTestId("po-delete"));
    await expect.poll(async () => (await shownOrder(session)).holes, { message: "holes after deleting" }).toEqual([]);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
    // The old order plays.
    const model = modelRoll(DS_ORDER, await session.pageSizes());
    expect(await session.rollMark()).toBe(0);
    for (let k = 0; k <= model.lastIndex; k++) {
      if (k > 0) await session.pressNext();
      expect(await session.pieces(), `pieces at mark ${k} of the old order`).toEqual(piecesOf(screenLayout(model, k)));
    }
  });
});

test("holeAcrossPageBoundary", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(
    folder,
    async (session) => {
      await openOverview(session);
      await tap(session, byTestId("po-tool-hole"));
      const [from, to] = await rollPoints(session, [[0, 0.7], [1, 0.3]]);
      await dragTouch(session, from, to);
      await expect.poll(async () => (await shownOrder(session)).holes).toEqual([[0, 0], [1, 0]]);
      // Without the tool, the lower edge of page 2's hole dragged by its grip from 0.3 to 0.4.
      await tap(session, byTestId("po-tool-hole"));
      const [edgeAt, target] = await rollPoints(session, [[1, 0.3], [1, 0.4]]);
      const grip = middleOf(await boxOf(session, '.poHoleEdge[data-step="1"][data-hole="0"][data-edge="to"]'));
      expect(Math.abs(grip.y - edgeAt.y), "the grip sits on the edge").toBeLessThan(1);
      await dragTouch(session, grip, { x: grip.x, y: target.y });
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);
      const order = (await savedEntry(folder, true)).playOrder as PlayOrder;
      expect(order.steps.map((step) => step.page), "pages").toEqual([1, 2, 3]);
      expect(order.steps.map((step) => step.holes), "one hole in each step it crosses").toEqual([[[0.7, 1]], [[0, 0.4]], undefined]);
    },
    { writes: true },
  );
});

test("rollIsHorizontal", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    const roll = await boxOf(session, byTestId("po-roll"));
    const page1 = await boxOf(session, `${byTestId("po-roll-step-0")} canvas`);
    const page2 = await boxOf(session, `${byTestId("po-roll-step-1")} canvas`);
    // Side by side, all pages at one size: the tallest fills the roll area's height (less the label and a margin).
    expect(Math.abs(page2.y - page1.y), "same top").toBeLessThan(1);
    expect(page2.x, "page 2 right of page 1").toBeGreaterThan(page1.x + page1.width);
    expect(page1.height / roll.height, "page height / roll area height").toBeGreaterThan(0.85);
    expect(page1.y + page1.height, "inside the roll area").toBeLessThanOrEqual(roll.y + roll.height);
    const scroll = await session.page.getByTestId("po-roll").evaluate((el) => ({ width: el.scrollWidth, client: el.clientWidth, height: el.scrollHeight, clientHeight: el.clientHeight }));
    expect(scroll.width, "the roll scrolls sideways").toBeGreaterThan(scroll.client);
    expect(scroll.height, "not up and down").toBeLessThanOrEqual(scroll.clientHeight);
  });
});

test("topRowIsOneRow", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith(DS_ORDER));
  await withSheet(folder, async (session) => {
    await openOverview(session);
    await tap(session, byTestId("po-page-3"));
    await expect.poll(async () => (await shownOrder(session)).row).toEqual([1, 2, 1, 2, 3]);
    const tops = await session.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-testid^="po-page-"], [data-testid^="po-step-"]')]
        .filter((el) => /^po-(page|step)-\d+$/.test(el.dataset.testid ?? ""))
        .map((el) => el.getBoundingClientRect().top),
    );
    expect(tops.length, "3 PDF pages and 5 steps").toBe(8);
    for (const top of tops) expect(Math.abs(top - tops[0]), "one row").toBeLessThan(4);
    const row = await boxOf(session, byTestId("po-top-row"));
    for (const id of ["po-page-1", "po-step-4", "po-reset"]) {
      const box = await boxOf(session, byTestId(id));
      expect(box.y >= row.y && box.y + box.height <= row.y + row.height, `${id} in the top row`).toBe(true);
    }
  });
});

test("longHoleWithEdgeScroll", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    await tap(session, byTestId("po-tool-hole"));
    const rollEl = session.page.getByTestId("po-roll");
    await rollEl.evaluate((el) => (el.scrollLeft = 0));
    const roll = await boxOf(session, byTestId("po-roll"));
    const placeAt = (step: number, share: number) =>
      session.page.evaluate(([s, y]) => {
        const box = document.querySelector(`[data-testid="po-roll-step-${s}"]`)?.getBoundingClientRect();
        if (!box) throw new Error(`no roll step ${s}`);
        return { x: box.left + 0.4 * box.width, y: box.top + y * box.height };
      }, [step, share]);
    const from = await placeAt(0, 0.3);
    // From page 1 at 0.3 to page 3 at 0.6: page 3 lies right of the roll area.
    expect((await placeAt(2, 0.6)).x, "page 3 is right of the roll area at first").toBeGreaterThan(roll.x + roll.width);
    await session.touchAt("touchStart", [{ ...from, id: 1 }]);
    const edge = roll.x + roll.width - 10;
    for (let i = 1; i <= 8; i++) await session.touchAt("touchMove", [{ x: from.x + ((edge - from.x) * i) / 8, y: from.y, id: 1 }]);
    // The finger rests at the right edge: the roll scrolls until page 3 at 0.4 of its width is left of the edge zone.
    await expect
      .poll(async () => (await placeAt(2, 0.6)).x, { timeout: 30_000, interval: 20 })
      .toBeLessThan(roll.x + roll.width - 100);
    // Out of the edge zone the roll stays; the finger goes to the place and rests there before it lifts.
    await session.touchAt("touchMove", [{ ...(await placeAt(2, 0.6)), id: 1 }]);
    await settle();
    await session.touchAt("touchMove", [{ ...(await placeAt(2, 0.6)), id: 1 }]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await session.touchAt("touchEnd", []);
    await expect.poll(async () => (await shownOrder(session)).holes).toEqual([[0, 0], [1, 0], [2, 0]]);
    expect(await holeShares(session), "one cut: page 1 from 0.3, page 2 whole, page 3 to 0.6").toEqual([[0.3, 1], [0, 1], [0, 0.6]]);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

/** Each hole's top and bottom as shares of its step's page (2 decimals). */
function holeShares(session: SheetSession) {
  return session.page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".poHole")].map((el) => {
      const step = document.querySelector(`[data-testid="po-roll-step-${el.dataset.step}"]`)?.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return step ? [Math.round(((box.top - step.top) / step.height) * 100) / 100, Math.round(((box.bottom - step.top) / step.height) * 100) / 100] : null;
    }),
  );
}

test("holeRightToLeftAcrossPages", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    await tap(session, byTestId("po-tool-hole"));
    // From page 2 at 0.6 back to page 1 at 0.4: cuts the same as left to right.
    const [from, to] = await rollPoints(session, [[1, 0.6], [0, 0.4]]);
    await dragTouch(session, from, to);
    await expect.poll(async () => (await shownOrder(session)).holes).toEqual([[0, 0], [1, 0]]);
    expect(await holeShares(session)).toEqual([[0.4, 1], [0, 0.6]]);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

test("holeEndingInGap", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    await tap(session, byTestId("po-tool-hole"));
    // From page 1 at 0.5 to the gap between pages 1 and 2, nearer page 1: up to page 1's end.
    const [from] = await rollPoints(session, [[0, 0.5], [1, 0.5]]);
    // The gap's x from the pages as they lie now (after the roll scrolled).
    const gapAt = async (nearer: number, share: number) => {
      const page1 = await boxOf(session, byTestId("po-roll-step-0"));
      const page2 = await boxOf(session, byTestId("po-roll-step-1"));
      return { x: page1.x + page1.width + (page2.x - page1.x - page1.width) * nearer, y: page1.y + page1.height * share };
    };
    await dragTouch(session, from, await gapAt(0.25, 0.8));
    await expect.poll(() => holeShares(session)).toEqual([[0.5, 1]]);
    await tap(session, byTestId("po-tool-hole"));
    await tap(session, '.poHole[data-step="0"][data-hole="0"]');
    await tap(session, byTestId("po-delete"));
    await expect.poll(() => holeShares(session)).toEqual([]);
    // Nearer page 2: from page 2's start.
    await tap(session, byTestId("po-tool-hole"));
    const [start] = await rollPoints(session, [[1, 0.5]]);
    await dragTouch(session, start, await gapAt(0.75, 0.2));
    await expect.poll(async () => (await shownOrder(session)).holes).toEqual([[1, 0]]);
    expect(await holeShares(session)).toEqual([[0, 0.5]]);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

test("holeOverMarkComesBack", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  const markOf = (session: SheetSession) =>
    session.page.locator('.poMark[data-step="0"][data-mark="0"]').evaluate((el) => (el as HTMLElement).dataset.inactive ?? "active");
  await withSheet(
    folder,
    async (session) => {
      await openOverview(session);
      // A hole over page 1's middle mark: the mark goes pale, it is not lost.
      await tap(session, byTestId("po-tool-hole"));
      const [from, to] = await rollPoints(session, [[0, 0.4], [0, 0.6]]);
      await dragTouch(session, from, to);
      await expect.poll(() => markOf(session)).toBe("hole");
      await tap(session, byTestId("po-tool-hole"));
      // The hole's lower edge dragged up above the mark: the mark is back; dragged down again: pale again.
      const [, upTo] = await rollPoints(session, [[0, 0.6], [0, 0.45]]);
      const grip = middleOf(await boxOf(session, '.poHoleEdge[data-step="0"][data-hole="0"][data-edge="to"]'));
      await dragTouch(session, grip, { x: grip.x, y: upTo.y });
      await expect.poll(() => markOf(session)).toBe("active");
      const [, downTo] = await rollPoints(session, [[0, 0.45], [0, 0.6]]);
      const grip2 = middleOf(await boxOf(session, '.poHoleEdge[data-step="0"][data-hole="0"][data-edge="to"]'));
      await dragTouch(session, grip2, { x: grip2.x, y: downTo.y });
      await expect.poll(() => markOf(session)).toBe("hole");
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);
      const stored = (await savedEntry(folder, true)).playOrder as PlayOrder;
      expect(stored.steps[0], "the covered mark is stored").toEqual({ page: 1, holes: [[0.4, 0.6]], marks: [0.5] });
      // Reopened, the hole deleted: the mark is back and the order is the default again (the field goes).
      await openOverview(session);
      expect(await markOf(session)).toBe("hole");
      await rollPoints(session, [[0, 0.5]]);
      await tap(session, '.poHole[data-step="0"][data-hole="0"]', { x: 0.3, y: 0.5 });
      await tap(session, byTestId("po-delete"));
      await expect.poll(() => markOf(session)).toBe("active");
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);
      await savedEntry(folder, false);
    },
    { writes: true },
  );
});

test("appendMiddleMark", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(undefined, pdf2Bytes);
  await withSheet(
    folder,
    async (session) => {
      await openOverview(session);
      await tap(session, byTestId("po-page-1"));
      // The old last page (page 2) gets its middle mark, the new last page only its top.
      await expect.poll(async () => (await shownOrder(session)).marks).toEqual([[0, 0], [1, 0], [1, 1], [2, 0]]);
      const [middle] = await rollPoints(session, [[1, 0.5]]);
      const mark = middleOf(await boxOf(session, '.poMark[data-step="1"][data-mark="1"]'));
      expect(Math.abs(mark.y - middle.y), "page 2's new mark at its middle").toBeLessThan(1);
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);
      expect((await savedEntry(folder, true)).playOrder).toEqual({
        version: 1,
        steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] }, { page: 1, marks: [0] }],
      });
    },
    { writes: true },
  );
});

test("endZoneRefusesMark", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    // The end zone covers the last page (equal pages: from its top).
    await rollPoints(session, [[2, 0.5]]);
    const zone = await boxOf(session, byTestId("po-end-zone"));
    const page3 = await boxOf(session, byTestId("po-roll-step-2"));
    for (const [a, b, what] of [[zone.x, page3.x, "left"], [zone.y, page3.y, "top"], [zone.width, page3.width, "width"], [zone.height, page3.height, "height"]] as const) {
      expect(Math.abs(a - b), `end zone ${what}`).toBeLessThan(2);
    }
    const before = (await shownOrder(session)).marks;
    await tap(session, byTestId("po-tool-mark"));
    await tapRoll(session, 2, 0.5);
    await expect(session.page.getByTestId("po-end-hint").textContent()).resolves.toBe("Hier ist das Ende schon zu sehen.");
    expect((await shownOrder(session)).marks, "no new mark").toEqual(before);
    await tap(session, byTestId("po-tool-mark"));
    // Page 2's middle mark dragged into the end zone stays where it was.
    const [grab, drop] = await rollPoints(session, [[1, 0.5], [2, 0.5]]);
    await dragTouch(session, grab, drop, 1);
    await settle();
    expect((await shownOrder(session)).marks, "marks unchanged").toEqual(before);
    const [middle] = await rollPoints(session, [[1, 0.5]]);
    const mark = middleOf(await boxOf(session, '.poMark[data-step="1"][data-mark="1"]'));
    expect(Math.abs(mark.y - middle.y), "page 2's mark still at its middle").toBeLessThan(1);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

test("removedLastStepMarkPale", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  const markOf = (session: SheetSession) =>
    session.page.locator('.poMark[data-step="1"][data-mark="1"]').evaluate((el) => (el as HTMLElement).dataset.inactive ?? "active");
  await withSheet(folder, async (session) => {
    await openOverview(session);
    expect(await markOf(session)).toBe("active");
    await tap(session, byTestId("po-step-remove-2"));
    // Page 2 is the last page now: its middle mark lies in the end zone (pale), kept.
    await expect.poll(() => markOf(session)).toBe("end");
    await tap(session, byTestId("po-page-3"));
    await expect.poll(() => markOf(session)).toBe("active");
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

/** One A4 page with thin black lines (0.75 pt) every 20 pt from 60 pt to 780 pt below the top. */
async function thinLinesPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let p = 0; p < 2; p++) {
    const page = doc.addPage([595, 842]);
    for (let top = 60; top <= 780; top += 20) {
      page.drawLine({ start: { x: 40, y: 842 - top }, end: { x: 555, y: 842 - top }, thickness: 0.75, color: rgb(0, 0, 0) });
    }
  }
  return doc.save({ useObjectStreams: false });
}

test("thinLinesVisible", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(undefined, await thinLinesPdf());
  await withSheet(folder, async (session) => {
    // A short window: the roll's pages are about a quarter of the viewer's, a single big downscale drops thin lines.
    await session.resizeContent(1200, 800);
    await expect.poll(() => session.page.locator("#sheetViewerWrapper[data-sheet-loaded='true']").count(), { timeout: 60_000 }).toBe(1);
    await openOverview(session);
    await settle();
    const rows = await session.page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="po-roll-step-0"] canvas');
      const context = canvas?.getContext("2d");
      if (!canvas || !context) throw new Error("no roll picture");
      const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
      const x0 = Math.round(width * 0.15);
      const x1 = Math.round(width * 0.85);
      const rowMean = (y: number) => {
        let sum = 0;
        for (let x = x0; x < x1; x++) sum += data[(y * width + x) * 4];
        return sum / (x1 - x0);
      };
      const result: { top: number; darkest: number }[] = [];
      for (let top = 60; top <= 780; top += 20) {
        const r = (top / 842) * height;
        let darkest = 255;
        for (let y = Math.max(0, Math.floor(r - 2)); y <= Math.min(height - 1, Math.ceil(r + 2)); y++) darkest = Math.min(darkest, rowMean(y));
        result.push({ top, darkest });
      }
      return { result, scale: width / 595 };
    });
    expect(rows.scale, "the roll picture is small").toBeLessThan(0.75);
    // Area-averaged down to about a quarter, a 1.5 px line is a clear grey; a dropped one stays white (255).
    const faint = rows.result.filter((row) => row.darkest > 225);
    expect(faint, "every thin line shows in the roll picture").toEqual([]);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

test("overviewPicturesAfterResize", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    const runs = () =>
      session.page.evaluate(() =>
        [...document.querySelectorAll<HTMLCanvasElement>(".poRollStep canvas")].map((c) => Number(c.dataset.drawnRun)),
      );
    const before = await runs();
    // Like turning a tablet with the overview open: the viewer draws every page again.
    await session.resizeContent(1000, 1400);
    await expect.poll(async () => (await runs()).every((run, i) => run > before[i]), { timeout: 30_000 }).toBe(true);
    // Each picture is painted from the page as drawn in the new run, not left blank or half drawn.
    const inked = await session.page.evaluate(() =>
      [...document.querySelectorAll<HTMLCanvasElement>(".poRollStep canvas")].map((canvas) => {
        const context = canvas.getContext("2d");
        if (!context) return 0;
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let inked = 0;
        for (let i = 0; i < data.length; i += 4) if (Math.min(data[i], data[i + 1], data[i + 2]) < 200) inked++;
        return inked / (data.length / 4);
      }),
    );
    for (const [i, share] of inked.entries()) expect(share, `inked share of roll picture ${i + 1}`).toBeGreaterThan(0.01);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

test("markSetMoveDelete", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(
    folder,
    async (session) => {
      await openOverview(session);
      // Set: three quarters of page 2 (page 3 is the end zone).
      await tap(session, byTestId("po-tool-mark"));
      await tapRoll(session, 1, 0.75);
      await expect.poll(async () => (await shownOrder(session)).marks).toContainEqual([1, 2]);
      await tap(session, byTestId("po-tool-mark"));
      // Move: page 1's mark from its middle to a quarter (grabbed at its line).
      const [grab, drop] = await rollPoints(session, [[0, 0.5], [0, 0.25]]);
      await dragTouch(session, grab, drop);
      // Delete: page 2's mark at its middle.
      await tapRoll(session, 1, 0.5);
      await tap(session, byTestId("po-delete"));
      await expect.poll(async () => (await shownOrder(session)).marks).toEqual([[0, 0], [1, 0], [1, 1], [2, 0]]);
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);
      expect((await savedEntry(folder, true)).playOrder, "the stored order").toEqual({
        version: 1,
        steps: [
          { page: 1, marks: [0.25] },
          { page: 2, marks: [0, 0.75] },
          { page: 3, marks: [0] },
        ],
      });
    },
    { writes: true },
  );
});

test("gapRefused", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    expect(await session.page.locator(".poGap").count(), "no gap in the default order").toBe(0);
    // Page 2 loses both marks: from page 1's middle to page 3's top lies one and a half screens.
    for (const label of ["page 2's top", "page 2's middle"]) {
      await rollPoints(session, [[1, 0.25]]);
      await tap(session, '.poMark[data-step="1"][data-mark="0"]', { x: 0.3, y: 0.5 });
      await tap(session, byTestId("po-delete"));
      await expect.poll(async () => (await shownOrder(session)).marks.filter(([step]) => step === 1).length, { message: label }).toBe(
        label === "page 2's top" ? 1 : 0,
      );
    }
    // One gap, shown on each page it crosses: page 1 from its middle, page 2 whole (it ends at page 3's top).
    const [from] = await rollPoints(session, [[0, 0.5], [1, 0.5]]);
    expect(await session.page.locator(".poGap").count(), "one area per page").toBe(2);
    const gap1 = await boxOf(session, ".poGap >> nth=0");
    const gap2 = await boxOf(session, ".poGap >> nth=1");
    const page1 = await boxOf(session, byTestId("po-roll-step-0"));
    const page2 = await boxOf(session, byTestId("po-roll-step-1"));
    expect(Math.abs(gap1.y - from.y), "the gap starts at page 1's middle").toBeLessThan(2);
    expect(Math.abs(gap1.y + gap1.height - (page1.y + page1.height)), "to page 1's end").toBeLessThan(2);
    expect(Math.abs(gap2.y - page2.y) + Math.abs(gap2.height - page2.height), "page 2 whole").toBeLessThan(3);
    expect(await session.page.getByTestId("po-gap-hint").count(), "no hint before Fertig").toBe(0);
    await tap(session, byTestId("po-done"));
    await expect(session.page.getByTestId("po-gap-hint").textContent()).resolves.toBe(
      "Zwischen zwei Blättermarken liegt mehr als ein Bildschirm. Bitte dort eine Blättermarke setzen.",
    );
    await settle();
    expect(await session.page.getByTestId("po-roll").count(), "the overview stays open").toBe(1);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

test("openCloseWritesNothing", { timeout: 10 * 60_000 }, async () => {
  for (const config of [undefined, { version: 1, sheets: { "a.pdf": { pageDividers: { "1": 0.62 }, playOrder: DS_ORDER } } }]) {
    const folder = newFolder(config);
    await withSheet(folder, async (session) => {
      await openOverview(session);
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);
      // Abbrechen, and the app bar's button (a cross in the mode).
      await openOverview(session);
      await tap(session, byTestId("po-cancel"));
      await overviewClosed(session);
      await openOverview(session);
      expect(await buttonIcon(session), "the button in the mode").toBe("mdi-close");
      await tap(session, byTestId("play-order-button"));
      await overviewClosed(session);
      expect(await buttonIcon(session), "the button outside the mode").toBe("mdi-playlist-edit");
      await settle();
      expect(await session.snackbarText(), `no notice (${config ? "stored order" : "no .config.json"})`).toBe("");
    });
  }
});

test("resetRemovesField", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder({ version: 1, sheets: { "a.pdf": { pageDividers: { "1": 0.62 }, playOrder: DS_ORDER } } });
  await withSheet(
    folder,
    async (session) => {
      await openOverview(session);
      expect((await shownOrder(session)).row, "the stored order").toEqual([1, 2, 1, 2]);
      await tap(session, byTestId("po-reset"));
      await expect.poll(() => shownOrder(session)).toMatchObject({ row: [1, 2, 3], roll: ["Seite 1", "Seite 2", "Seite 3"], holes: [] });
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);
      const entry = await savedEntry(folder, false);
      expect(entry.pageDividers, "the dividers stay").toEqual({ "1": 0.62 });
      // The default roll plays, with the stored divider.
      const model = modelRoll(defaultPlayOrder(3, { 1: 0.62 }), await session.pageSizes());
      for (let k = 0; k <= model.lastIndex; k++) {
        if (k > 0) await session.pressNext();
        expect(await session.pieces(), `pieces at mark ${k} of the default roll`).toEqual(piecesOf(screenLayout(model, k)));
      }
    },
    { writes: true },
  );
});

test("damagedReplacedOnDone", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith({ version: 1, steps: [{ page: 9 }] }));
  await withSheet(
    folder,
    async (session) => {
      await expectNotice(session, playOrderDamagedText);
      await openOverview(session);
      expect(await session.page.getByTestId("po-replace-hint").textContent()).toBe(
        "Der gespeicherte Ablauf ist beschädigt und wird beim Speichern ersetzt.",
      );
      expect((await shownOrder(session)).row, "starts with the default").toEqual([1, 2, 3]);
      await tap(session, byTestId("po-done"));
      await overviewClosed(session);
      await savedEntry(folder, false);
      // Opened again: the order now plays as it is, nothing to replace.
      await openOverview(session);
      expect(await session.page.getByTestId("po-replace-hint").count(), "no hint any more").toBe(0);
      await tap(session, byTestId("po-cancel"));
      await overviewClosed(session);
    },
    { writes: true },
  );
});

test("unreadableConfig", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder("{ broken");
  await withSheet(folder, async (session) => {
    const button = session.page.getByTestId("play-order-button");
    await expect.poll(() => button.isEnabled(), { timeout: 30_000 }).toBe(true);
    await tap(session, byTestId("play-order-button"));
    const prefix = playOrderLoadFailedText(".config.json", "", false);
    const text = await expectNoticeStartingWith(session, prefix);
    expect(text.length, "the notice names the reason").toBeGreaterThan(prefix.length);
    await settle();
    expect(await session.page.getByTestId("po-roll").count(), "no overview").toBe(0);
    expect(await buttonIcon(session), "the mode stays off").toBe("mdi-playlist-edit");
  });
});

test("newerOrderNotEditable", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith({ version: 2 }));
  await withSheet(folder, async (session) => {
    await expectNotice(session, playOrderNewerText);
    await tap(session, byTestId("play-order-button"));
    await expectNotice(session, playOrderNewerText);
    expect(await session.page.getByTestId("po-roll").count(), "no overview").toBe(0);
    expect(await buttonIcon(session), "the mode stays off").toBe("mdi-playlist-edit");
  });
});

test("excludesPencil", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    const button = session.page.getByTestId("play-order-button");
    await openOverview(session);
    expect(await session.editButtonEnabled(), "the pencil in the mode").toBe(false);
    // Arrow keys and taps on the right half turn nothing in the mode.
    await session.pressKey("ArrowRight");
    const roll = await boxOf(session, byTestId("po-roll"));
    await tapAt(session, { x: roll.x + roll.width * 0.9, y: roll.y + roll.height * 0.5 });
    await settle();
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
    expect(await session.rollMark(), "nothing turned in the mode").toBe(0);
    expect(await session.editButtonEnabled(), "the pencil after the mode").toBe(true);
    // The pen on hides the overview's button; it is back once the pen is off.
    await session.toggleEdit();
    expect(await button.count(), "the button with the pen on").toBe(0);
    await session.toggleEdit();
    expect(await button.isEnabled(), "the button after the pen").toBe(true);
  });
});

// --- the preview of every press below the roll ---

type FrameShot = { mark: number; width: number; height: number; data: number[]; fresh: { top: number; height: number }[]; scale: number };

/** Every preview frame: its pixels, the part new with its press (screen px) and its scale (frame px per screen px). */
async function previewFramesShown(session: SheetSession): Promise<FrameShot[]> {
  await boxOf(session, byTestId("po-preview"));
  await settle();
  return session.page.evaluate(() =>
    [...document.querySelectorAll<HTMLCanvasElement>('[data-testid^="po-preview-frame-"]')].map((canvas) => {
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no frame context");
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      return {
        mark: Number(canvas.dataset.markIndex),
        width: canvas.width,
        height: canvas.height,
        data: Array.from(image.data),
        fresh: JSON.parse(canvas.dataset.fresh ?? "[]"),
        scale: Number(canvas.dataset.scale),
      };
    }),
  );
}

/** Mean of channel `c` over rows [y0, y1) of a frame, inside the middle 80 % of its width. */
function frameMean(frame: FrameShot, c: number, y0: number, y1: number): number {
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(frame.height, Math.ceil(y1)); y++) {
    for (let x = Math.round(frame.width * 0.1); x < Math.round(frame.width * 0.9); x++) {
      sum += frame.data[(y * frame.width + x) * 4 + c];
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

test("previewCountsPresses", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith(DS_ORDER));
  await withSheet(folder, async (session) => {
    await openOverview(session);
    const frames = await previewFramesShown(session);
    const labels = await session.page.locator(".poPreviewLabel").allTextContents();
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
    // As the viewer turns: press until the mark no longer changes.
    let presses = 0;
    for (;;) {
      const before = await session.rollMark();
      await session.pressNext();
      if ((await session.rollMark()) === before) break;
      presses++;
    }
    expect(frames.map((frame) => frame.mark), "one frame per press and the start").toEqual([...Array(presses + 1).keys()]);
    expect(labels.map((label) => label.trim())).toEqual(["Start", ...[...Array(presses).keys()].map((k) => `Druck ${k + 1}`)]);
  });
});

test("previewMatchesViewer", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith(DS_ORDER));
  await withSheet(folder, async (session) => {
    await openOverview(session);
    const frames = await previewFramesShown(session);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
    fs.mkdirSync(path.join(diffDir, "previewMatchesViewer"), { recursive: true });
    for (const frame of frames) {
      if (frame.mark > 0) await session.pressNext();
      expect(await session.rollMark()).toBe(frame.mark);
      const screen = await session.captureScreen();
      // The screen scaled to the frame's size (box average), compared outside the tinted part and the app bar's shadow.
      const fresh = (y: number) => frame.fresh.some((band) => y >= band.top * frame.scale - 1 && y < (band.top + band.height) * frame.scale + 1);
      const step = 1 / frame.scale;
      const scaled: Img = { width: frame.width, height: frame.height, data: new Uint8Array(frame.width * frame.height * 4) };
      let sum = 0;
      let count = 0;
      for (let y = 0; y < frame.height; y++) {
        for (let x = 0; x < frame.width; x++) {
          const px = [0, 0, 0];
          let n = 0;
          for (let sy = Math.floor(y * step); sy < Math.min(screen.height, Math.floor((y + 1) * step)); sy++) {
            for (let sx = Math.floor(x * step); sx < Math.min(screen.width, Math.floor((x + 1) * step)); sx++) {
              const i = (sy * screen.width + sx) * 4;
              px[0] += screen.data[i];
              px[1] += screen.data[i + 1];
              px[2] += screen.data[i + 2];
              n++;
            }
          }
          const o = (y * frame.width + x) * 4;
          for (let c = 0; c < 3; c++) scaled.data[o + c] = n > 0 ? px[c] / n : 255;
          scaled.data[o + 3] = 255;
          if (fresh(y) || y < SHADOW_ROWS * frame.scale + 1) continue;
          for (let c = 0; c < 3; c++) sum += Math.abs(scaled.data[o + c] - frame.data[o + c]);
          count += 3;
        }
      }
      const mean = sum / count;
      if (mean > 12) {
        const shot: Img = { width: frame.width, height: frame.height, data: Uint8Array.from(frame.data) };
        fs.writeFileSync(path.join(diffDir, "previewMatchesViewer", `frame-${frame.mark}.png`), encodePng(sideBySide(scaled, shot)));
      }
      expect(mean, `frame ${frame.mark}: mean difference to the viewer per channel`).toBeLessThanOrEqual(12);
    }
  });
});

test("previewFollowsEdit", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    const before = await previewFramesShown(session);
    expect(before.length, "default roll of three pages: start and four presses").toBe(5);
    // A hole over most of page 2: fewer presses, without closing the overview.
    await tap(session, byTestId("po-tool-hole"));
    const [from, to] = await rollPoints(session, [[1, 0.1], [1, 0.9]]);
    await dragTouch(session, from, to);
    await expect.poll(async () => (await shownOrder(session)).holes).toEqual([[1, 0]]);
    const after = await previewFramesShown(session);
    expect(after.length, "frames after the hole").toBeLessThan(before.length);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

test("previewTintsNew", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    await openOverview(session);
    const [start, first] = await previewFramesShown(session);
    expect(start.fresh, "the start has nothing new").toEqual([]);
    expect(first.fresh.length, "press 1 shows something new").toBeGreaterThan(0);
    const band = first.fresh[0];
    const [y0, y1] = [band.top * first.scale + 2, (band.top + band.height) * first.scale - 2];
    // Teal over the page: green above red there, not in the start frame's same rows.
    expect(frameMean(first, 1, y0, y1) - frameMean(first, 0, y0, y1), "press 1 tinted").toBeGreaterThan(10);
    expect(Math.abs(frameMean(start, 1, y0, y1) - frameMean(start, 0, y0, y1)), "start not tinted").toBeLessThan(4);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});

test("previewFollowsWidthOnlyResize", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder();
  await withSheet(folder, async (session) => {
    // Landscape: the pages fit the height, so a wider window keeps every page size and only the sheet area grows.
    await session.resizeContent(1600, 1000);
    await expect.poll(() => session.page.locator("#sheetViewerWrapper[data-sheet-loaded='true']").count(), { timeout: 60_000 }).toBe(1);
    const sizesBefore = await session.pageSizes();
    await openOverview(session);
    const aspect = () =>
      session.page.evaluate(() => {
        const frame = document.querySelector<HTMLCanvasElement>('[data-testid="po-preview-frame-0"]');
        const area = document.querySelector<HTMLElement>(".pieceEditors");
        if (!frame || !area) throw new Error("no frame or sheet area");
        const screenHeight = frame.height / Number(frame.dataset.scale) / Math.min(2, window.devicePixelRatio || 1);
        return { frame: frame.width / frame.height, area: area.clientWidth / screenHeight };
      });
    await boxOf(session, byTestId("po-preview-frame-0"));
    const before = await aspect();
    expect(Math.abs(before.frame - before.area), "frame as wide as the sheet area").toBeLessThan(0.02);
    await session.resizeContent(1900, 1000);
    await settle();
    expect(await session.pageSizes(), "page sizes unchanged").toEqual(sizesBefore);
    await expect.poll(async () => {
      const after = await aspect();
      return Math.abs(after.frame - after.area) < 0.02 && after.frame > before.frame + 0.05;
    }, { timeout: 30_000 }).toBe(true);
    await tap(session, byTestId("po-cancel"));
    await overviewClosed(session);
  });
});
