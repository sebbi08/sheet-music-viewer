/** Model of the play order of a sheet, the "roll" (spec 2026-12-27). No `node:` and no Electron imports: renderer and main use it. */
import { z } from "zod";
import { dividerFor, type PageDividers } from "./pageDivider";

export const PLAY_ORDER_VERSION = 1;

/** One step of the order: a page, the parts cut out of it (shares of its height) and the page-turn marks in it. */
export interface PlayStep {
  page: number;
  holes?: [number, number][];
  marks?: number[];
}

export interface PlayOrder {
  version: 1;
  steps: PlayStep[];
}

const share = z.number().min(0).max(1);

const playStepSchema = z.strictObject({
  page: z.number().int().min(1),
  holes: z.array(z.tuple([share, share])).optional(),
  marks: z.array(share).optional(),
});

export const playOrderSchema: z.ZodType<PlayOrder> = z.strictObject({
  version: z.literal(PLAY_ORDER_VERSION),
  steps: z.array(playStepSchema).min(1),
});

export type PlayOrderRead =
  | { kind: "none" }
  | { kind: "ok"; order: PlayOrder }
  | { kind: "damaged" }
  | { kind: "newer" };

/** Positions closer than this (screen/roll px) are the same. */
const EPS = 0.5;
/** Tolerance for float noise. */
const TINY = 1e-6;

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const rounded = (value: number) => round3(clamp01(value));

function normalizeHoles(holes: [number, number][] | undefined): [number, number][] {
  const sorted = (holes ?? [])
    .map(([a, b]): [number, number] => {
      const from = rounded(a);
      const to = rounded(b);
      return from <= to ? [from, to] : [to, from];
    })
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const [from, to] of sorted) {
    const last = merged[merged.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

/** Strictly inside a hole: such a mark is kept in the order but does not act (spec 2026-12-28-play-order-marks). */
const coveredBy = (holes: [number, number][], mark: number) => holes.some(([from, to]) => mark > from && mark < to);

/**
 * Rounds, clamps, merges holes and sorts marks (unique); empty arrays are omitted. Marks inside a hole are kept: they
 * come back when the hole moves away, `buildRoll` leaves them off the roll.
 */
export function normalizePlayOrder(order: PlayOrder): PlayOrder {
  const steps = order.steps.map((step): PlayStep => {
    const holes = normalizeHoles(step.holes);
    const marks = [...new Set((step.marks ?? []).map(rounded))].sort((a, b) => a - b);
    const out: PlayStep = { page: step.page };
    if (holes.length > 0) out.holes = holes;
    if (marks.length > 0) out.marks = marks;
    return out;
  });
  return { version: PLAY_ORDER_VERSION, steps };
}

/** `undefined` is none; a numeric version above ours is newer; a valid order is normalized; anything else is damaged. */
export function parsePlayOrder(raw: unknown): PlayOrderRead {
  if (raw === undefined) return { kind: "none" };
  if (
    typeof raw === "object" &&
    raw !== null &&
    typeof (raw as { version?: unknown }).version === "number" &&
    (raw as { version: number }).version > PLAY_ORDER_VERSION
  ) {
    return { kind: "newer" };
  }
  const parsed = playOrderSchema.safeParse(raw);
  return parsed.success ? { kind: "ok", order: normalizePlayOrder(parsed.data) } : { kind: "damaged" };
}

/** Every page exists in the PDF and at least one part of the order is visible. */
export function fitsPdf(order: PlayOrder, pageCount: number): boolean {
  if (!order.steps.every((step) => Number.isInteger(step.page) && step.page >= 1 && step.page <= pageCount)) return false;
  return normalizePlayOrder(order).steps.some((step) => {
    const holes = step.holes ?? [];
    return !(holes.length === 1 && holes[0][0] <= 0 && holes[0][1] >= 1);
  });
}

/** Pages 1…n in turn, marks at the page starts and at the dividers (what the viewer showed before play orders). */
export function defaultPlayOrder(pageCount: number, dividers: PageDividers): PlayOrder {
  const steps: PlayStep[] = [];
  for (let page = 1; page <= pageCount; page++) {
    const marks: number[] = [];
    if (page > 1) marks.push(0);
    if (page < pageCount) marks.push(round3(dividerFor(dividers, page, pageCount)));
    steps.push(marks.length > 0 ? { page, marks } : { page });
  }
  return { version: PLAY_ORDER_VERSION, steps };
}

export function samePlayOrder(a: PlayOrder, b: PlayOrder): boolean {
  return JSON.stringify(normalizePlayOrder(a)) === JSON.stringify(normalizePlayOrder(b));
}

export function isDefaultPlayOrder(order: PlayOrder, pageCount: number, dividers: PageDividers): boolean {
  return samePlayOrder(order, defaultPlayOrder(pageCount, dividers));
}

/** A piece of one page on the roll. `page` 0 is blank padding up to the screen height. */
export interface RollSegment {
  step: number;
  page: number;
  from: number;
  to: number;
  rollStart: number;
  rollEnd: number;
}

export interface Roll {
  segments: RollSegment[];
  length: number;
  marks: number[];
  lastIndex: number;
  screenHeight: number;
  seams: number[];
}

/**
 * Lays the steps out one below the other; `pageHeight` is the displayed height of a page in px. A mark strictly inside
 * a hole of its step is not on the roll; marks after `lastIndex` (the first mark from which the roll end shows) are on
 * it but never reached.
 */
export function buildRoll(order: PlayOrder, pageHeight: (page: number) => number, screenHeight: number): Roll {
  const steps = normalizePlayOrder(order).steps;
  const segments: RollSegment[] = [];
  const rawMarks: number[] = [0];
  let cursor = 0;

  steps.forEach((step, stepIndex) => {
    const height = pageHeight(step.page);
    const holes = step.holes ?? [];
    const ranges: [number, number][] = [];
    let at = 0;
    for (const [from, to] of holes) {
      if (from > at) ranges.push([at, from]);
      at = to;
    }
    if (at < 1) ranges.push([at, 1]);

    const own: RollSegment[] = [];
    for (const [from, to] of ranges) {
      const length = (to - from) * height;
      if (!(length > 0)) continue;
      own.push({ step: stepIndex, page: step.page, from, to, rollStart: cursor, rollEnd: cursor + length });
      cursor += length;
    }
    segments.push(...own);

    const mapMark = (mark: number): number => {
      if (own.length === 0) return cursor;
      for (const seg of own) {
        if (mark <= seg.to) return mark >= seg.from ? seg.rollStart + (mark - seg.from) * height : seg.rollStart;
      }
      return own[own.length - 1].rollEnd;
    };
    for (const mark of step.marks ?? []) if (!coveredBy(holes, mark)) rawMarks.push(mapMark(mark));

    const last = own[own.length - 1];
    if (last && last.to >= 1 && screenHeight - height > TINY) {
      const padding = screenHeight - height;
      segments.push({ step: stepIndex, page: 0, from: 0, to: 0, rollStart: cursor, rollEnd: cursor + padding });
      cursor += padding;
    }
  });

  const marks: number[] = [];
  for (const mark of rawMarks.sort((a, b) => a - b)) {
    if (marks.length === 0 || mark - marks[marks.length - 1] > EPS) marks.push(mark);
  }
  let lastIndex = marks.length - 1;
  for (let k = 0; k < marks.length; k++) {
    // Float noise of summed heights must not make the window miss an exact end.
    if (marks[k] + screenHeight >= cursor - TINY) {
      lastIndex = k;
      break;
    }
  }

  const seams: number[] = [];
  const solid = segments.filter((seg) => seg.page !== 0);
  for (let i = 1; i < solid.length; i++) {
    const a = solid[i - 1];
    const b = solid[i];
    const continuous =
      (a.step === b.step && Math.abs(a.to - b.from) < TINY) ||
      (a.to >= 1 && b.from <= 0 && b.step === a.step + 1 && b.page === a.page + 1);
    if (!continuous) seams.push(b.rollStart);
  }

  return { segments, length: cursor, marks, lastIndex, screenHeight, seams };
}

/** A piece of a page shown on screen; `srcTop`/`srcBottom` are in displayed page px. */
export interface ScreenPiece {
  page: number;
  step: number;
  srcTop: number;
  srcBottom: number;
  screenTop: number;
}

export interface ScreenLayout {
  pieces: ScreenPiece[];
  stripAt: number | null;
  nextMarkAt: number | null;
  seams: number[];
}

const modulo = (value: number, size: number) => ((value % size) + size) % size;

/**
 * The place of roll position `value` on the screen ring of height `H`, in [0, H). Page heights are fractional px,
 * so a position summed from them can lie a rounding step below a multiple of `H` (`modulo` would give H − ε and
 * put a page below the screen): within TINY of a multiple counts as the multiple, 0.
 */
export function ring(value: number, H: number): number {
  const r = modulo(value, H);
  return r < TINY || H - r < TINY ? 0 : r;
}

function clampIndex(roll: Roll, index: number): number {
  return Math.min(Math.max(0, index), roll.marks.length - 1);
}

/** What the screen shows at mark `index`: the roll window [a, a + H) on a ring of one screen height. */
export function screenLayout(roll: Roll, rawIndex: number): ScreenLayout {
  const H = roll.screenHeight;
  const index = clampIndex(roll, rawIndex);
  const a = roll.marks[index] ?? 0;
  const end = a + H;
  const offset = ring(a, H);
  const cut = offset > 0 ? a - offset + H : null;
  const pieces: ScreenPiece[] = [];
  for (const seg of roll.segments) {
    if (seg.page === 0) continue;
    const lo = Math.max(a, seg.rollStart);
    const hi = Math.min(end, seg.rollEnd);
    if (!(hi - lo > TINY)) continue;
    const height = (seg.rollEnd - seg.rollStart) / (seg.to - seg.from);
    const bounds = cut !== null && cut > lo + TINY && cut < hi - TINY ? [lo, cut, hi] : [lo, hi];
    for (let i = 1; i < bounds.length; i++) {
      const start = bounds[i - 1];
      pieces.push({
        page: seg.page,
        step: seg.step,
        srcTop: seg.from * height + (start - seg.rollStart),
        srcBottom: seg.from * height + (bounds[i] - seg.rollStart),
        screenTop: ring(start, H),
      });
    }
  }
  const next = roll.marks[index + 1];
  return {
    pieces,
    stripAt: offset > 0 ? offset : null,
    nextMarkAt: offset === 0 && index < roll.lastIndex && next !== undefined ? next - a : null,
    seams: roll.seams.filter((s) => s >= a - TINY && s < end - TINY).map((s) => ring(s, H)),
  };
}

/**
 * Where the window at mark `index` goes past the roll end: the screen places of [L, a + H) on the ring (two ranges when
 * they wrap round), white as the spec says. None on the last page of a default roll (a + H = L).
 */
export function rollEndBlanks(roll: Roll, index: number): { top: number; height: number }[] {
  const H = roll.screenHeight;
  if (!(H > 0)) return [];
  const past = (roll.marks[index] ?? 0) + H - roll.length;
  // Closer than half a pixel is float noise of an exact end.
  if (past <= 0.5) return [];
  const top = ring(roll.length, H);
  return top + past > H ? [{ top, height: H - top }, { top: 0, height: top + past - H }] : [{ top, height: past }];
}

export function nextIndex(roll: Roll, index: number): number {
  return Math.min(index + 1, roll.lastIndex);
}

export function prevIndex(roll: Roll, index: number): number {
  return Math.max(index - 1, 0);
}

/** The last mark at or before a roll position, never past the last reachable one. */
export function indexAtOrBefore(roll: Roll, position: number): number {
  let found = 0;
  for (let k = 0; k < roll.marks.length; k++) {
    if (roll.marks[k] <= position + TINY) found = k;
    else break;
  }
  return Math.min(found, roll.lastIndex);
}

/** Page number for display: `p` at the start of a page, else `p + 0.5`. */
export function currentPageMarker(roll: Roll, index: number): number {
  const a = roll.marks[clampIndex(roll, index)] ?? 0;
  const solid = roll.segments.filter((seg) => seg.page !== 0);
  if (solid.length === 0) return 1;
  let seg = solid[0];
  for (const candidate of solid) {
    if (candidate.rollStart <= a + TINY) seg = candidate;
    else break;
  }
  return seg.from <= 0 && Math.abs(a - seg.rollStart) <= EPS ? seg.page : seg.page + 0.5;
}

/** Roll ranges between [0, …marks, length] that are longer than one screen. */
export function gapViolations(roll: Roll): { from: number; to: number }[] {
  const points = [0, ...roll.marks, roll.length];
  const out: { from: number; to: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    if (points[i] - points[i - 1] > roll.screenHeight + EPS) out.push({ from: points[i - 1], to: points[i] });
  }
  return out;
}

export interface RollPoint {
  step: number;
  y: number;
}

/**
 * The roll position of a place in a step; a hole edge is the seam. `null` strictly inside a hole or in a step without
 * a solid part.
 */
export function rollPositionOf(roll: Roll, point: RollPoint): number | null {
  const own = roll.segments.filter((seg) => seg.page !== 0 && seg.step === point.step);
  for (const seg of own) {
    if (point.y >= seg.from - TINY && point.y <= seg.to + TINY) {
      const share = Math.min(Math.max(point.y, seg.from), seg.to) - seg.from;
      return seg.rollStart + (share / (seg.to - seg.from)) * (seg.rollEnd - seg.rollStart);
    }
  }
  // The edge of a hole at the step's start or end lies at the seam, where the solid part begins or ends; on a page
  // cut out completely both edges lie where the step would be (as `buildRoll` places such marks).
  const atEdge = Math.abs(point.y) <= TINY || Math.abs(point.y - 1) <= TINY;
  if (!atEdge) return null;
  const first = own[0];
  const last = own[own.length - 1];
  if (first && last) return Math.abs(point.y) <= TINY ? first.rollStart : last.rollEnd;
  let seam = 0;
  for (const seg of roll.segments) if (seg.step < point.step) seam = Math.max(seam, seg.rollEnd);
  return seam;
}

/** Where the end zone starts: the first mark from which the roll end is on the screen. A mark past it does nothing. */
export function endZoneStart(roll: Roll): number {
  return roll.marks[roll.lastIndex] ?? 0;
}

/**
 * Whether mark `mark` (index into `order.steps[step].marks`) acts: `"hole"` under a hole of its step (also in a step
 * without a solid part), `"end"` past the end zone's start, else `"active"`. `roll` is built from `order`.
 */
export function markState(roll: Roll, order: PlayOrder, step: number, mark: number): "active" | "hole" | "end" {
  const own = order.steps[step];
  const value = own?.marks?.[mark];
  if (own === undefined || value === undefined) return "hole";
  if (coveredBy(own.holes ?? [], value)) return "hole";
  const position = rollPositionOf(roll, { step, y: value });
  if (position === null) return "hole";
  return position > endZoneStart(roll) + EPS ? "end" : "active";
}

/** The step and page share (0…1) at a roll position; blank padding and the ends map to the nearest page part. */
export function rollPointAt(roll: Roll, position: number): RollPoint {
  const solid = roll.segments.filter((seg) => seg.page !== 0);
  const last = solid[solid.length - 1];
  if (!last) return { step: 0, y: 0 };
  const seg = solid.find((s) => position < s.rollEnd);
  if (!seg) return { step: last.step, y: last.to };
  if (position <= seg.rollStart) return { step: seg.step, y: seg.from };
  const share = (position - seg.rollStart) / (seg.rollEnd - seg.rollStart);
  return { step: seg.step, y: round3(seg.from + share * (seg.to - seg.from)) };
}

export const playOrderDamagedText =
  "Der gespeicherte Ablauf passt nicht zu diesem Blatt und wird nicht verwendet. Es wird der Reihe nach geblättert.";

export const playOrderNewerText =
  "Der Ablauf dieses Blatts stammt von einer neueren Version der App. Bitte die App aktualisieren; bis dahin wird der Reihe nach geblättert.";

/** The settings could not be loaded, so the order cannot be edited. */
export const playOrderLoadFailedText = (file: string, message: string, newerVersion: boolean) =>
  newerVersion
    ? `Der Ablauf kann nicht bearbeitet werden: „${file}“ stammt von einer neueren Version der App. Bitte die App aktualisieren.`
    : `Der Ablauf kann nicht bearbeitet werden: „${file}“ kann nicht gelesen werden: ${message}`;

/** Saving failed; a message that already ends with a period gets no second one. */
export const playOrderSaveFailedText = (message: string) =>
  `Der Ablauf konnte nicht gespeichert werden: ${message.replace(/\.$/, "")}. Er gilt nur, bis das Blatt geschlossen wird.`;
