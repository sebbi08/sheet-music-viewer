import { expect, test } from "vitest";
import {
  buildRoll, currentPageMarker, defaultPlayOrder, editTarget, fitsPdf, gapViolations, indexAtOrBefore,
  isDefaultPlayOrder, nextIndex, normalizePlayOrder, parsePlayOrder, playOrderDamagedText, playOrderLoadFailedText,
  playOrderNewerText, playOrderSaveFailedText, prevIndex, rollPointAt, screenLayout, type PlayOrder,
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
test("editTargetLikeToday", () => {
  const roll = buildRoll(defaultPlayOrder(3, {}), h(), 100);
  expect(editTarget(roll, 1)).toEqual({ step: 1, page: 2, position: 100 });
  expect(indexAtOrBefore(roll, 100)).toBe(2);
  expect(editTarget(buildRoll(ds, h(), 100), 3)).toEqual({ step: 2, page: 1, position: 200 });
});
test("parsePlayOrder", () => {
  expect(parsePlayOrder(undefined)).toEqual({ kind: "none" });
  expect(parsePlayOrder({ version: 2, steps: [] })).toEqual({ kind: "newer" });
  expect(parsePlayOrder({ version: 1, steps: [] })).toEqual({ kind: "damaged" });
  expect(parsePlayOrder({ version: 1, steps: [{ page: 1, marks: [0.12345, 0.5, 0.5] }] }))
    .toEqual({ kind: "ok", order: { version: 1, steps: [{ page: 1, marks: [0.123, 0.5] }] } });
});
test("normalizeHolesAndMarks", () => {
  expect(normalizePlayOrder({ version: 1, steps: [{ page: 1, holes: [[0.4, 0.6], [0.5, 0.8], [0.9, 0.9]], marks: [0.4, 0.7, 0.8] }] }))
    .toEqual({ version: 1, steps: [{ page: 1, holes: [[0.4, 0.8]], marks: [0.4, 0.8] }] });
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
