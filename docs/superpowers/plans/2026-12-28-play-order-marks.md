# Play-order marks under holes and at the end Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Marks covered by a hole or lying past the end come back when they are useful again, the overview shows and
refuses the end zone, and appending a page gives the old last page its middle mark.

**Architecture:** The order keeps every mark; whether a mark acts is derived when the roll is built (inside a hole →
not on the roll; after the first mark that shows the roll end → unreachable, as `lastIndex` already does). Pure
helpers in `src/playOrder.ts` tell the overview which marks are inactive and where the end zone starts.

**Tech Stack:** TypeScript, Vue 3 + Vuetify, vitest, Playwright-Electron visual tests.

**Spec:** `docs/superpowers/specs/2026-12-28-play-order-marks-design.md` (German), on top of
`docs/superpowers/specs/2026-12-27-play-order-design.md`.

## Global Constraints

- Hint text, exact: „Hier ist das Ende schon zu sehen.“ (test id `po-end-hint`).
- Covered and end-zone marks are stored in `playOrder` unchanged (no new field); an order equal to the default is still
  never stored.
- A sheet without a stored order plays exactly as before (`sameAsBefore.visual.ts` stays green).
- Every visual case checks the PDF stays byte-identical and no network request; headless only; never open `Noten/`.

## Review Focus

- A hole dragged over a mark and away again in one drag, and across two drags with "Fertig" in between: the mark is back
  at the same place and in `.config.json`.
- Removing the last step: the new last step's middle mark turns inactive (pale), appending again makes it active.
- A mark at exactly the end zone's start (the start of the last page) stays active and reachable.
- A stored order with a mark inside a hole (written by this version) plays without a stop at the hole edge.
- The gap check (`gapViolations`, "Fertig" refused) ignores inactive marks.

---

### Task 1: Model and edits

**Files:**
- Modify: `src/playOrder.ts`, `src/playOrderEdit.ts`
- Test: `tests/playOrder.test.ts`, `tests/playOrderEdit.test.ts`

**Interfaces:**
- Produces: `normalizePlayOrder` keeps marks inside holes; `buildRoll` puts no mark strictly inside a hole on the roll;
  `rollPositionOf(roll: Roll, point: RollPoint): number | null` (null: inside a hole or a step without a solid part);
  `endZoneStart(roll: Roll): number` (= `roll.marks[roll.lastIndex]`); `markState(roll: Roll, order: PlayOrder,
  step: number, mark: number): "active" | "hole" | "end"`; `appendStep` as in the spec.

- [ ] **Step 1: Failing tests** in `tests/playOrder.test.ts`:
  - `normalizeKeepsCoveredMarks`: `{ page: 1, holes: [[0.4, 0.6]], marks: [0.5, 0.7] }` keeps `marks: [0.5, 0.7]`
    (replace the old expectation at line ~84 that drops 0.4/0.7: marks stay, holes still merge).
  - `buildRollSkipsCoveredMarks`: two pages of height 100, H 100, step 0 `holes [[0.4, 0.6]], marks [0.5]` → `roll.marks`
    has no position for 0.5 (only 0 and the mark of step 1).
  - `endZoneStartIsLastPageStart`: three pages height 100, H 100, default marks → `endZoneStart` = 200.
  - `markStateEnd`: same roll with an extra mark 0.5 on step 2 → `markState(..., 2, <its index>)` = `"end"`, the mark 0
    of step 2 = `"active"`; a covered mark = `"hole"`.
  - `gapIgnoresCoveredMarks`: a covered mark does not split a gap (`gapViolations` same as without it).
- [ ] **Step 2: Failing tests** in `tests/playOrderEdit.test.ts`:
  - `appendGivesOldLastMiddle`: `{ steps: [{page:1, marks:[0.5]}, {page:2, marks:[0]}] }` + page 3 → steps
    `[{1,[0.5]}, {2,[0,0.5]}, {3,[0]}]`.
  - `appendKeepsOwnInnerMark`: old last step with marks `[0, 0.3]` stays `[0, 0.3]`.
  - `appendToSingleEmptyStep`: `{ steps: [{ page: 1 }] }` + 1 → `[{1,[0.5]}, {1,[0]}]`.
  - `holeMovedAwayBringsMarkBack`: cut a hole over a mark, `setHoleEdge` / `removeHole` so it no longer covers it →
    the mark is in `marks` at its old value.
  - Update the existing `appendStep` expectation (line ~18) to the new rule.
- [ ] **Step 3: Run** `npx vitest run tests/playOrder.test.ts tests/playOrderEdit.test.ts` — the new cases FAIL.
- [ ] **Step 4: Implement.** `normalizePlayOrder`: drop the hole filter (still round, dedupe, sort). `buildRoll`: skip
  marks strictly inside a hole of their step (`mark > from && mark < to`). `rollPositionOf`: from the solid segment of
  that step containing `y`. `markState`: hole if strictly inside a hole of the step, else `"end"` if its roll position
  is past `endZoneStart` by more than `EPS`, else `"active"`. `appendStep`: as in the spec.
- [ ] **Step 5: Run** the two files, then `npm test` — PASS (fix any other expectation that relied on the old drop, and
  say so in the commit body).
- [ ] **Step 6: Commit** `fix: keep marks under holes and past the end, give the old last page its middle mark on append`.

### Task 2: Overview

**Files:**
- Modify: `src/components/PlayOrderEditor.vue`
- Test: `tests/visual/playOrder.visual.ts`

**Interfaces:**
- Consumes: Task 1's `markState`, `endZoneStart`, `rollPositionOf`, `buildRoll`.
- Produces: `.poMark[data-inactive="hole"|"end"]` (pale, class `poMarkInactive`); `.poEndZone` (`data-testid="po-end-zone"`,
  grey, from `endZoneStart` to the roll end, below marks, not catching the finger); `po-end-hint` with the exact text.

- [ ] **Step 1: Failing visual cases** (overview by touch, helpers of the existing overview cases):
  - `holeOverMarkComesBack`: on a 3-page sheet drag a hole edge over the middle mark of page 1 (mark pale,
    `data-inactive="hole"`), drag it back; „Fertig“ → `.config.json` `playOrder` holds the mark; reopen, cut a hole over
    it, „Fertig“, reopen, remove the hole, „Fertig“ → the mark is stored again.
  - `appendMiddleMark`: 2-page sheet, open the overview, tap `po-page-1` (append page 1 as step 3) → step 1 (page 2)
    shows a mark at 0.5 and step 2 only at 0 (DOM `data-mark` positions); „Fertig“ writes those marks.
  - `endZoneRefusesMark`: 3-page sheet: `po-end-zone` covers the last page; tool „Blättermarke“, tap inside it → no new
    `.poMark`, `po-end-hint` with the exact text; drag the middle mark of page 2 into it → it stays where it was.
  - `removedLastStepMarkPale`: 3 steps, remove the last → page 2's middle mark is `data-inactive="end"`; append a page →
    active again.
- [ ] **Step 2: Run** `npx vitest run -c vitest.visual.config.mts tests/visual/playOrder.visual.ts -t "<names>"` — FAIL.
- [ ] **Step 3: Implement.** Marks get `markState` per render (`data-inactive`, class); the end zone area uses
  `areaStyle(displayY(rollPointAt(roll, endZoneStart(roll))), roll end)`; an `addMark` tap and a mark drag build the
  candidate order and its roll and are refused when the mark there would not be `"active"` (a tap in the end zone
  shows the hint for 3 s; a tap in a hole stays silent as today); gaps are computed from the roll as today (inactive
  marks are not on it).
- [ ] **Step 4: Run** the whole `playOrder.visual.ts` and `sameAsBefore.visual.ts` — PASS.
- [ ] **Step 5: Commit** `feat: the overview shows covered and end marks pale and refuses marks in the end zone`.

### Task 3: Docs

**Files:** `AGENTS.md` ("Ablauf (Notenrolle)": marks under holes kept, end zone, `po-end-zone`, `po-end-hint`,
`data-inactive`, appending), `docs/superpowers/specs/2026-12-27-play-order-design.md` (one line pointing to the new spec).

- [ ] **Step 1:** Update both; `npm run lint`, `npm test`.
- [ ] **Step 2: Commit** `docs: play-order marks under holes and at the end`.
