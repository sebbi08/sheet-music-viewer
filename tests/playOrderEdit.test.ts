import { describe, expect, test } from "vitest";
import type { PlayOrder } from "../src/playOrder";
import {
  addMark,
  appendStep,
  cutHole,
  moveMark,
  moveStep,
  removeHole,
  removeMark,
  removeStep,
  setHoleEdge,
} from "../src/playOrderEdit";

const base: PlayOrder = { version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] }] };

describe("play order edit operations", () => {
  test("appendStep", () => expect(appendStep(base, 1).steps).toEqual([
    { page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] }, { page: 1, marks: [0] }]));
  test("appendGivesOldLastMiddle", () =>
    expect(appendStep({ version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0] }] }, 3).steps).toEqual([
      { page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] }, { page: 3, marks: [0] }]));
  test("appendKeepsOwnInnerMark", () =>
    expect(appendStep({ version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.3] }] }, 3).steps[1])
      .toEqual({ page: 2, marks: [0, 0.3] }));
  test("appendToSingleEmptyStep", () =>
    expect(appendStep({ version: 1, steps: [{ page: 1 }] }, 1).steps).toEqual([{ page: 1, marks: [0.5] }, { page: 1, marks: [0] }]));
  test("holeMovedAwayBringsMarkBack", () => {
    const cut = cutHole(base, { step: 0, y: 0.4 }, { step: 0, y: 0.6 });
    expect(cut.steps[0]).toEqual({ page: 1, holes: [[0.4, 0.6]], marks: [0.5] });
    expect(setHoleEdge(setHoleEdge(cut, 0, 0, "from", 0.1), 0, 0, "to", 0.3).steps[0]).toEqual({ page: 1, holes: [[0.1, 0.3]], marks: [0.5] });
    expect(removeHole(cut, 0, 0)).toEqual(base);
  });
  test("moveStepKeepsItsHoles", () => {
    const o = cutHole(base, { step: 1, y: 0.2 }, { step: 1, y: 0.4 });
    expect(moveStep(o, 1, 0).steps[0]).toEqual({ page: 2, holes: [[0.2, 0.4]], marks: [0, 0.5] });
  });
  test("moveStepOutOfRangeRefused", () => expect(moveStep(base, 0, 5)).toEqual(base));
  test("removeLastStepRefused", () =>
    expect(removeStep({ version: 1, steps: [{ page: 1 }] }, 0).steps).toHaveLength(1));
  test("removeStep", () => expect(removeStep(base, 0).steps).toEqual([{ page: 2, marks: [0, 0.5] }]));
  test("cutHoleAcrossSteps", () => {
    const o = cutHole(appendStep(base, 3), { step: 2, y: 0.3 }, { step: 1, y: 0.6 });
    expect(o.steps[1]).toEqual({ page: 2, holes: [[0.6, 1]], marks: [0, 0.5] });
    expect(o.steps[2]).toEqual({ page: 3, holes: [[0, 0.3]], marks: [0] });
  });
  test("cutHoleMiddleStepFully", () => {
    const o = cutHole(appendStep(base, 3), { step: 0, y: 0.2 }, { step: 2, y: 0.3 });
    expect(o.steps[1].holes).toEqual([[0, 1]]);
  });
  test("cutHoleKeepsInnerMarks", () =>
    expect(cutHole(base, { step: 0, y: 0.4 }, { step: 0, y: 0.6 }).steps[0].marks).toEqual([0.5]));
  test("addMarkRefusedInHole", () => {
    const o = cutHole(base, { step: 0, y: 0.1 }, { step: 0, y: 0.3 });
    expect(addMark(o, { step: 0, y: 0.2 })).toEqual(o);
    expect(addMark(o, { step: 0, y: 0.3 }).steps[0].marks).toEqual([0.3, 0.5]);
  });
  test("moveAndRemoveMark", () => {
    expect(moveMark(base, 1, 1, { step: 0, y: 0.25 }).steps.map((s) => s.marks)).toEqual([[0.25, 0.5], [0]]);
    expect(removeMark(base, 0, 0).steps[0].marks).toBeUndefined();
  });
  test("moveMarkRefusedKeepsOld", () => {
    const o = cutHole(base, { step: 0, y: 0.1 }, { step: 0, y: 0.3 });
    expect(moveMark(o, 0, 0, { step: 0, y: 0.2 })).toEqual(o);
  });
  test("holeEdgeStaysInStep", () => {
    const o = cutHole(base, { step: 0, y: 0.1 }, { step: 0, y: 0.3 });
    expect(setHoleEdge(o, 0, 0, "to", 1.4).steps[0].holes).toEqual([[0.1, 1]]);
    expect(setHoleEdge(o, 0, 0, "from", 0.6).steps[0].holes).toBeUndefined();
    expect(removeHole(o, 0, 0).steps[0].holes).toBeUndefined();
  });
  test("doesNotMutate", () => {
    const copy = JSON.stringify(base);
    cutHole(base, { step: 0, y: 0.1 }, { step: 1, y: 0.3 });
    moveStep(base, 0, 1);
    expect(JSON.stringify(base)).toBe(copy);
  });
});
