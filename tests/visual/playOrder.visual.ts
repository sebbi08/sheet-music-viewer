import fs from "node:fs";
import path from "node:path";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { afterEach, beforeAll, expect, test } from "vitest";
import { saveMarkupToFile } from "../../src/pdfMarkup/markupFile";
import {
  buildRoll,
  defaultPlayOrder,
  indexAtOrBefore,
  type PlayOrder,
  playOrderDamagedText,
  playOrderNewerText,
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

let app: AppUnderTest;
/** Three ruled pages, each with its markup texts (saved into the PDF the way the app saves them). */
let pdfBytes: Uint8Array;
/** Everything a test created: removed after each test, also when it failed. */
const cleanups: (() => Promise<void> | void)[] = [];

beforeAll(async () => {
  app = await currentApp();
  pdfBytes = await markedPdf(3);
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

/** A fresh folder with `a.pdf` and, if given, `.config.json`. */
function newFolder(config?: unknown): string {
  const folder = newWorkFolder();
  fs.writeFileSync(path.join(folder, "a.pdf"), pdfBytes);
  if (config !== undefined) fs.writeFileSync(configPath(folder), JSON.stringify(config, null, 2));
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

/** Opens `a.pdf` of `folder`, runs `script`, closes the app; no network request, the folder's files unchanged. */
async function withSheet(folder: string, script: (session: SheetSession) => Promise<void>): Promise<void> {
  const before = folderBytes(folder);
  const session = await openSheet(app, folder, "a.pdf");
  try {
    await script(session);
    expect(session.networkRequests(), "network requests").toEqual([]);
  } finally {
    await session.close();
  }
  expectUnchanged(folder, before);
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

const modulo = (value: number, size: number) => ((value % size) + size) % size;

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
  const top = modulo(roll.length, H);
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
  const kept = new Array<boolean>(height).fill(true);
  const drop = (start: number, end: number) => {
    for (let y = Math.floor(start) - 1; y <= Math.ceil(end) + 1; y++) kept[modulo(y, height)] = false;
  };
  const a = roll.marks[from];
  const m = roll.marks[to];
  if (m - a >= H - 0.5) return kept.fill(false);
  const start = modulo(a, H);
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
    const viewer = await viewerOf(session, "dsExamplePressByPress", [1, 2]);
    expect(await session.snackbarText(), "no notice for a stored order that fits").toBe("");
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
  });
});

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

test("pencilAfterJump", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(configWith(DS_ORDER));
  await withSheet(folder, async (session) => {
    const view1 = await session.captureView(1);
    const view2 = await session.captureView(2);
    for (let k = 1; k <= 3; k++) await session.pressNext();
    expect(await session.rollMark()).toBe(3);
    // The step that begins at the screen top is page 1 from the Segno: the pencil edits page 1, shown whole.
    await session.toggleEdit();
    expect(await session.currentPage(), "page edited").toBe(1);
    const edit = await session.captureEdit(1);
    expect(diffRatio(edit.with, view1.with).ratio, "edit canvas = page 1 with its markup").toBeLessThanOrEqual(MAX_DIFF);
    expect(diffRatio(edit.with, view2.with).ratio, "not page 2").toBeGreaterThan(MAX_DIFF);
    expect(await session.pieces(), "page 1 whole while editing").toEqual([
      { page: 1, src: [0, oneDecimal((await session.pageSizes())[1].height)], screen: 0 },
    ]);
    await session.toggleEdit();
    // Back at the mark at that page part: the Segno.
    expect(await session.rollMark(), "mark after the pencil").toBe(4);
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
