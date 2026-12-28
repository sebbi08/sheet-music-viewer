import { expect, test } from "vitest";
import {
  buildRoll, currentPageMarker, defaultPlayOrder, endZoneStart, fitsPdf, gapViolations, indexAtOrBefore,
  isDefaultPlayOrder, markState, nextIndex, normalizePlayOrder, parsePlayOrder, playOrderDamagedText, playOrderLoadFailedText,
  playOrderNewerText, playOrderSaveFailedText, prevIndex, rollPointAt, rollPositionOf, screenLayout, type PlayOrder,
} from "../src/playOrder";

const h = (heights: Record<number, number> = {}) => (p: number) => heights[p] ?? 100;
const ds: PlayOrder = { version: 1, steps: [
  { page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] },
  { page: 1, holes: [[0, 0.5]], marks: [0.5] }, { page: 2, marks: [0, 0.5] } ] };

test("dsExampleRoll", () => {
  const roll = buildRoll(ds, h(), 100);
  expect(roll.length).toBe(350);
  expect(roll.marks).toEqual([0, 50, 100, 150, 200, 250, 300]);
  expect(roll.lastIndex).toBe(5);
  expect(roll.seams).toEqual([200]);
});
test("dsExampleScreens", () => {
  const roll = buildRoll(ds, h(), 100);
  expect(screenLayout(roll, 3)).toEqual({ pieces: [
    { page: 2, step: 1, srcTop: 50, srcBottom: 100, screenTop: 50 },
    { page: 1, step: 2, srcTop: 50, srcBottom: 100, screenTop: 0 } ], stripAt: 50, nextMarkAt: null, seams: [0] });
  expect(screenLayout(roll, 5).pieces).toEqual([
    { page: 2, step: 3, srcTop: 0, srcBottom: 50, screenTop: 50 },
    { page: 2, step: 3, srcTop: 50, srcBottom: 100, screenTop: 0 } ]);
  expect(nextIndex(roll, 5)).toBe(5);
  expect(prevIndex(roll, 0)).toBe(0);
});
test("defaultRollIsToday", () => {
  const order = defaultPlayOrder(3, { 1: 0.7 });
  expect(order.steps).toEqual([{ page: 1, marks: [0.7] }, { page: 2, marks: [0, 0.5] }, { page: 3, marks: [0] }]);
  const roll = buildRoll(order, h(), 100);
  expect(roll.marks).toEqual([0, 70, 100, 150, 200]);
  expect(roll.lastIndex).toBe(4);
  expect(screenLayout(roll, 0)).toEqual({ pieces: [{ page: 1, step: 0, srcTop: 0, srcBottom: 100, screenTop: 0 }], stripAt: null, nextMarkAt: 70, seams: [] });
  expect(screenLayout(roll, 1)).toMatchObject({ stripAt: 70, nextMarkAt: null, pieces: [
    { page: 1, srcTop: 70, srcBottom: 100, screenTop: 70 }, { page: 2, srcTop: 0, srcBottom: 70, screenTop: 0 } ] });
  expect([0, 1, 2, 3, 4].map((k) => currentPageMarker(roll, k))).toEqual([1, 1.5, 2, 2.5, 3]);
  expect(roll.seams).toEqual([]);
});
test("singlePageHasNoTurn", () => { const roll = buildRoll(defaultPlayOrder(1, {}), h(), 100); expect(roll.lastIndex).toBe(0); });
test("mixedHeightsPadToScreen", () => {
  const roll = buildRoll(defaultPlayOrder(3, {}), h({ 2: 80 }), 100);
  expect(roll.segments.find((s) => s.page === 0)).toMatchObject({ rollStart: 180, rollEnd: 200 });
  expect(roll.marks).toContain(200);
});
test("codaDirectlyBelow", () => {
  const roll = buildRoll({ version: 1, steps: [{ page: 2, holes: [[0.5, 1]] }, { page: 3, marks: [0, 0.5] }] }, h(), 100);
  expect(screenLayout(roll, 0).pieces).toEqual([
    { page: 2, step: 0, srcTop: 0, srcBottom: 50, screenTop: 0 },
    { page: 3, step: 1, srcTop: 0, srcBottom: 50, screenTop: 50 } ]);
  expect(roll.seams).toEqual([50]);
});
test("stepAllHole", () => {
  const roll = buildRoll({ version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, holes: [[0, 1]] }, { page: 3, marks: [0, 0.5] }] }, h(), 100);
  expect(roll.length).toBe(200);
  expect(roll.seams).toEqual([100]);
});
test("rollEndingInHole", () => {
  const roll = buildRoll({ version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, holes: [[0.5, 1]], marks: [0] }] }, h(), 100);
  expect(roll.length).toBe(150);
  expect(roll.lastIndex).toBe(1);
  expect(screenLayout(roll, 1).pieces.map((p) => p.page)).toEqual([1, 2]);
});
test("gapViolations", () => {
  const roll = buildRoll({ version: 1, steps: [{ page: 1 }, { page: 2 }] }, h(), 100);
  expect(gapViolations(roll)).toEqual([{ from: 0, to: 200 }]);
  expect(gapViolations(buildRoll(ds, h(), 100))).toEqual([]);
});
test("indexAtOrBefore", () => {
  const roll = buildRoll(defaultPlayOrder(3, {}), h(), 100);
  expect(indexAtOrBefore(roll, 100)).toBe(2);
});
test("parsePlayOrder", () => {
  expect(parsePlayOrder(undefined)).toEqual({ kind: "none" });
  expect(parsePlayOrder({ version: 2, steps: [] })).toEqual({ kind: "newer" });
  expect(parsePlayOrder({ version: 1, steps: [] })).toEqual({ kind: "damaged" });
  expect(parsePlayOrder({ version: 1, steps: [{ page: 1, marks: [0.12345, 0.5, 0.5] }] }))
    .toEqual({ kind: "ok", order: { version: 1, steps: [{ page: 1, marks: [0.123, 0.5] }] } });
});
test("normalizeHolesAndMarks", () => {
  expect(normalizePlayOrder({ version: 1, steps: [{ page: 1, holes: [[0.4, 0.6], [0.5, 0.8], [0.9, 0.9]], marks: [0.8, 0.4, 0.7, 0.7] }] }))
    .toEqual({ version: 1, steps: [{ page: 1, holes: [[0.4, 0.8]], marks: [0.4, 0.7, 0.8] }] });
});
test("normalizeKeepsCoveredMarks", () => {
  expect(normalizePlayOrder({ version: 1, steps: [{ page: 1, holes: [[0.4, 0.6]], marks: [0.5, 0.7] }] }))
    .toEqual({ version: 1, steps: [{ page: 1, holes: [[0.4, 0.6]], marks: [0.5, 0.7] }] });
});
test("buildRollSkipsCoveredMarks", () => {
  const order: PlayOrder = { version: 1, steps: [{ page: 1, holes: [[0.4, 0.6]], marks: [0.5] }, { page: 2, marks: [0] }] };
  const roll = buildRoll(order, h(), 100);
  // Step 0 is 80 high (0.2 cut out), step 1 starts at 80; no stop at the hole edge (40).
  expect(roll.marks).toEqual([0, 80]);
  expect(rollPositionOf(roll, { step: 0, y: 0.5 })).toBeNull();
  expect(rollPositionOf(roll, { step: 0, y: 0.3 })).toBeCloseTo(30);
  expect(rollPositionOf(roll, { step: 0, y: 0.4 })).toBeCloseTo(40);
  expect(rollPositionOf(roll, { step: 0, y: 0.6 })).toBeCloseTo(40);
  expect(rollPositionOf(roll, { step: 0, y: 0.8 })).toBeCloseTo(60);
  expect(rollPositionOf(roll, { step: 1, y: 0.5 })).toBeCloseTo(130);
});
test("storedCoveredMarkPlaysWithoutStop", () => {
  const order: PlayOrder = { version: 1, steps: [
    { page: 1, marks: [0.5] }, { page: 2, holes: [[0.2, 0.6]], marks: [0, 0.4, 0.8] }, { page: 3, marks: [0] } ] };
  const read = parsePlayOrder(order);
  expect(read).toEqual({ kind: "ok", order });
  const roll = buildRoll(order, h(), 100);
  expect(roll.marks).toEqual([0, 50, 100, 140, 160]);
  expect(nextIndex(roll, 1)).toBe(2);
  expect(nextIndex(roll, 2)).toBe(3);
});
test("endZoneStartIsLastPageStart", () => {
  const roll = buildRoll(defaultPlayOrder(3, {}), h(), 100);
  expect(endZoneStart(roll)).toBe(200);
});
test("markStateEnd", () => {
  const order: PlayOrder = { version: 1, steps: [
    { page: 1, holes: [[0.6, 0.8]], marks: [0.5, 0.7] }, { page: 2, marks: [0, 0.5] }, { page: 3, marks: [0, 0.5] } ] };
  const roll = buildRoll(order, h(), 100);
  expect(endZoneStart(roll)).toBe(180);
  expect(markState(roll, order, 2, 1)).toBe("end");
  expect(markState(roll, order, 2, 0)).toBe("active");
  expect(markState(roll, order, 1, 1)).toBe("active");
  expect(markState(roll, order, 0, 0)).toBe("active");
  expect(markState(roll, order, 0, 1)).toBe("hole");
  // A mark exactly at the end zone's start stays active and reachable.
  expect(nextIndex(roll, roll.marks.indexOf(130))).toBe(roll.marks.indexOf(180));
});
test("gapIgnoresCoveredMarks", () => {
  const without: PlayOrder = { version: 1, steps: [{ page: 1, holes: [[0.1, 0.9]] }, { page: 2 }, { page: 3, marks: [0] }] };
  const covered: PlayOrder = { version: 1, steps: [{ page: 1, holes: [[0.1, 0.9]], marks: [0.5] }, { page: 2 }, { page: 3, marks: [0] }] };
  const a = gapViolations(buildRoll(without, h(), 100));
  expect(a).toEqual([{ from: 0, to: 120 }]);
  expect(gapViolations(buildRoll(covered, h(), 100))).toEqual(a);
});
test("fitsPdfAndDefault", () => {
  expect(fitsPdf(ds, 2)).toBe(true);
  expect(fitsPdf(ds, 1)).toBe(false);
  expect(isDefaultPlayOrder(defaultPlayOrder(3, { 2: 0.3 }), 3, { 2: 0.3 })).toBe(true);
  expect(isDefaultPlayOrder(ds, 2, {})).toBe(false);
});
test("rollPointAt", () => { expect(rollPointAt(buildRoll(ds, h(), 100), 225)).toEqual({ step: 2, y: 0.75 }); });
test("texts", () => {
  expect(playOrderSaveFailedText("Kaputt.")).toBe("Der Ablauf konnte nicht gespeichert werden: Kaputt. Er gilt nur, bis das Blatt geschlossen wird.");
  expect(playOrderDamagedText).toBe("Der gespeicherte Ablauf passt nicht zu diesem Blatt und wird nicht verwendet. Es wird der Reihe nach geblättert.");
  expect(playOrderNewerText).toBe("Der Ablauf dieses Blatts stammt von einer neueren Version der App. Bitte die App aktualisieren; bis dahin wird der Reihe nach geblättert.");
  expect(playOrderLoadFailedText("a.json", "kaputt", true)).toBe("Der Ablauf kann nicht bearbeitet werden: „a.json“ stammt von einer neueren Version der App. Bitte die App aktualisieren.");
  expect(playOrderLoadFailedText("a.json", "kaputt", false)).toBe("Der Ablauf kann nicht bearbeitet werden: „a.json“ kann nicht gelesen werden: kaputt");
  expect(playOrderSaveFailedText("Kaputt")).toBe("Der Ablauf konnte nicht gespeichert werden: Kaputt. Er gilt nur, bis das Blatt geschlossen wird.");
});

/**
 * Page heights in the app are fractional px (842 · (clientWidth / 595) when a page fits the width): summed roll
 * positions can sit one rounding step below a multiple of the screen height. Each layout must still be the one of
 * exact heights (`ref`, the same pages at heights that are exact in binary), scaled.
 */
function expectLikeExact(order: PlayOrder, height: (p: number) => number, H: number, ref: (p: number) => number, refH: number) {
  const roll = buildRoll(order, height, H);
  const exact = buildRoll(order, ref, refH);
  const scale = H / refH;
  const near = (value: number | null, expected: number | null) =>
    value === null || expected === null ? value === expected : Math.abs(value - expected * scale) < 1e-6 * H;
  expect(roll.marks.length).toBe(exact.marks.length);
  expect(roll.lastIndex).toBe(exact.lastIndex);
  for (let k = 0; k <= exact.lastIndex; k++) {
    const got = screenLayout(roll, k);
    const want = screenLayout(exact, k);
    const where = `H ${H}, mark ${k}: ${JSON.stringify(got)}`;
    for (const piece of got.pieces) expect(piece.screenTop, where).toBeLessThan(H - 1);
    expect(got.pieces.map((p) => p.page), where).toEqual(want.pieces.map((p) => p.page));
    got.pieces.forEach((piece, i) => expect(near(piece.screenTop, want.pieces[i].screenTop), where).toBe(true));
    expect(near(got.stripAt, want.stripAt), where).toBe(true);
    expect(near(got.nextMarkAt, want.nextMarkAt), where).toBe(true);
    expect(got.seams.length, where).toBe(want.seams.length);
    got.seams.forEach((seam, i) => expect(near(seam, want.seams[i]), where).toBe(true));
    expect(currentPageMarker(roll, k), where).toBe(currentPageMarker(exact, k));
  }
}

test("fractionalHeightsFitTheWidth", () => {
  const orders = (pages: number) => [
    defaultPlayOrder(pages, {}),
    defaultPlayOrder(pages, { 2: 0.375 }),
    { version: 1 as const, steps: [...defaultPlayOrder(pages, {}).steps, { page: 1, holes: [[0, 0.5]] as [number, number][], marks: [0.5] }] },
  ];
  for (const pages of [5, 12]) {
    for (const order of orders(pages)) {
      // pdf.js: scale = clientWidth / 595, height = 842 · scale.
      const reported = 842 * (701 / 595);
      expectLikeExact(order, () => reported, reported, () => 1024, 1024);
      for (let width = 300; width <= 2000; width += 7) {
        const height = 842 * (width / 595);
        expectLikeExact(order, () => height, height, () => 1024, 1024);
      }
    }
  }
});

test("fractionalHeightsFitTheHeight", () => {
  for (const pages of [5, 8, 12]) {
    // A shorter page is padded up to the screen height: page 3, or the last page (the end of the roll).
    for (const short of [3, pages]) {
      const base = (p: number) => (p === short ? 800 : 842);
      for (const order of [defaultPlayOrder(pages, {}), defaultPlayOrder(pages, { 1: 0.375, 4: 0.625 })]) {
        for (let client = 500; client <= 2200; client += 3) {
          const scale = client / 842;
          expectLikeExact(order, (p) => base(p) * scale, 842 * scale, base, 842);
        }
      }
    }
  }
});

test("fractionalHeightsReachTheEnd", () => {
  // The window at the start of the padded last page reaches the roll end, though the sums differ by a rounding step.
  const scale = 430 / 842;
  const order: PlayOrder = { version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] }] };
  const roll = buildRoll(order, (p) => (p === 2 ? 700 : 842) * scale, 842 * scale);
  expect(roll.marks[2] + roll.screenHeight).toBeLessThan(roll.length);
  expect(roll.lastIndex).toBe(2);
});
test("markAtHoleEdgeOnStepEdgeIsActive", () => {
  // Page 1 appended with its old middle mark at 0.5 and its top mark at 0, then a hole over its first half: both marks
  // lie on the hole's edges, so both act (0 sits at the seam, where the solid part begins).
  const order: PlayOrder = { version: 1, steps: [
    { page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] },
    { page: 1, holes: [[0, 0.5]], marks: [0, 0.5] }, { page: 2, marks: [0] } ] };
  const roll = buildRoll(order, h(), 100);
  expect(rollPositionOf(roll, { step: 2, y: 0 })).toBeCloseTo(200);
  expect(markState(roll, order, 2, 0)).toBe("active");
  expect(markState(roll, order, 2, 1)).toBe("active");
  // The same at a step's end: a hole over the second half, a mark at 1.
  const tail: PlayOrder = { version: 1, steps: [{ page: 1, holes: [[0.5, 1]], marks: [0.3, 1] }, { page: 2, marks: [0] }, { page: 3, marks: [0] }] };
  const tailRoll = buildRoll(tail, h(), 100);
  expect(rollPositionOf(tailRoll, { step: 0, y: 1 })).toBeCloseTo(50);
  expect(markState(tailRoll, tail, 0, 1)).toBe("active");
  // Strictly inside stays covered.
  expect(rollPositionOf(roll, { step: 2, y: 0.2 })).toBeNull();
});
test("markOnPageCutOutWholeActsAtSeam", () => {
  // Page 2 cut out completely keeps its top mark: buildRoll puts it at the seam (100), so it acts and is not pale.
  const order: PlayOrder = { version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, holes: [[0, 1]], marks: [0] }, { page: 3, marks: [0.5] }] };
  const roll = buildRoll(order, h(), 100);
  expect(roll.marks).toContain(100);
  expect(rollPositionOf(roll, { step: 1, y: 0 })).toBeCloseTo(100);
  expect(markState(roll, order, 1, 0)).toBe("active");
  expect(rollPositionOf(roll, { step: 1, y: 0.5 })).toBeNull();
});
