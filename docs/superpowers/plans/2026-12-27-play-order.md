# Ablauf je Blatt (Notenrolle) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every sheet is shown as a roll of its pages (order, holes, page-turn marks); the pedal turns along the
roll, and a touch-only overview edits and saves the roll per sheet in `.config.json`.

**Architecture:** A pure model (`src/playOrder.ts`) turns a stored play order plus displayed page heights into a
roll and, per state, a screen layout (pieces of pages at screen positions on a ring of one screen height). The
viewer keeps drawing each page once into its source canvas with its markup overlay, and shows the layout by
positioning and clipping those page wrappers (plus copies when a page shows twice). Without a stored order the
default roll (pages 1…n, marks at the stored dividers and page starts) reproduces today's view exactly. The
divider mode goes; a new overview component edits the order with pure edit operations (`src/playOrderEdit.ts`).

**Tech Stack:** Electron Forge + Vite, Vue 3 + Vuetify 4 + Pinia, tRPC (electron-trpc), zod, pdf.js, fabric,
vitest (unit) and the Playwright-Electron visual harness (`npm run test:visual`).

**Spec:** `docs/superpowers/specs/2026-12-27-play-order-design.md` (read it first; this plan argues from it).

## Global Constraints

- Positions inside a step are shares of the displayed page height, 0 = top, 1 = bottom, rounded to 3 decimals.
- Stored field: `.config.json` → `sheets["<sheetKey>"].playOrder = { "version": 1, "steps": [{ "page", "holes"?, "marks"? }] }`; `holes` = `[[from, to], …]`, `marks` = sorted, unique; empty arrays omitted.
- A play order equal to the default is never stored: saving it removes `playOrder`.
- `pageDividers` is never written by the new app; for a sheet with `playOrder` it is not read for marks.
- Screen ring height `H` = the largest displayed page height of the sheet (equal pages: the page height).
- At most `H` roll px between two consecutive marks, from the roll start to the first, and from the last to the roll end.
- The PDF stays byte-identical in every flow; opening, turning, opening and cancelling the overview never write `.config.json`.
- An unreadable `.config.json` is never written; a broken `playOrder` never makes the file unreadable.
- Main-process code without Electron imports; GUI tests headless (`--ozone-platform=headless`, the driver's default).
- UI texts German, exactly as given in this plan.
- Work on branch `feat/play-order`; Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `refactor:`), each commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- The same page twice on one screen (order `1, 1`, or a page cut by a hole so two of its parts show at once): both pieces show the page and its markup. → Task 5, `samePageTwiceOnScreen`.
- A window resize while standing on a mark in the middle of a custom roll: the view stays at the same mark, laid out anew. → Task 5, `resizeKeepsMark`.
- The pencil opened on a state right after a jump and closed again: it edits the page that begins at the screen top and comes back to the mark at that page part. → Task 5, `pencilAfterJump`.
- A roll that ends in a hole, and a step that is all hole: no crash, the end of what is visible is reachable, nothing visible is skipped. → Task 1, `rollEndingInHole` and `stepAllHole`.
- Presses before the sheet settings arrive (late `.config.json`): after they arrive the view stands at the last mark at or before the roll position reached. → Task 5, `lateSettingsKeepPosition`.

---

### Task 0: Branch and spec

**Files:**
- Commit: `docs/superpowers/specs/2026-12-27-play-order-design.md`, `docs/superpowers/plans/2026-12-27-play-order.md`

- [ ] **Step 1: Create the branch**

Run: `git switch -c feat/play-order`
Expected: `Switched to a new branch 'feat/play-order'`

- [ ] **Step 2: Commit spec and plan by path**

```bash
git add -- docs/superpowers/specs/2026-12-27-play-order-design.md docs/superpowers/plans/2026-12-27-play-order.md
git commit -m "docs: spec and plan for the play order per sheet" -- docs/superpowers/specs/2026-12-27-play-order-design.md docs/superpowers/plans/2026-12-27-play-order.md
```

---

### Task 1: Roll model

**Files:**
- Create: `src/playOrder.ts` (no `node:` or Electron imports: renderer and main use it)
- Test: `tests/playOrder.test.ts`

**Interfaces:**
- Consumes: `PageDividers`, `dividerFor` from `src/pageDivider.ts`; `zod`.
- Produces (exact):
  ```ts
  export const PLAY_ORDER_VERSION = 1;
  export interface PlayStep { page: number; holes?: [number, number][]; marks?: number[] }
  export interface PlayOrder { version: 1; steps: PlayStep[] }
  export const playOrderSchema: z.ZodType<PlayOrder>; // strict objects; steps ≥ 1, page int ≥ 1, holes pairs and marks numbers in [0, 1]; an unknown field = damaged
  export type PlayOrderRead = { kind: "none" } | { kind: "ok"; order: PlayOrder } | { kind: "damaged" } | { kind: "newer" };
  export function parsePlayOrder(raw: unknown): PlayOrderRead;           // undefined → none; object with numeric version > 1 → newer; schema ok → ok(normalized); else damaged
  export function normalizePlayOrder(order: PlayOrder): PlayOrder;       // round 3 decimals, clamp [0,1], merge/sort holes, drop zero-length holes, sort/unique marks, drop marks strictly inside a hole (edges stay), omit empty arrays
  export function fitsPdf(order: PlayOrder, pageCount: number): boolean; // every page in 1…pageCount and at least one visible part
  export function defaultPlayOrder(pageCount: number, dividers: PageDividers): PlayOrder; // step p = 1…n, marks [0 if p > 1, dividerFor(dividers, p, n) if p < n]
  export function isDefaultPlayOrder(order: PlayOrder, pageCount: number, dividers: PageDividers): boolean;
  export function samePlayOrder(a: PlayOrder, b: PlayOrder): boolean;   // canonical JSON of the normalized orders
  export interface RollSegment { step: number; page: number; from: number; to: number; rollStart: number; rollEnd: number } // page 0 = blank padding
  export interface Roll { segments: RollSegment[]; length: number; marks: number[]; lastIndex: number; screenHeight: number; seams: number[] }
  export function buildRoll(order: PlayOrder, pageHeight: (page: number) => number, screenHeight: number): Roll;
  export interface ScreenPiece { page: number; step: number; srcTop: number; srcBottom: number; screenTop: number } // src in displayed page px
  export interface ScreenLayout { pieces: ScreenPiece[]; stripAt: number | null; nextMarkAt: number | null; seams: number[] }
  export function screenLayout(roll: Roll, index: number): ScreenLayout;
  export function nextIndex(roll: Roll, index: number): number;          // index + 1 up to lastIndex
  export function prevIndex(roll: Roll, index: number): number;          // index − 1 down to 0
  export function indexAtOrBefore(roll: Roll, position: number): number; // last mark ≤ position, capped at lastIndex
  export function currentPageMarker(roll: Roll, index: number): number;  // page p if the mark is at a step start with from 0, else p + 0.5
  export function editTarget(roll: Roll, index: number): { step: number; page: number; position: number };
  export function gapViolations(roll: Roll): { from: number; to: number }[]; // roll ranges longer than H + 0.5 px between [0, …marks, length]
  export interface RollPoint { step: number; y: number }
  export function rollPointAt(roll: Roll, position: number): RollPoint;
  export const playOrderDamagedText: string;
  export const playOrderNewerText: string;
  export const playOrderLoadFailedText: (file: string, message: string, newerVersion: boolean) => string;
  export const playOrderSaveFailedText: (message: string) => string;
  ```

Model rules the tests pin (spec "Modell"):
- `buildRoll`: each step contributes its visible ranges ([0, 1] minus holes) in order, each as a segment of `(to − from) · pageHeight(page)` px. A step whose last visible range ends at 1 is followed by a blank segment (page 0) of `H − pageHeight(page)` px when that is > 0. Marks: 0, plus each step mark mapped to its roll position (a mark on a hole edge maps to the visible boundary), deduplicated within 0.5 px, sorted. `lastIndex` = the first index k with `marks[k] + H ≥ length`, else the last index. `seams` = roll positions where two consecutive non-blank segments are not continuous on paper (continuous = same step and touching, or `a.to = 1`, `b.from = 0`, `b.step = a.step + 1`), blank padding in between ignored.
- `screenLayout(roll, k)`: `a = marks[k]`; the window `[a, a + H)` is cut at multiples of `H` and at segment ends; each non-blank part becomes a piece with `screenTop = position mod H`; `stripAt = a mod H` when > 0 (else null); `nextMarkAt = marks[k+1] − a` when `a mod H = 0` and `k < lastIndex` (else null); `seams` = roll seams inside the window as screen positions.
- `editTarget`: `position` = the first multiple of `H` ≥ `a` (capped at the start of the last non-blank segment); step and page of the non-blank segment at or after it. After edit: `indexAtOrBefore(roll, position)`.
- Texts (exact):
  - `playOrderDamagedText` = „Der gespeicherte Ablauf passt nicht zu diesem Blatt und wird nicht verwendet. Es wird der Reihe nach geblättert.“
  - `playOrderNewerText` = „Der Ablauf dieses Blatts stammt von einer neueren Version der App. Bitte die App aktualisieren; bis dahin wird der Reihe nach geblättert.“
  - `playOrderLoadFailedText(file, message, newer)` = newer ? „Der Ablauf kann nicht bearbeitet werden: „${file}“ stammt von einer neueren Version der App. Bitte die App aktualisieren.“ : „Der Ablauf kann nicht bearbeitet werden: „${file}“ kann nicht gelesen werden: ${message}“
  - `playOrderSaveFailedText(message)` = „Der Ablauf konnte nicht gespeichert werden: ${message without trailing period}. Er gilt nur, bis das Blatt geschlossen wird.“

- [ ] **Step 1: Write the failing tests** (all pages 100 px, `H = 100` unless stated)

```ts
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
  // plus exact equality for playOrderDamagedText, playOrderNewerText and both variants of playOrderLoadFailedText
});
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/playOrder.test.ts`
Expected: FAIL, `Cannot find module '../src/playOrder'` (or the like).

- [ ] **Step 3: Implement `src/playOrder.ts` with the interfaces and rules above**

- [ ] **Step 4: Run and see them pass**

Run: `npx vitest run tests/playOrder.test.ts && npm run lint`
Expected: all PASS, no lint errors.

- [ ] **Step 5: Commit**

```bash
git add src/playOrder.ts tests/playOrder.test.ts
git commit -m "feat: roll model for the play order of a sheet"
```

---

### Task 2: Edit operations

**Files:**
- Create: `src/playOrderEdit.ts`
- Test: `tests/playOrderEdit.test.ts`

**Interfaces:**
- Consumes: `PlayOrder`, `PlayStep`, `RollPoint`, `normalizePlayOrder`, `defaultPlayOrder` (Task 1).
- Produces (all pure, return a new normalized order, never mutate; an operation that is not allowed returns the input unchanged):
  ```ts
  export function appendStep(order: PlayOrder, page: number): PlayOrder;            // new step { page, marks: [0, 0.5] }
  export function moveStep(order: PlayOrder, from: number, to: number): PlayOrder;  // the step moves with its holes and marks
  export function removeStep(order: PlayOrder, index: number): PlayOrder;           // the last remaining step stays
  export function cutHole(order: PlayOrder, a: RollPoint, b: RollPoint): PlayOrder;  // a/b in any order; split per step (first: y..1, middle: 0..1, last: 0..y)
  export function setHoleEdge(order: PlayOrder, step: number, hole: number, edge: "from" | "to", y: number): PlayOrder; // stays inside its step; from ≤ to
  export function removeHole(order: PlayOrder, step: number, hole: number): PlayOrder;
  export function addMark(order: PlayOrder, at: RollPoint): PlayOrder;              // refused strictly inside a hole
  export function moveMark(order: PlayOrder, step: number, mark: number, to: RollPoint): PlayOrder; // remove + addMark; refused target keeps the old mark
  export function removeMark(order: PlayOrder, step: number, mark: number): PlayOrder;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
const base: PlayOrder = { version: 1, steps: [{ page: 1, marks: [0.5] }, { page: 2, marks: [0, 0.5] }] };
test("appendStep", () => expect(appendStep(base, 1).steps[2]).toEqual({ page: 1, marks: [0, 0.5] }));
test("moveStepKeepsItsHoles", () => {
  const o = cutHole(base, { step: 1, y: 0.2 }, { step: 1, y: 0.4 });
  expect(moveStep(o, 1, 0).steps[0]).toEqual({ page: 2, holes: [[0.2, 0.4]], marks: [0, 0.5] });
});
test("removeLastStepRefused", () => expect(removeStep({ version: 1, steps: [{ page: 1 }] }, 0).steps).toHaveLength(1));
test("cutHoleAcrossSteps", () => {
  const o = cutHole(appendStep(base, 3), { step: 2, y: 0.3 }, { step: 1, y: 0.6 });
  expect(o.steps[1]).toEqual({ page: 2, holes: [[0.6, 1]], marks: [0, 0.5] });
  expect(o.steps[2]).toEqual({ page: 3, holes: [[0, 0.3]], marks: [0, 0.5] }); // 0 is the hole edge and stays
});
test("cutHoleDropsInnerMarks", () => expect(cutHole(base, { step: 0, y: 0.4 }, { step: 0, y: 0.6 }).steps[0].marks).toBeUndefined());
test("addMarkRefusedInHole", () => {
  const o = cutHole(base, { step: 0, y: 0.1 }, { step: 0, y: 0.3 });
  expect(addMark(o, { step: 0, y: 0.2 })).toEqual(o);
  expect(addMark(o, { step: 0, y: 0.3 }).steps[0].marks).toEqual([0.3, 0.5]);
});
test("moveAndRemoveMark", () => {
  expect(moveMark(base, 1, 1, { step: 0, y: 0.25 }).steps.map((s) => s.marks)).toEqual([[0.25, 0.5], [0]]);
  expect(removeMark(base, 0, 0).steps[0].marks).toBeUndefined();
});
test("holeEdgeStaysInStep", () => {
  const o = cutHole(base, { step: 0, y: 0.1 }, { step: 0, y: 0.3 });
  expect(setHoleEdge(o, 0, 0, "to", 1.4).steps[0].holes).toEqual([[0.1, 1]]);
  expect(setHoleEdge(o, 0, 0, "from", 0.6).steps[0].holes).toBeUndefined(); // from is capped at to: zero length, dropped
  expect(removeHole(o, 0, 0).steps[0].holes).toBeUndefined();
});
```

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/playOrderEdit.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `src/playOrderEdit.ts`** (every operation ends with `normalizePlayOrder`)

- [ ] **Step 4: Run and see them pass**

Run: `npx vitest run tests/playOrderEdit.test.ts && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/playOrderEdit.ts tests/playOrderEdit.test.ts
git commit -m "feat: edit operations for the play order"
```

---

### Task 3: Load and save `playOrder`

**Files:**
- Modify: `src/folderConfig.ts` (`FolderConfigPatch.sheet.playOrder`, applied in the write)
- Modify: `src/sheetSettings.ts` (`LoadSheetSettingsResult`, `SheetSettingChange`, `saveSheetSetting`)
- Modify: `src/trcpLib.ts`, `src/trcpRouter.ts` (route `savePlayOrder`; remove `savePageDivider` and `savePageDividerInputSchema`)
- Modify: `tests/folderConfig.test.ts`, `tests/sheetSettings.test.ts`, `tests/pageDividerIpc.test.ts` (drop the `savePageDivider` cases; delete the file if nothing is left)
- Create: `tests/playOrderIpc.test.ts`

**Interfaces:**
- Consumes: `PlayOrder`, `PlayOrderRead`, `parsePlayOrder`, `playOrderSchema` (Task 1).
- Produces:
  ```ts
  // folderConfig.ts
  FolderConfigPatch.sheet.playOrder?: PlayOrder | null;   // set or (null) remove; applied after favorite, before fingerprint; other entry fields kept
  // sheetSettings.ts
  LoadSheetSettingsResult ok: { kind: "ok"; dividers: PageDividers; favorite: boolean; playOrder: PlayOrderRead }
  SheetSettingChange = { favorite: boolean } | { playOrder: PlayOrder | null };
  // trcpLib.ts / trcpRouter.ts
  export const savePlayOrderInputSchema; // { folder, pdfPath, playOrder: playOrderSchema.nullable() }, refined inside the folder like setFavoriteInputSchema
  export function savePlayOrder(input): Promise<{ ok: true } | { ok: false; message: string }>; // tRPC mutation `savePlayOrder`
  ```
- `folderConfigSchema` stays as it is (sheet entries are `.loose()`): a broken `playOrder` passes the file schema; `loadSheetSettings` reports it through `parsePlayOrder` as `damaged`/`newer`.

- [ ] **Step 1: Write the failing tests**

In `tests/folderConfig.test.ts`:
- `playOrder patch sets and removes the field, keeps favorite, pageDividers, unknown fields and other sheets` — write `{ sheet: { key: "a.pdf", playOrder: ds } }` on a file with `sheets["a.pdf"] = { favorite: true, pageDividers: { "1": 0.7 }, x: 1 }` and `sheets["b.pdf"]`; expect `playOrder` equal to `ds`, everything else byte-equal as JSON; then `{ playOrder: null }` → the field is gone, the rest unchanged.
- `playOrder null on an entry with only a fingerprint left removes the entry`.
- `broken playOrder does not make the file unreadable` — `loadFolderConfig` on `sheets["a.pdf"].playOrder = "x"` returns `kind: "ok"`.

In `tests/sheetSettings.test.ts`:
- `loadSheetSettings reports playOrder none/ok/damaged/newer` (four entries, expect `playOrder.kind` accordingly; `ok` carries the normalized order).
- `saveSheetSetting playOrder writes with fingerprint and never writes when unchanged` (mtime of `.config.json` unchanged on a second identical save).

In `tests/playOrderIpc.test.ts`:
- `savePlayOrderInputSchema rejects a sheet outside the folder, a step with page 0, a mark 1.5, an empty steps list; accepts null`.
- `savePlayOrder on an unreadable .config.json returns ok false with „„.config.json“ kann nicht gelesen werden: …“ and leaves the file byte-identical`.

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run tests/folderConfig.test.ts tests/sheetSettings.test.ts tests/playOrderIpc.test.ts`
Expected: FAIL on the new cases (unknown `playOrder` patch / missing export).

- [ ] **Step 3: Implement** the patch (`applyPlayOrder(merged, sheet)` beside `applyFavoriteAndFingerprint`, called in that order; `dropEmptyEntry` stays last), the load result (`parsePlayOrder(entry?.playOrder)`), the change in `saveSheetSetting`, the route; remove `savePageDivider` and its schema and route.

- [ ] **Step 4: Run and see them pass**

Run: `npm test && npm run lint`
Expected: PASS (the `Noten/` cases skip).

- [ ] **Step 5: Commit**

```bash
git add src/folderConfig.ts src/sheetSettings.ts src/trcpLib.ts src/trcpRouter.ts tests/folderConfig.test.ts tests/sheetSettings.test.ts tests/playOrderIpc.test.ts tests/pageDividerIpc.test.ts
git commit -m "feat: load and save the play order of a sheet"
```

---

### Task 4: The viewer shows the roll (default roll, same as today)

The big refactor. No stored order is used yet: every sheet plays `defaultPlayOrder(pageCount, dividers)`. The
divider mode is removed.

**Files:**
- Modify: `src/views/SheetViewer.vue`
- Modify: `src/App.vue` (remove the divider button; app bar color: `store.editMode ? 'red' : store.playOrderMode ? 'teal' : 'primary'`; `onNavBack` checks `playOrderMode`)
- Modify: `src/store/index.ts` (replace `dividerMode`, `dividerModeAvailable`, `toggleDividerMode` by `playOrderMode: false`, `playOrderModeAvailable: false`, `togglePlayOrderMode()`; used from Task 6)
- Modify: `src/pageDivider.ts` (remove `dividersLoadFailedText`, `dividerSaveFailedText`, `clampDivider`, `roundDivider` if unused afterwards)
- Modify: `tests/visual/electronDriver.ts`
- Modify: `tests/visual/pageDivider.visual.ts` (keep the cut cases, drop the divider-mode cases)
- Modify: `tests/visual/sheetLoading.visual.ts` (only selectors that read half-step canvases `data-page="n.5"` or backdrops)
- Create: `tests/visual/sameAsBefore.visual.ts`

**Interfaces:**
- Consumes: Task 1 (`buildRoll`, `screenLayout`, `nextIndex`, `prevIndex`, `indexAtOrBefore`, `currentPageMarker`, `editTarget`, `defaultPlayOrder`).
- Produces (DOM contract for tests, document in AGENTS.md in Task 7):
  - Per page one wrapper `div.pageWrapper[data-page-wrapper="<n>"]` with the source `canvas.pageCanvas[data-page="<n>"]` (pdf.js draws it once per run, `data-rendered` as today) and its overlays `canvas.overlayCanvas[data-page-overlay="<n>"]`. The half-step canvases (`data-page="n.5"`) and backdrops (`data-page-backdrop`) are gone.
  - A piece on screen is a page wrapper (the source one for the first piece of a page, a copy `div.pageWrapper.pageCopy[data-copy-of="<n>"]` holding a `drawImage` copy of the page canvas and of each overlay for every further piece of the same page) with `data-piece="<i>"`, `data-piece-src="<srcTop>,<srcBottom>"`, `data-piece-screen="<screenTop>"` (px, 1 decimal), absolutely positioned at `top: screenTop − srcTop`, centred as today, `clip-path: inset(srcTop px 0 (pageHeight − srcBottom) px 0)`. Wrappers not on screen are `visibility: hidden` (laid out, so the driver's composites of `canvas[data-page]` keep working). Copies are refreshed after their page or its overlays are drawn.
  - `div.rollStrip` (black, 5 px high, width = page width + 100 capped at `window.outerWidth`, centred) at `stripAt` when not null.
  - The red marks `.splitIndicator` with today's formula, centred at `nextMarkAt` (hidden when null).
  - `div.rollSeam` (1 px line, `rgba(0,0,0,0.35)`, full page width) at each `seams` entry (none for a default roll).
  - `#sheetViewerWrapper` attributes `data-roll-mark="<index>"` and `data-current-page="<currentPageMarker>"`.
  - State: `rollIndex` ref; `roll` computed from the play order, `pageSizes` heights and `H` = max displayed page height. ArrowRight / click right → `nextIndex`; ArrowLeft / click left → `prevIndex`. A resize keeps `rollIndex` (clamped to `lastIndex`). Dividers arriving later rebuild the roll and set `rollIndex = indexAtOrBefore(newRoll, oldRoll.marks[rollIndex])`.
  - Edit mode: on entering, `const t = editTarget(roll, rollIndex)`; `currentPage.value = t.page`; the layout becomes the whole page `t.page` from the top (one piece); on leaving, `rollIndex = indexAtOrBefore(roll, t.position)`. `currentPage` keeps its role for `createFabricCanvas`, `saveDrawnData`, `startZoomRenderer`.
- Driver (`tests/visual/electronDriver.ts`):
  - `rendererCurrentPage` reads `data-current-page` (falls back to today's logic when the attribute is missing: the baseline apps).
  - `cutState(turn)` keeps its return shape, computed from the pieces in the state `data-current-page = turn + 0.5`: `ratio` = the piece of page `turn + 1` `srcBottom / pageHeight`, `backdropPx` = `stripAt + 5`, `pageHeightPx`, `marksTopPx` as today.
  - New on `SheetSession`: `captureScreen(): Promise<Img>` (PNG of `#sheetViewerWrapper` via `locator.screenshot`), `rollMark(): Promise<number>`, `pressNext()`, `pressPrev()` (ArrowRight/ArrowLeft, wait until `data-roll-mark` changed or 2 s passed for an end), `pieces(): Promise<{ page: number; src: [number, number]; screen: number }[]>`.
  - `openSheet` option `loadedMarker?: boolean`: for an app built at a ref, wait for `SHEET_LOADED` (02db1ee has it) instead of the old `.overlay`.
  - Remove the divider-mode helpers (`clickDividerButton`, `toggleDividerMode`, `dividerModeOn`, `dragDivider`, `dividerLabel`, `clickDividerControl`).

- [ ] **Step 1: Write the failing visual test `tests/visual/sameAsBefore.visual.ts`**

Builds the app at `PLAY_ORDER_BASELINE_REF` (default `02db1ee`) with `buildAppAtRef` and the current app; on synthetic folders below `test-results/visual/work/` (pattern of `pageDivider.visual.ts`) opens the same sheet in both (`loadedMarker: true` for the baseline) and compares `captureScreen()` after every press forward to the end and back to the start; `diffRatio(old, new).ratio ≤ 0.001` per screen; diffs written to `test-results/visual/diff/sameAsBefore/` on failure. Cases:
- `threePagesNoDividers` (makePdf 3 pages)
- `threePagesWithDividers` (`.config.json` `pageDividers: { "1": 0.7, "2": 0.3 }`)
- `onePage` (no press changes the screen)
- `markupOnPage2` (markup prepared as in `sheetLoading.visual.ts`)
- `resizeInHalfStep` (in state 1, `resizeContent(1000, 1400)` in both, compare)

Each case also asserts the PDF and `.config.json` stay byte-identical.

- [ ] **Step 2: Run it against the unchanged viewer**

Run: `npx vitest run -c vitest.visual.config.mts tests/visual/sameAsBefore.visual.ts`
Expected: FAIL only because `captureScreen`/`pressNext` are missing → add them to the driver first (with the `data-roll-mark` wait falling back to a 300 ms settle when the attribute is missing), rerun: PASS (old viewer vs. old viewer). This is the guard for the refactor.

- [ ] **Step 3: Implement the roll display in `SheetViewer.vue`** (template, `renderPdf`/`drawPage` keep their order and markers; replace `copyPageToHalfPageAndBackdrop`, `applyCut`, `applyAllCuts`, `setOverlayVisible`, `isPageVisible`, `nextPage`, `prevPage`, `getSplitIndicatorStyle` by `applyLayout()` driven by `screenLayout(roll, rollIndex)` or the edit layout; remove the divider mode with its watch, handlers, `dividerTurn`, `DIVIDER_GRAB_PX`, styles and template; keep `loadDividers` as the loader of the sheet settings), the store change and the App.vue change.

- [ ] **Step 4: Adapt the driver and the existing visual tests**

`pageDivider.visual.ts`: keep „cut at the stored divider“, „cut in the middle without one“, „after a resize“, „single-page PDF“; delete the mode cases. `sheetLoading.visual.ts`: replace half-step selectors by `pieces()`.

- [ ] **Step 5: Run the guards**

Run: `npx vitest run -c vitest.visual.config.mts tests/visual/sameAsBefore.visual.ts tests/visual/pageDivider.visual.ts tests/visual/sheetLoading.visual.ts tests/visual/editZoom.visual.ts tests/visual/whitePen.visual.ts tests/visual/iconHitbox.visual.ts tests/visual/writeBlock.visual.ts tests/visual/favorites.visual.ts`
Expected: all PASS.

Run: `npm test && npm run lint`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/views/SheetViewer.vue src/App.vue src/store/index.ts src/pageDivider.ts tests/visual/electronDriver.ts tests/visual/pageDivider.visual.ts tests/visual/sheetLoading.visual.ts tests/visual/sameAsBefore.visual.ts
git commit -m "refactor: show every sheet as a roll of its pages; drop the divider mode"
```

---

### Task 5: Play a stored order

**Files:**
- Modify: `src/views/SheetViewer.vue`
- Create: `tests/visual/playOrder.visual.ts` (playing cases; Task 6 adds the overview cases)
- Modify: `tests/visual/electronDriver.ts` only if a helper is missing

**Interfaces:**
- Consumes: `LoadSheetSettingsResult.playOrder` (Task 3); `fitsPdf`, `gapViolations`, `defaultPlayOrder`, texts (Task 1).
- Produces in `SheetViewer.vue`: `storedOrder: Ref<PlayOrderRead>`; `activeOrder` computed = the stored order when `kind === "ok"`, it fits the PDF and its roll has no `gapViolations`, else `defaultPlayOrder(pageCount, dividers)`. `playOrderProblem: Ref<"damaged" | "newer" | null>` (damaged also for not fitting / violations). On the first time a problem is known for this open, `notices.show(playOrderDamagedText | playOrderNewerText)`. Exposed to Task 6: `storedOrder`, `activeOrder`, `playOrderProblem`, `roll`, `pageSizes`, `rollIndex`.

- [ ] **Step 1: Write the failing tests in `tests/visual/playOrder.visual.ts`** (synthetic folders; `.config.json` prepared with `playOrder`; PDF made with `makePdf` and per page a distinct markup text so pieces are identifiable; expected screens are composed from `captureView(page)` crops with the model's `screenLayout` and compared with `diffRatio ≤ 0.002`)
- `dsExamplePressByPress` — the spec example: after each press `pieces()` equals `screenLayout(buildRoll(order, heights, H), k).pieces` (heights from the page canvases), the screen equals the composition, the part that stays on screen is pixel-identical before and after the press, after press 3 the piece at screen top is page 1 from 0.5; one more press after the end changes nothing; back to the start works.
- `codaDirectlyBelow` — `To Coda` at 0.5 of page 2 jumping to page 3: page 3 from 0 sits directly below page 2's upper half.
- `samePageTwiceOnScreen` — order `[{page:1, holes:[[0.25,0.5]]}]` + `[{page:1}]`: two pieces of page 1 at once, both with page 1's markup.
- `resizeKeepsMark` — at mark 3 of the D.S. example, `resizeContent(1000, 1400)`: `rollMark()` is still 3 and `pieces()` match the model for the new heights.
- `pencilAfterJump` — at mark 3 open the pencil: the edit canvas edits page 1 (`captureEdit` compares with page 1); close it: `rollMark()` is 4.
- `lateSettingsKeepPosition` — `.config.json` held with `holdFile` (as in `pageDivider.visual.ts`, skips without FIFO support): press twice on the default roll, release the file with the D.S. order: `rollMark()` = `indexAtOrBefore(newRoll, oldRoll.marks[2])`.
- `damagedOrderPlaysDefault` — `playOrder: { version: 1, steps: [{ page: 9 }] }`: notice `playOrderDamagedText`, screens as the default roll.
- `newerOrderPlaysDefault` — `playOrder: { version: 2 }`: notice `playOrderNewerText`.
- every case: PDF and `.config.json` byte-identical, no network request.

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run -c vitest.visual.config.mts tests/visual/playOrder.visual.ts`
Expected: FAIL (the stored order is not used yet).

- [ ] **Step 3: Implement** reading `result.playOrder` in `loadDividers`, `activeOrder`, `playOrderProblem` and the notices; seams and copies already come from Task 4.

- [ ] **Step 4: Run and see them pass**

Run: `npx vitest run -c vitest.visual.config.mts tests/visual/playOrder.visual.ts tests/visual/sameAsBefore.visual.ts && npm test && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/views/SheetViewer.vue tests/visual/playOrder.visual.ts tests/visual/electronDriver.ts
git commit -m "feat: turn pages along the stored play order"
```

---

### Task 6: The overview (Gesamtübersicht)

**Files:**
- Create: `src/components/PlayOrderEditor.vue`
- Modify: `src/views/SheetViewer.vue` (opens the editor, saves), `src/App.vue` (button), `src/store/index.ts` (from Task 4)
- Modify: `tests/visual/playOrder.visual.ts` (overview cases), `tests/visual/electronDriver.ts` (`touchAt`)

**Interfaces:**
- Consumes: Task 2 operations; Task 1 `buildRoll`, `gapViolations`, `rollPointAt`, `defaultPlayOrder`, `isDefaultPlayOrder`, `samePlayOrder`, texts; Task 3 `savePlayOrder`; Task 5 `storedOrder`, `activeOrder`, `playOrderProblem`, `pageSizes`.
- `PlayOrderEditor.vue` props: `pageCount: number`, `pageLayers: (page: number) => HTMLCanvasElement[]` (the source page canvas, then its markup overlays; drawn scaled for thumbnails and the roll, so markup is visible), `pageHeight: (page: number) => number` (displayed px), `screenHeight: number`, `initial: PlayOrder`, `defaultOrder: PlayOrder`, `replacesStored: boolean` (shows `data-testid="po-replace-hint"` „Der gespeicherte Ablauf ist beschädigt und wird beim Speichern ersetzt.“). Emits `done(order: PlayOrder)`, `cancel()`.
- Test ids: palette `po-page-<n>`; order row `po-step-<i>`, its × `po-step-remove-<i>`; `po-reset` („Zurücksetzen“); tools `po-tool-hole` („Loch schneiden“), `po-tool-mark` („Blättermarke“); `po-cancel` („Abbrechen“), `po-done` („Fertig“); roll `po-roll` with steps `po-roll-step-<i>` (label „Seite <n>“), holes `.poHole[data-step][data-hole]` (grey, text „übersprungen“), marks `.poMark[data-step][data-mark]` (green line `#1D9E75`, 2 px, grab area 48 px), delete button `po-delete` („Löschen“) beside a tapped hole or mark, gap areas `.poGap` (red), gap hint `po-gap-hint` „Zwischen zwei Blättermarken liegt mehr als ein Bildschirm. Bitte dort eine Blättermarke setzen.“ shown when „Fertig“ is pressed with violations (nothing emitted).
- Behaviour (spec „Gesamtübersicht“): palette tap → `appendStep`; order row: pointer drag reorders (`moveStep`), × → `removeStep`; „Zurücksetzen“ → `defaultOrder`; with `po-tool-hole` a drag on the roll → `cutHole(rollPoint(start), rollPoint(end))`; with `po-tool-mark` a tap → `addMark`; without a tool a drag scrolls the roll (`touch-action: pan-y`), with a tool `touch-action: none`; dragging a hole edge → `setHoleEdge`, a mark → `moveMark`; tap on hole/mark → `po-delete`. The roll shows every step as the whole page (holes grey on top), page width = roll width minus an 80 px label column; display y → `{ step, y }` directly from the step element boxes. Gap areas come from `gapViolations(buildRoll(order, pageHeight, screenHeight))` mapped back with `rollPointAt`.
- App bar: button `data-testid="play-order-button"`, icon `mdi-playlist-edit` (in the mode `mdi-close` = Abbrechen), disabled while `!store.playOrderModeAvailable || store.editMode`; the pencil is disabled while `store.playOrderMode`. `playOrderModeAvailable` = every page drawn and the sheet settings loaded and the sheet inside the folder (the divider rule of today, also for one page).
- SheetViewer on opening the mode: unreadable `.config.json` → mode off, `notices.show(playOrderLoadFailedText(file, message, newer))`; `playOrderProblem === "newer"` → mode off, `notices.show(playOrderNewerText)`; else the editor with `initial = activeOrder` (`storedOrder` when ok and fitting, else default), `replacesStored = playOrderProblem === "damaged"`. On `done(order)`: `changed = replacesStored || !samePlayOrder(order, initial)`; if changed, save `isDefaultPlayOrder(order, …) ? null : order` with `client.savePlayOrder` (failure → `notices.show(playOrderSaveFailedText(message))`, the order holds until the sheet closes); in every case use `order` from now on, `rollIndex = 0`, mode off. `cancel()` and the app bar's back arrow: discard, mode off (the arrow also leaves the sheet). Arrow keys and clicks do nothing in the mode.
- Driver: `touchAt(type, points)` = `touch` in window CSS px (no edit-canvas offset).

- [ ] **Step 1: Write the failing tests in `tests/visual/playOrder.visual.ts`** (all input by `touchAt` taps and drags)
- `buildDsOrderByTouch` — default 2-page sheet: tap `po-page-1`, `po-page-2`; cut a hole on step 2 from its top to 0.5; Fertig: `.config.json` `playOrder` equals the D.S. order (normalized) and nothing else in the file changed; the view stands at mark 0 and plays as in `dsExamplePressByPress`.
- `reorderAndRemove` — drag `po-step-2` before `po-step-0`, × on one step: order row and roll follow; Abbrechen: `.config.json` byte-identical, the old order plays.
- `holeAcrossPageBoundary` — hole from 0.7 of step 0 to 0.3 of step 1: stored as two holes.
- `markSetMoveDelete` — set a mark, drag it, tap it, `po-delete`: marks as expected in the stored order.
- `gapRefused` — delete marks until a gap > one screen: `.poGap` visible, Fertig shows `po-gap-hint`, nothing written.
- `openCloseWritesNothing` — open, Fertig without change: `.config.json` byte-identical (also when it does not exist).
- `resetRemovesField` — stored D.S. order, Zurücksetzen, Fertig: `playOrder` gone, `pageDividers` untouched.
- `damagedReplacedOnDone` — damaged stored order: `po-replace-hint` shown; Fertig without change removes `playOrder`.
- `unreadableConfig` — broken `.config.json`: button shows the `playOrderLoadFailedText` notice and opens nothing; file byte-identical.
- `newerOrderNotEditable` — `version: 2`: notice `playOrderNewerText`, no editor.
- `excludesPencil` — in the mode the pencil is disabled; while editing the button is disabled.
- every case: PDF byte-identical.

- [ ] **Step 2: Run and see them fail**

Run: `npx vitest run -c vitest.visual.config.mts tests/visual/playOrder.visual.ts`
Expected: the new cases FAIL (no button / editor).

- [ ] **Step 3: Implement** `PlayOrderEditor.vue`, the SheetViewer wiring, the App.vue button, `touchAt`.

- [ ] **Step 4: Run and see them pass**

Run: `npx vitest run -c vitest.visual.config.mts tests/visual/playOrder.visual.ts && npm test && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/PlayOrderEditor.vue src/views/SheetViewer.vue src/App.vue src/store/index.ts tests/visual/playOrder.visual.ts tests/visual/electronDriver.ts
git commit -m "feat: touch overview to edit the play order of a sheet"
```

---

### Task 7: Docs and the whole run

**Files:**
- Modify: `AGENTS.md` (new section „Ablauf (Notenrolle)“ after „Page divider“: model file, storage, DOM contract and markers from Task 4, overview test ids, tests; „Page divider“: the dividers are the default marks, no divider mode; the visual-tests list gains `sameAsBefore.visual.ts` and `playOrder.visual.ts`; „Loading a sheet“: the half-step canvases are gone, markers unchanged)
- Modify: `docs/superpowers/specs/2026-11-23-page-divider-design.md` (one line under „Stand“: „Teiler-Modus ersetzt durch `2026-12-27-play-order-design.md`“)

- [ ] **Step 1: Update the docs**

- [ ] **Step 2: Run everything that runs without the corpus**

Run: `npm run lint && npm test && npm run test:visual`
Expected: all PASS; corpus cases skip without `Noten/`. With the corpus present, `compare.visual.ts` may show only the 6 known symbol-font differences (memory note: accepted until a new baseline).

- [ ] **Step 3: Commit**

```bash
git add AGENTS.md docs/superpowers/specs/2026-11-23-page-divider-design.md
git commit -m "docs: play order per sheet"
```
