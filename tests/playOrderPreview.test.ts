import { expect, test } from "vitest";
import { buildRoll, rollEndBlanks, screenLayout, type PlayOrder } from "../src/playOrder";
import { previewFrames } from "../src/playOrderPreview";

const h = () => 100;
const ds: PlayOrder = { version: 1, steps: [
  { page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] },
  { page: 1, holes: [[0, 0.5]], marks: [0.5] }, { page: 2, marks: [0, 0.5] } ] };
/** Marks 0, 60, 120, 220 on a roll of 250: the last reachable mark shows 70 px past the end, wrapping round. */
const wrapping: PlayOrder = { version: 1, steps: [
  { page: 1, marks: [0.6] }, { page: 2, marks: [0.2] }, { page: 3, holes: [[0.5, 1]], marks: [0.2] } ] };
/** Marks 0, 60, 130 on a roll of 200: the last reachable mark shows 30 px past the end. */
const pastEnd: PlayOrder = { version: 1, steps: [{ page: 1, marks: [0.6] }, { page: 2, marks: [0.3] }] };

test("rollEndBlanksMoved", () => {
  const plain = buildRoll({ version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] }, { page: 3, marks: [0] }] }, h, 100);
  expect(rollEndBlanks(plain, plain.lastIndex)).toEqual([]);
  const past = buildRoll(pastEnd, h, 100);
  expect(past.lastIndex).toBe(2);
  expect(rollEndBlanks(past, 2)).toEqual([{ top: 0, height: 30 }]);
  const wrap = buildRoll(wrapping, h, 100);
  expect(wrap.marks).toEqual([0, 60, 120, 220]);
  expect(wrap.lastIndex).toBe(3);
  expect(rollEndBlanks(wrap, 3)).toEqual([{ top: 50, height: 50 }, { top: 0, height: 20 }]);
  expect(rollEndBlanks(wrap, 0)).toEqual([]);
});

test("previewFramesOnePerPress", () => {
  const roll = buildRoll(ds, h, 100);
  const frames = previewFrames(roll, () => 70, 80);
  expect(frames.map((f) => f.markIndex)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(frames[0].fresh).toEqual([]);
  for (const [k, frame] of frames.entries()) {
    const layout = screenLayout(roll, k);
    expect(frame.pieces.map(({ page, srcTop, srcBottom, screenTop }) => ({ page, srcTop, srcBottom, screenTop })))
      .toEqual(layout.pieces.map(({ page, srcTop, srcBottom, screenTop }) => ({ page, srcTop, srcBottom, screenTop })));
    expect(frame.stripAt).toBe(layout.stripAt);
    expect(frame.nextMarkAt).toBe(layout.nextMarkAt);
    expect(frame.seams).toEqual(layout.seams);
    for (const piece of frame.pieces) expect(piece).toMatchObject({ left: 5, width: 70 });
    expect(frame.bandLeft).toBe(5);
    expect(frame.bandWidth).toBe(70);
  }
});

test("previewFrameAfterJumpTintsSegno", () => {
  const roll = buildRoll(ds, h, 100);
  const frame = previewFrames(roll, () => 70, 80)[3];
  const segno = frame.pieces.find((piece) => piece.screenTop === 0);
  expect(segno).toMatchObject({ page: 1, srcTop: 50, srcBottom: 100 });
  expect(frame.fresh).toEqual([{ top: 0, height: 50 }]);
});

test("previewFreshWrapsAndStopsAtEnd", () => {
  const roll = buildRoll(wrapping, h, 100);
  const frames = previewFrames(roll, () => 70, 80);
  expect(frames).toHaveLength(4);
  // Press 1: [100, 160) → screen 0..60.
  expect(frames[1].fresh).toEqual([{ top: 0, height: 60 }]);
  // Press 3: [220, 320) clipped to the roll end 250 → screen 20..50.
  expect(frames[3].fresh).toEqual([{ top: 20, height: 30 }]);
  expect(frames[3].blanks).toEqual(rollEndBlanks(roll, 3));
  // Press 2: [160, 220) → screen 60..100 and 0..20.
  expect(frames[2].fresh).toEqual([{ top: 60, height: 40 }, { top: 0, height: 20 }]);
});

test("previewCentresNarrowPages", () => {
  const roll = buildRoll({ version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0] }] }, h, 100);
  const frames = previewFrames(roll, (page) => (page === 1 ? 70 : 50), 100);
  expect(frames[1].bandWidth).toBe(70);
  expect(frames[1].bandLeft).toBe(15);
  expect(frames[1].pieces.find((p) => p.page === 2)).toMatchObject({ left: 25, width: 50 });
  expect(frames[2].bandWidth).toBe(50);
  expect(frames[2].pieces[0]).toMatchObject({ left: 25, width: 50 });
});
