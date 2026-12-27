import fs from "node:fs";
import path from "node:path";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { afterEach, beforeAll, expect, test } from "vitest";
import { saveMarkupToFile } from "../../src/pdfMarkup/markupFile";
import { makePdf, makePng } from "../pdfMarkup/fixtures";
import { repoRoot } from "./corpus";
import { type AppUnderTest, buildAppAtRef, currentApp, openSheet, type SheetSession } from "./electronDriver";
import { diffRatio, encodePng, type Img, sideBySide } from "./imageCompare";

/**
 * Every sheet is shown as a roll of its pages (spec 2026-12-27): without a stored play order the default roll
 * must look exactly like the viewer before it. The app built at `PLAY_ORDER_BASELINE_REF` (default 02db1ee,
 * the last release before the roll) and the current app open the same sheet on synthetic folders below
 * test-results/visual/work/ (no corpus needed); the sheet area is compared after every press forward to the
 * end (one press more) and back to the start (one press more). A failing screen writes
 * old | new | diff to test-results/visual/diff/sameAsBefore/<case>/.
 * The driver's default `SMV_DISABLE_BULK_MIGRATION=1` lets every folder count as migrated.
 */
const workDir = path.join(repoRoot, "test-results", "visual", "work");
const diffDir = path.join(repoRoot, "test-results", "visual", "diff", "sameAsBefore");
const BASELINE_REF = process.env.PLAY_ORDER_BASELINE_REF ?? "02db1ee";
/** Share of pixels that may differ per screen (anti-aliasing at a cut). */
const MAX_DIFF = 0.001;

let oldApp: AppUnderTest;
let newApp: AppUnderTest;
/** Everything a test created: removed after each test, also when it failed. */
const cleanups: (() => Promise<void> | void)[] = [];

beforeAll(async () => {
  oldApp = await buildAppAtRef(BASELINE_REF);
  newApp = await currentApp();
}, 30 * 60_000);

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

/**
 * `pages` A4 pages, each full of lines naming the page and line, so every part of a page differs from the
 * others (a piece at the wrong place shows).
 */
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

/** A fresh folder below workDir with `a.pdf` = `pdf` and, if given, `.config.json`; removed after the test. */
function newFolder(pdf: Uint8Array, config?: unknown): string {
  fs.mkdirSync(workDir, { recursive: true });
  const folder = fs.mkdtempSync(path.join(workDir, "same-as-before-"));
  cleanups.push(() => {
    if (!isBelow(fs.realpathSync(workDir), fs.realpathSync(folder))) throw new Error(`not a work folder: ${folder}`);
    fs.rmSync(folder, { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(folder, "a.pdf"), pdf);
  if (config !== undefined) fs.writeFileSync(path.join(folder, ".config.json"), JSON.stringify(config, null, 2));
  return folder;
}

/** The bytes of the PDF and of `.config.json` (null while there is none). */
function folderBytes(folder: string): { pdf: Buffer; config: Buffer | null } {
  const config = path.join(folder, ".config.json");
  return { pdf: fs.readFileSync(path.join(folder, "a.pdf")), config: fs.existsSync(config) ? fs.readFileSync(config) : null };
}

/** A screen and where the red marks are on it (null: hidden); the marks are too small for the pixel threshold. */
type Shot = { label: string; img: Img; marksTop: number | null };
/** What a case does in an open sheet; `shot` captures the sheet area under a label. */
type Script = (session: SheetSession, shot: (label: string) => Promise<void>) => Promise<void>;

/** Every press forward to the end and one more, then back to the start and one more, each captured. */
const forwardAndBack = (presses: number): Script => async (session, shot) => {
  await shot("start");
  for (let i = 1; i <= presses; i++) {
    await session.pressNext();
    await shot(`next ${i}`);
  }
  for (let i = 1; i <= presses; i++) {
    await session.pressPrev();
    await shot(`back ${i}`);
  }
};

/** Opens `a.pdf` of `folder` in `app`, runs `script` and closes the app; the PDF and `.config.json` stay as they were. */
async function run(app: AppUnderTest, folder: string, script: Script, loadedMarker: boolean): Promise<Shot[]> {
  const before = folderBytes(folder);
  const session = await openSheet(app, folder, "a.pdf", { loadedMarker });
  const shots: Shot[] = [];
  try {
    await script(session, async (label) => {
      shots.push({ label, img: await session.captureScreen(), marksTop: await session.marksTop() });
    });
    expect(session.networkRequests(), "network requests").toEqual([]);
  } finally {
    await session.close();
  }
  const after = folderBytes(folder);
  expect(after.pdf.equals(before.pdf), "PDF bytes unchanged").toBe(true);
  const sameConfig = after.config === null ? before.config === null : before.config !== null && after.config.equals(before.config);
  expect(sameConfig, ".config.json unchanged (or still missing)").toBe(true);
  return shots;
}

/** Runs `script` in the old and the new app and compares every screen. */
async function compareApps(name: string, folder: string, script: Script): Promise<void> {
  const oldShots = await run(oldApp, folder, script, true);
  const newShots = await run(newApp, folder, script, false);
  expect(newShots.map((s) => s.label), "screens").toEqual(oldShots.map((s) => s.label));
  const failures: string[] = [];
  fs.rmSync(path.join(diffDir, name), { recursive: true, force: true });
  oldShots.forEach((old, i) => {
    const marks = newShots[i].marksTop;
    if ((old.marksTop === null) !== (marks === null) || Math.abs((old.marksTop ?? 0) - (marks ?? 0)) > 0.5) {
      failures.push(`${old.label}: red marks at ${old.marksTop} vs ${marks}`);
    }
    const current = newShots[i].img;
    if (old.img.width !== current.width || old.img.height !== current.height) {
      failures.push(`${old.label}: size ${old.img.width}x${old.img.height} vs ${current.width}x${current.height}`);
      return;
    }
    const { ratio, diff } = diffRatio(old.img, current);
    if (ratio > MAX_DIFF) {
      failures.push(`${old.label}: ${(ratio * 100).toFixed(3)} % of the pixels differ`);
      fs.mkdirSync(path.join(diffDir, name), { recursive: true });
      const file = path.join(diffDir, name, `${String(i).padStart(2, "0")}-${old.label.replace(/\s+/g, "-")}.png`);
      fs.writeFileSync(file, encodePng(sideBySide(old.img, current, diff)));
    }
  });
  expect(failures, `screens that differ (diffs in ${path.join(diffDir, name)})`).toEqual([]);
}

test("threePagesNoDividers", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(await ruledPdf(3));
  // States 1, 1.5, 2, 2.5, 3: four presses reach the end, a fifth does nothing.
  await compareApps("threePagesNoDividers", folder, forwardAndBack(5));
});

test("threePagesWithDividers", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(await ruledPdf(3), { version: 1, sheets: { "a.pdf": { pageDividers: { "1": 0.7, "2": 0.3 } } } });
  await compareApps("threePagesWithDividers", folder, forwardAndBack(5));
});

test("penMode", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(await ruledPdf(3), { version: 1, sheets: { "a.pdf": { pageDividers: { "1": 0.7, "2": 0.3 } } } });
  // The edit toolbar fades in; both apps get the same time before a screen in pen mode.
  const penShot = async (session: SheetSession, shot: (label: string) => Promise<void>, label: string) => {
    await session.toggleEdit();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await shot(label);
    await session.toggleEdit();
  };
  await compareApps("penMode", folder, async (session, shot) => {
    // The red marks of the page edited (page 1: at the divider 0.7), above the edit canvas.
    await penShot(session, shot, "pen on page 1");
    await shot("after pen on page 1");
    // In the first step of the turn 1 -> 2 the pen edits page 2 (marks at 0.3) and comes back to page 2.
    await session.pressNext();
    await penShot(session, shot, "pen from the turn 1 -> 2");
    await shot("after pen from the turn 1 -> 2");
    await session.pressNext();
    await session.pressNext();
    // The last page has no red marks.
    await penShot(session, shot, "pen on page 3");
    await shot("after pen on page 3");
  });
});

test("onePage", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(await ruledPdf(1));
  // No press changes the screen.
  await compareApps("onePage", folder, forwardAndBack(2));
});

test("markupOnPage2", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(await ruledPdf(3));
  // Saved the way the app saves it; a red box low on the page shows in both steps of the turn 1 -> 2 and on page 2.
  const box = (top: number) => ({ type: "Rect", left: 150, top, width: 200, height: 120, angle: 0, scaleX: 1, scaleY: 1, fill: "red" });
  const saved = await saveMarkupToFile({
    path: path.join(folder, "a.pdf"),
    pages: [
      {
        page: 2,
        payload: { version: 1, width: 595, height: 842, fabric: { version: "7", objects: [box(150), box(600)] } },
        pngBase64: Buffer.from(makePng(200, 120)).toString("base64"),
      },
    ],
  });
  expect(saved).toEqual({ status: "pdf" });
  await compareApps("markupOnPage2", folder, forwardAndBack(5));
});

test("resizeInHalfStep", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(await ruledPdf(3), { version: 1, sheets: { "a.pdf": { pageDividers: { "1": 0.7 } } } });
  await compareApps("resizeInHalfStep", folder, async (session, shot) => {
    await session.pressNext();
    await shot("state 1");
    await session.resizeContent(1000, 1400);
    await shot("state 1 after the resize");
    await forwardAndBack(4)(session, shot);
  });
});

test("fivePagesFitTheWidth", { timeout: 10 * 60_000 }, async () => {
  const folder = newFolder(await ruledPdf(5));
  // At 701 px the A4 page fits the width: its height is fractional (842 · 701/595 ≈ 992.003 px), so roll positions
  // summed from it lie a rounding step off the multiples of the screen height; no state may show a page off screen.
  await compareApps("fivePagesFitTheWidth", folder, async (session, shot) => {
    await session.resizeContent(701, 1600);
    // States 1, 1.5, …, 5: eight presses reach the end, a ninth does nothing.
    await forwardAndBack(9)(session, shot);
  });
});
