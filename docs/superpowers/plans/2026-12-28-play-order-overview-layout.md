# Play-order overview layout and step preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The play-order overview gets one top row (PDF pages + order), a horizontal roll with pale marks and the end
zone, a row of previews of every press below it, and sharper pictures in which thin staff lines show.

**Architecture:** Pure helpers compute the downscale steps (`src/markup/downscale.ts`) and the preview frames
(`src/playOrderPreview.ts`, from `screenLayout` and a pure `rollEndBlanks` moved out of the viewer); the overview
(`src/components/PlayOrderEditor.vue`) lays the roll out left to right, maps a finger by x to a step and by y to a
share, and paints pictures through one cache of downscaled page pictures.

**Tech Stack:** TypeScript, Vue 3 + Vuetify, canvas 2D, vitest, Playwright-Electron visual tests.

**Spec:** `docs/superpowers/specs/2026-12-28-play-order-overview-layout-design.md` (German, binding), with
`docs/superpowers/specs/2026-12-28-play-order-marks-design.md`. This plan replaces Tasks 2 and 3 of
`docs/superpowers/plans/2026-12-28-play-order-marks.md` (Task 1 of that plan is done: `1f8f6cd`, providing
`rollPositionOf`, `endZoneStart`, `markState`).

## Global Constraints

- Every UI text German; hint text exact: „Hier ist das Ende schon zu sehen.“ (`po-end-hint`); labels „PDF:“,
  „Ablauf:“, „Seite n“, „Start“, „Druck n“.
- Touch only; a tap in the overview never turns the page; the pedal and arrows do nothing in the overview (unchanged).
- Pictures: stepwise halving with `imageSmoothingQuality = "high"`, device pixel ratio capped at 2, no new pdf.js render;
  per page at most one picture per size in use, old sizes dropped.
- Preview frames: exactly marks `0..roll.lastIndex`; the viewer's screen size (`screenWidth`, `screenHeight` props);
  the new part of press k is roll range `[marks[k-1] + H, marks[k] + H)` on the screen ring, tinted teal; „Start“ untinted.
- Roll: one scale for all pages (the tallest fills the roll area's height minus padding and the label), steps left to
  right, horizontal scroll, edge scroll zone 60 px at the left/right edge during a cut, mark or edge drag.
- Kept test ids: `po-tool-hole`, `po-tool-mark`, `po-cancel`, `po-done`, `po-page-<n>`, `po-step-<i>`,
  `po-step-remove-<i>`, `po-reset`, `po-roll`, `po-roll-step-<i>`, `po-delete`, `po-gap-hint`, `po-replace-hint`,
  `.poHole[data-step][data-hole]`, `.poMark[data-step][data-mark]`. New: `po-top-row`, `po-end-zone`, `po-end-hint`,
  `po-preview`, `po-preview-frame-<k>` (canvas, `data-mark-index`), `.poMark[data-inactive="hole"|"end"]`.
- A sheet without a stored order plays exactly as before (`sameAsBefore.visual.ts` green); every visual case checks the
  PDF stays byte-identical and no network request; headless only; never open `Noten/`.

## Review Focus

- A hole cut from page 3 back to page 1 (right to left) and one ending in the gap between two pages: the right parts are
  cut (nearer page edge).
- Thin staff lines: a 1 px line on the page is visible (not white) in the roll picture and in a preview frame.
- A page shown twice (D.S.) in one preview frame: both pieces drawn, the re-shown page tinted as new.
- Resize of the window while the overview is open: roll pictures and preview frames repaint at the new size, the old
  cache entries are dropped.
- The last frame of a roll that ends inside the screen shows white past the end exactly as the viewer does.

---

### Task 1: Downscale and preview model (pure)

**Files:**
- Create: `src/markup/downscale.ts`, `src/playOrderPreview.ts`
- Modify: `src/playOrder.ts` (add `rollEndBlanks`), `src/views/SheetViewer.vue` (use it instead of its own computed)
- Test: `tests/markup/downscale.test.ts`, `tests/playOrderPreview.test.ts`, `tests/playOrder.test.ts`

**Interfaces:**
- Produces:
  - `downscaleSteps(src: Size, dst: Size): Size[]` — sizes to draw through: halve (rounded up) while the next half is
    still ≥ the target in both dimensions, then the target; `[dst]` when `src` ≤ 2× `dst`.
  - `drawDownscaled(target: HTMLCanvasElement, sources: CanvasImageSource-with-size[], width: number, height: number): void`
    — composes the sources (page canvas then overlays) at source size, then draws through `downscaleSteps` on scratch
    canvases with `imageSmoothingQuality = "high"`; white background.
  - `rollEndBlanks(roll: Roll, index: number): { top: number; height: number }[]` — moved verbatim from the viewer's
    computed (same 0.5 px rule).
  - `previewFrames(roll: Roll, pageWidth: (page: number) => number, screenWidth: number): PreviewFrame[]` with
    `PreviewFrame = { markIndex: number; pieces: { page: number; srcTop: number; srcBottom: number; screenTop: number;
    left: number; width: number }[]; stripAt: number | null; seams: number[]; nextMarkAt: number | null;
    blanks: { top: number; height: number }[]; fresh: { top: number; height: number }[]; bandLeft: number;
    bandWidth: number }` — one per mark `0..lastIndex`; pieces centred in the band of the widest page on that screen
    (as `pieceBoxes` does), the band centred in `screenWidth`; `fresh` = the screen places (ring, may wrap into two) of
    `[marks[k-1] + H, marks[k] + H)` clipped to the roll length, empty for k = 0.

- [ ] **Step 1: Failing tests.**
  - `downscaleSteps`: `{1200,1700}→{150,212}` gives `[{600,850},{300,425},{150,212}]`; `{300,400}→{200,260}` gives
    `[{200,260}]`; never a step smaller than the target.
  - `rollEndBlanksMoved`: the cases the viewer relied on (no blank on the last page of a default roll; one blank; a
    wrapping blank as two ranges).
  - `previewFrames` on the spec's D.S. example (`tests/playOrder.test.ts` has its order; heights 100, H 100, screen
    width 80, page width 70): frame count = `lastIndex + 1`; frame 0 `fresh` empty; the frame after the jump has the
    segno piece at screen top 0 and its `fresh` covering it; a frame past the end has `blanks` equal to
    `rollEndBlanks`; pieces `left` = 5 (centred).
- [ ] **Step 2:** `npx vitest run tests/markup/downscale.test.ts tests/playOrderPreview.test.ts tests/playOrder.test.ts` — FAIL.
- [ ] **Step 3:** Implement; the viewer uses `rollEndBlanks(roll.value, shownIndex.value)`.
- [ ] **Step 4:** the same run PASS, then `npm test`, `npm run lint`.
- [ ] **Step 5: Commit** `feat: downscale steps and preview frames for the play-order overview`.

### Task 2: Overview layout, roll and pictures

**Files:**
- Modify: `src/components/PlayOrderEditor.vue`, `src/views/SheetViewer.vue` (pass `:screen-width`, the width the
  viewer's screen band is centred in)
- Test: `tests/visual/playOrder.visual.ts`

**Interfaces:**
- Consumes: Task 1; `markState`, `endZoneStart`, `rollPositionOf`, `buildRoll`, `gapViolations` from `src/playOrder.ts`.
- Produces: the layout of the spec (one wrapping top row `po-top-row`; roll steps left to right with the label above;
  pale marks; `po-end-zone`; `po-end-hint`), `pointAt(clientX, clientY)` (step by x, nearer page edge in gaps, before
  the first page its start, after the last its end; share by y), the cut preview per affected step, left/right edge
  scroll; every picture painted with `drawDownscaled` through a cache keyed by page and CSS size × ratio (≤ 2) and the
  page's `drawnRuns`, entries of sizes no longer in use dropped.

- [ ] **Step 1: Adapt the overview helpers and cases** in `tests/visual/playOrder.visual.ts` to the horizontal roll
  (`rollPoints` / `tapRoll` / drags by step box x and share y; the edge scroll case drags to the right edge). Add
  failing cases:
  - `topRowIsOneRow`: on 3 pages with 5 steps, `po-page-*` and `po-step-*` share one row (same top within 4 px).
  - `rollIsHorizontal`: `po-roll-step-1` lies right of `po-roll-step-0`, same top; the roll scrolls sideways.
  - `holeRightToLeftAcrossPages` and `holeEndingInGap` (Review Focus 1), checking `.poHole` positions and the saved order.
  - From the marks plan: `holeOverMarkComesBack`, `appendMiddleMark`, `endZoneRefusesMark`, `removedLastStepMarkPale`
    (as written in `docs/superpowers/plans/2026-12-28-play-order-marks.md` Task 2, now on the horizontal roll).
  - `thinLinesVisible`: a synthetic PDF page with 1 px black horizontal lines every 20 pt; in the roll picture of that
    page every line row has dark pixels (darker than 200 of 255 on at least half the width).
- [ ] **Step 2:** run the new cases — FAIL (`npx vitest run -c vitest.visual.config.mts tests/visual/playOrder.visual.ts -t "<names>"`).
- [ ] **Step 3:** Implement the layout, gestures, pale marks / end zone / hint (a tap in the end zone with „Blättermarke“
  shows the hint for 3 s; a mark dragged to a place where it would not be `"active"` stays where it was), the picture
  cache.
- [ ] **Step 4:** the whole `playOrder.visual.ts` and `sameAsBefore.visual.ts` PASS; `npm test`, `npm run lint`.
- [ ] **Step 5: Commit** `feat: the play-order overview in one row with the roll side by side and sharper pictures`.

### Task 3: Preview of the presses

**Files:**
- Modify: `src/components/PlayOrderEditor.vue`
- Test: `tests/visual/playOrder.visual.ts`

**Interfaces:**
- Consumes: `previewFrames` (Task 1), the picture cache (Task 2).
- Produces: `po-preview` below the roll (about a third of the height below the top row), one canvas
  `po-preview-frame-<k>` per frame with `data-mark-index`, a label above („Start“, „Druck k“), horizontal scroll;
  drawn from the cached page pictures: pieces, the 5 px black strip, seams (fine line), the red next-mark line, white
  blanks, the teal tint (alpha about 0.15) over `fresh`; repainted on every order change and on a size change.

- [ ] **Step 1: Failing cases:**
  - `previewCountsPresses`: D.S. example → `po-preview-frame-*` count = presses + 1 (as the viewer turns: press the
    pedal until the mark no longer changes and count).
  - `previewMatchesViewer`: for each frame k, the viewer after k presses (overview closed) and the frame, both scaled
    to the frame size: mean absolute difference per channel ≤ 12 (the tint area excluded).
  - `previewFollowsEdit`: cutting a hole changes the frame count / pixels without closing the overview.
  - `previewTintsNew`: in frame 1 the region of the new part is teal-tinted (green-blue above red), frame 0 is not.
- [ ] **Step 2:** run — FAIL. **Step 3:** implement. **Step 4:** the whole `playOrder.visual.ts` PASS, `npm test`, lint.
- [ ] **Step 5: Commit** `feat: preview of every press in the play-order overview`.

### Task 4: Docs

- [ ] `AGENTS.md` "Ablauf (Notenrolle)": the overview's new layout, the horizontal roll and edge scroll, pale marks /
  end zone / hint / appending, the preview, the picture quality, the new test ids and cases; one line in
  `docs/superpowers/specs/2026-12-27-play-order-design.md` pointing to the two new specs. `npm run lint`, `npm test`.
- [ ] **Commit** `docs: play-order overview layout, step preview and marks`.
