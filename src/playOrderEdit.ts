/** Pure edit operations on a play order (spec 2026-12-27). No `node:` and no Electron imports. */
import { normalizePlayOrder, type PlayOrder, type PlayStep, type RollPoint } from "./playOrder";

const clone = (order: PlayOrder): PlayOrder => structuredClone(order);
const inRange = (order: PlayOrder, index: number) => Number.isInteger(index) && index >= 0 && index < order.steps.length;
const finite = (y: number) => Number.isFinite(y);
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Appends `page` with a mark at its top only; the step that was last gets a mark in its middle unless it already has a
 * mark strictly between its top and bottom (spec 2026-12-28-play-order-marks).
 */
export function appendStep(order: PlayOrder, page: number): PlayOrder {
  const next = clone(order);
  const last = next.steps[next.steps.length - 1];
  if (last && !(last.marks ?? []).some((mark) => mark > 0 && mark < 1)) last.marks = [...(last.marks ?? []), 0.5];
  next.steps.push({ page, marks: [0] });
  return normalizePlayOrder(next);
}

export function moveStep(order: PlayOrder, from: number, to: number): PlayOrder {
  if (!inRange(order, from) || !inRange(order, to)) return order;
  const next = clone(order);
  const [step] = next.steps.splice(from, 1);
  next.steps.splice(to, 0, step);
  return normalizePlayOrder(next);
}

export function removeStep(order: PlayOrder, index: number): PlayOrder {
  if (!inRange(order, index) || order.steps.length <= 1) return order;
  const next = clone(order);
  next.steps.splice(index, 1);
  return normalizePlayOrder(next);
}

function addHole(step: PlayStep, from: number, to: number): void {
  step.holes = [...(step.holes ?? []), [from, to]];
}

export function cutHole(order: PlayOrder, a: RollPoint, b: RollPoint): PlayOrder {
  if (!inRange(order, a.step) || !inRange(order, b.step) || !finite(a.y) || !finite(b.y)) return order;
  const [first, last] = a.step < b.step || (a.step === b.step && a.y <= b.y) ? [a, b] : [b, a];
  const ya = clamp01(first.y);
  const yb = clamp01(last.y);
  const next = clone(order);
  if (first.step === last.step) {
    addHole(next.steps[first.step], ya, yb);
  } else {
    addHole(next.steps[first.step], ya, 1);
    for (let i = first.step + 1; i < last.step; i++) addHole(next.steps[i], 0, 1);
    addHole(next.steps[last.step], 0, yb);
  }
  return normalizePlayOrder(next);
}

export function setHoleEdge(order: PlayOrder, step: number, hole: number, edge: "from" | "to", y: number): PlayOrder {
  const holes = order.steps[step]?.holes;
  if (!inRange(order, step) || !holes || !Number.isInteger(hole) || hole < 0 || hole >= holes.length || !finite(y)) {
    return order;
  }
  const next = clone(order);
  const target = next.steps[step].holes![hole];
  const value = clamp01(y);
  if (edge === "from") target[0] = Math.min(value, target[1]);
  else target[1] = Math.max(value, target[0]);
  return normalizePlayOrder(next);
}

export function removeHole(order: PlayOrder, step: number, hole: number): PlayOrder {
  const holes = order.steps[step]?.holes;
  if (!inRange(order, step) || !holes || !Number.isInteger(hole) || hole < 0 || hole >= holes.length) return order;
  const next = clone(order);
  next.steps[step].holes!.splice(hole, 1);
  return normalizePlayOrder(next);
}

function insideHole(order: PlayOrder, at: RollPoint): boolean {
  const y = round3(clamp01(at.y));
  return (order.steps[at.step].holes ?? []).some(([from, to]) => y > from && y < to);
}

export function addMark(order: PlayOrder, at: RollPoint): PlayOrder {
  if (!inRange(order, at.step) || !finite(at.y) || insideHole(order, at)) return order;
  const next = clone(order);
  const target = next.steps[at.step];
  target.marks = [...(target.marks ?? []), at.y];
  return normalizePlayOrder(next);
}

export function removeMark(order: PlayOrder, step: number, mark: number): PlayOrder {
  const marks = order.steps[step]?.marks;
  if (!inRange(order, step) || !marks || !Number.isInteger(mark) || mark < 0 || mark >= marks.length) return order;
  const next = clone(order);
  next.steps[step].marks!.splice(mark, 1);
  return normalizePlayOrder(next);
}

export function moveMark(order: PlayOrder, step: number, mark: number, to: RollPoint): PlayOrder {
  const removed = removeMark(order, step, mark);
  if (removed === order) return order;
  if (!inRange(order, to.step) || !finite(to.y) || insideHole(order, to)) return order;
  return addMark(removed, to);
}
