# Always-on Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the separate pen mode: marks can always be selected (long press), moved, cloned and deleted on every
piece of the roll; the pen, symbols and text live in the title bar; new symbols/texts are placed by a tap; a mark can be
dragged onto another page; zoom works always; changes save automatically.

**Architecture:** The read-only markup overlays become one interactive fabric canvas per screen piece (`PieceEditors`,
`src/markup/pieceEditors.ts`), in page canvas points exactly like today's overlay, placed and clipped by a pure geometry
module (`src/markup/pieceGeometry.ts`). One DOM input module (`src/markup/sheetInput.ts`) sits in front of fabric and
classifies every pointer with a pure press tracker (`src/markup/pressGestures.ts`: tap / long press / drag) and the
existing two-finger gesture tracker. `markupPages` stays the single source of a page's marks: every finished change
updates it, reloads the other pieces of that page and schedules a save.

**Tech Stack:** Electron, Vue 3, Vuetify 4, Pinia, fabric 6, pdf.js, vitest, Playwright-Electron visual harness.

**Spec:** `docs/superpowers/specs/2026-12-28-always-on-editing-design.md` (German, approved). Context: AGENTS.md sections
"Markup storage", "Zoom in edit mode", "Symbol boxes", "White pen", "Ablauf (Notenrolle)".

## Global Constraints

- Pen off: a short tap always turns (by the window half, as today), also on a mark; it never selects, moves or draws.
- Long press: `LONG_PRESS_MS = 500`, finger moves at most `LONG_PRESS_SLOP_PX = 10` CSS px.
- Long press and drag are one gesture: after the long press selects, moving on moves the mark at once; lifting keeps it
  selected. The release after a long press never turns. A long press on empty paper without a drag counts as a tap.
- With a selection: a short tap beside it only deselects (no turn); pedal / arrows turn and deselect.
- Pen on: a finger draws, a tap does not turn, pedal/arrows turn. Title bar red; play order, favorite and set-list buttons
  hidden; the back arrow stays and switches the pen off.
- Symbols ♪ and text T are always in the title bar (pen on or off) while editing is allowed.
- Placing: hint text exactly „Tippe auf die Stelle“ plus ✕; the next tap on a drawn piece places the symbol/text with its
  centre under the finger; that tap never turns; pedal/arrows turn and placing stays ready.
- A stroke, symbol, text or moved mark that reaches past its piece is cut only in the picture; its data stays whole on
  that page.
- Zoom always: `MIN_ZOOM` 1 – `MAX_ZOOM` 20; two fingers, Ctrl+wheel, trackpad pinch; plain / Shift wheel pan **only when
  zoomed**; turning keeps the zoom; window resize resets it; title-bar „ganze Seite“ (`mdi-fit-to-page-outline`) while
  zoomed.
- Autosave `AUTOSAVE_DELAY_MS = 2000` after the last finished change of a page, plus on leaving the sheet and on window
  close (close guard). Errors as today (notice, retry every 30 s).
- Pedal during a stroke: the stroke is ended and kept, then the turn. During a drag: the mark returns, then the turn.
- Editing (long press, ✏ ♪ T) waits for: every page drawn, the write check returned without a block, the sheet settings
  loaded; never in the play-order overview. A write-blocked PDF: marks only visible, ✏ ♪ T look disabled and a tap on
  them shows the reason (today's notice text).
- `PEN_SIZES` 1, 6, 18 (first is default); marker has no white; size only for the pencil.
- Unchanged: PDF storage format, writer, check on open, migration, `.config.json`, whiteout order rules, symbol boxes.
- Every UI text German. Visual tests headless; never open anything in `Noten/`; every visual case checks the PDF is
  byte-identical unless the case saves, and no network request.
- Conventional Commits, each commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Branch
  `feat/play-order` (this builds on the roll).

## Review Focus

1. Quick taps right after a long press or while something is selected (rehearsal turning) — the release after the long
   press must not turn, the next tap only deselects, the one after turns. Test in Task 1 and Task 3.
2. A piece whose page is not drawn yet (white) or the white region past the roll end — long press and placement do
   nothing there and a tap still turns. Test in Task 3 and Task 5.
3. Leaving the sheet or closing the window less than 2 s after a change — the change is saved. Test in Task 4.
4. Moving a mark between pages of different displayed size — it keeps its on-screen size and lands under the finger.
   Test in Task 7.
5. A window resize while a mark is selected, dragged or zoomed — selection gone, zoom reset, the mark where it was, no
   save without a change. Test in Task 4.

---

### Task 1: Piece geometry and press tracker (pure)

**Files:**
- Create: `src/markup/pieceGeometry.ts`, `src/markup/pressGestures.ts`
- Test: `tests/markup/pieceGeometry.test.ts`, `tests/markup/pressGestures.test.ts`

**Interfaces:**
- Consumes: `ScreenPiece`/`ScreenLayout` from `src/playOrder.ts`; `ZoomView`, `Size`, `Point`, `FIT_VIEW`,
  `isZoomed` from `src/markup/editZoom.ts`.
- Produces (`pieceGeometry.ts`):
  ```ts
  export interface PieceBox { index: number; page: number; screenTop: number; srcTop: number; srcBottom: number;
    displayed: Size /* CSS size of the page */; scene: Size /* page canvas points = trunc(displayed) */ }
  export interface Band { top: number; height: number } // screen bands that are no piece (strip, seams ±2px, roll end)
  export function pieceBoxes(layout: ScreenLayout, displayed: (page: number) => Size): PieceBox[];
  export function blankBands(layout: ScreenLayout, rollEnd: Band[]): Band[];
  export function pieceAt(boxes: PieceBox[], blanks: Band[], at: Point, view: ZoomView): PieceBox | null;
  export function screenToScene(box: PieceBox, at: Point, view: ZoomView): Point;
  export function sceneToScreen(box: PieceBox, p: Point, view: ZoomView): Point;
  export interface EditorGeometry { canvas: Size; cssSize: Size; left: number; top: number;
    viewportTransform: [number, number, number, number, number, number]; clip: string }
  export function editorGeometry(box: PieceBox, view: ZoomView, screen: Size): EditorGeometry;
  export function moveScale(from: PieceBox, to: PieceBox): { sx: number; sy: number };
  ```
  Screen coordinates are CSS px relative to `#sheetViewerWrapper`'s top-left. `scene.width = Math.trunc(displayed.width)`
  (what a canvas of that CSS width gets, as today's overlay). Scene → screen at view `v`:
  `x = v.zoom * x_s * (displayed.width / scene.width) + v.x`,
  `y = v.zoom * (y_s * (displayed.height / scene.height) + screenTop - srcTop) + v.y`.
  `editorGeometry` at zoom 1: `canvas = scene`, `cssSize = displayed`, `left = 0`, `top = screenTop - srcTop`, identity
  transform, `clip = inset(srcTop px 0 (displayed.height - srcBottom) px 0)` (same as `placePiece`). Zoomed:
  `canvas = cssSize = { width: Math.trunc(screen.width), height: Math.trunc(screen.height) }`, `left = top = 0`,
  transform per the formula above, `clip` = the zoomed piece rectangle (`inset(top px 0 bottom px 0)` with
  `top = v.y + v.zoom * screenTop`, `bottom = screen.height - (v.y + v.zoom * (screenTop + srcBottom - srcTop))`).
  `moveScale(from, to)` = ratio of the two scene→screen scales (`from` over `to`), so a moved object keeps its screen size.
- Produces (`pressGestures.ts`):
  ```ts
  export const LONG_PRESS_MS = 500;
  export const LONG_PRESS_SLOP_PX = 10;
  export type PressEvent =
    | { kind: "none" }
    | { kind: "tap"; at: Point }          // up before LONG_PRESS_MS within the slop
    | { kind: "longPress"; at: Point }    // tick reached LONG_PRESS_MS within the slop
    | { kind: "dragMove"; from: Point; at: Point }  // after longPress (or dragAtOnce), beyond the slop
    | { kind: "dragEnd"; at: Point }
    | { kind: "release"; at: Point }      // up after longPress, or dragAtOnce, without a drag
    | { kind: "cancel"; wasDragging: boolean }; // moved beyond the slop before the long press, or cancel()
  export interface PressTracker {
    down(at: Point, timeMs: number, opts?: { dragAtOnce?: boolean }): PressEvent;
    move(at: Point, timeMs: number): PressEvent;
    up(timeMs: number): PressEvent;
    tick(timeMs: number): PressEvent;
    cancel(): PressEvent;
  }
  export function createPressTracker(): PressTracker;
  ```
  One finger at a time (the caller cancels for a second finger). `dragAtOnce` (finger on the current selection): moves
  beyond the slop are `dragMove` without waiting; up without a drag is `release`.

- [ ] **Step 1: Write the failing tests**
  `pieceGeometry.test.ts`: two pieces (page 1 `srcTop 421, srcBottom 842` at `screenTop 0`; page 2 `srcTop 0, srcBottom 421`
  at `screenTop 426` after a 5 px strip), `displayed {595.3, 842}`: `pieceBoxes` scene is `{595, 842}`;
  `pieceAt({x:100,y:10})` is piece 0, `{x:100,y:423}` (strip band from `blankBands`) is null, `{x:700,y:10}` null;
  `sceneToScreen(screenToScene(p))` round-trips within 1e-9 at `FIT_VIEW` and at `{zoom:2.5,x:-300,y:-120}`;
  `editorGeometry` at `FIT_VIEW` equals `{canvas:{595,842}, cssSize:{595.3,842}, left:0, top:-421, transform identity,
  clip:"inset(421px 0px 0px 0px)"}`; zoomed it is screen-sized and maps piece 0's scene point to the same screen point as
  `sceneToScreen`; `moveScale` between pages of displayed height 842 and 1191 keeps the screen size.
  `pressGestures.test.ts`: tap at 120 ms → `tap`; move 11 px at 200 ms → `cancel`; tick at 500 ms → `longPress`, then
  move 30 px → `dragMove`, up → `dragEnd`; longPress then up → `release`; `dragAtOnce` move 11 px at 50 ms → `dragMove`;
  `cancel()` while dragging → `{cancel, wasDragging:true}`; tick before 500 ms → `none`; move 9 px then tick 500 → `longPress`.
- [ ] **Step 2: Run `npx vitest run tests/markup/pieceGeometry.test.ts tests/markup/pressGestures.test.ts`** — FAIL (modules missing).
- [ ] **Step 3: Implement both modules** per the interfaces (no DOM, no fabric imports).
- [ ] **Step 4: Run the same command** — PASS; `npm run lint` clean.
- [ ] **Step 5: Commit** `feat: piece geometry and press tracker for always-on editing`

### Task 2: Piece editors replace the markup overlays (display only)

**Files:**
- Create: `src/markup/pieceEditors.ts`
- Modify: `src/views/SheetViewer.vue` (overlay functions, `applyLayout`, `copyOfPage`, template), `tests/visual/electronDriver.ts`
- Test: existing `tests/visual/sameAsBefore.visual.ts`, `playOrder.visual.ts`, `pageDivider.visual.ts`,
  `markupInPdf.visual.ts`, `writeBlock.visual.ts`, `whitePen.visual.ts`

**Interfaces:**
- Consumes: Task 1 `PieceBox`, `editorGeometry`; `fabricJsonForDisplay`, `loadMarkupFonts`, `disableObjectCaching`,
  `tightenIconBounds`, `whiteoutIndex`/`isWhiteout`, `setDefaultPropsOnFabricObject`.
- Produces:
  ```ts
  export interface PieceEditor { box: PieceBox; canvas: fabric.Canvas; element: HTMLDivElement }
  export interface PieceEditorsOptions {
    layer: HTMLElement;
    jsonFor(page: number, scene: Size): object | null; // fabricJsonForDisplay of markupPages, null without marks
    drawn(page: number): boolean;
    onObjectAdded(editor: PieceEditor, object: fabric.FabricObject): void;
  }
  export class PieceEditors {
    constructor(opts: PieceEditorsOptions);
    show(boxes: PieceBox[], view: ZoomView, screen: Size): Promise<void>; // create/reuse/remove, place, load
    editors(): PieceEditor[];
    editorsOf(page: number): PieceEditor[];
    reloadPage(page: number, except?: PieceEditor): Promise<void>;
    dispose(): void;
  }
  ```
  DOM: `#sheetViewerWrapper > .pieceEditors` (above the roll layer, below strip, seams, red marks and roll end) holding
  `div.pieceEditor[data-piece-editor=<index>][data-page=<n>]`, each with fabric's `.canvas-container`; every editor's
  lower canvas also carries `data-page-overlay="<n>"` and `class="pageCanvas overlayCanvas"` (the driver's `captureView`
  finds the first one). Editors are `fabric.Canvas` with `selection: false`; the layer has `pointer-events: none` in this
  task. No editor for a page not drawn in this run.

- [ ] **Step 1:** Run `npx vitest run -c vitest.visual.config.mts tests/visual/sameAsBefore.visual.ts` on the current
  code and note it passes (baseline for this refactor).
- [ ] **Step 2: Implement `PieceEditors`** and switch the viewer: `createOverlay`, `overlayFabrics`,
  `clearOverlayCanvas`, `removePageOverlays`, `populateOverlayCanvas`, `drawPageOverlays` go; `applyLayout` also calls
  `pieceEditors.show(pieceBoxes(layout, …), FIT_VIEW, screen)`; a page drawn or its markup changed calls `reloadPage`;
  `copyOfPage` copies only the page canvas; the old edit mode (still there until Task 6) hides `.pieceEditors` while
  `store.editMode` and shows it again after leaving (its reload replaces `populateOverlayCanvas`). The lower canvas pixels
  and on-screen placement must equal today's overlay (same canvas size, same CSS size, same JSON).
- [ ] **Step 3: Run** `npx vitest run -c vitest.visual.config.mts tests/visual/sameAsBefore.visual.ts tests/visual/playOrder.visual.ts tests/visual/pageDivider.visual.ts tests/visual/markupInPdf.visual.ts tests/visual/writeBlock.visual.ts tests/visual/whitePen.visual.ts` — all PASS (adapt only selectors in `electronDriver.ts` that named the old overlay structure; no assertion changes).
- [ ] **Step 4:** `npm run lint && npm test` clean.
- [ ] **Step 5: Commit** `refactor: one fabric canvas per roll piece instead of markup overlays`

### Task 3: Selection, moving, controls, tap rules and autosave (pen off)

**Files:**
- Create: `src/markup/sheetInput.ts`, `tests/visual/alwaysEdit.visual.ts`
- Modify: `src/views/SheetViewer.vue`, `src/markup/pieceEditors.ts`, `tests/visual/electronDriver.ts`

**Interfaces:**
- Consumes: Task 1 tracker and geometry, Task 2 `PieceEditors`.
- Produces:
  ```ts
  export interface SheetInputOptions {
    layer: HTMLElement;
    editorAt(at: Point): PieceEditor | null;          // pieceAt + drawn editor
    view(): ZoomView;
    editable(): boolean;                              // the editing gates of Global Constraints
    selection(): { editor: PieceEditor; objects: fabric.FabricObject[] } | null;
    onTap(at: Point, clientX: number): void;          // turn, or deselect, or place (Task 6)
    onLongPress(editor: PieceEditor, at: Point): boolean; // true: something was selected
    onDragMove(at: Point): void; onDragEnd(at: Point): void; onDragCancel(): void;
  }
  export function attachSheetInput(opts: SheetInputOptions): { detach(): void; abort(): void };
  ```
  `abort()` ends a running gesture (drag → `onDragCancel`; later a stroke is ended and kept). Rules: a pointer on a
  control of the active selection goes to fabric untouched (`object.findControl`); a pointer on the selection body starts
  the tracker with `dragAtOnce`; everything else is classified by the tracker and kept from fabric. Mouse and stylus
  follow the same rules as a finger. Viewer side (`SheetViewer.vue`):
  `topObjectAt(canvas, scene: Point): fabric.FabricObject | null` (reverse order, `containsPoint`, symbol boxes as
  tightened); long press on empty paper then drag draws a selection rectangle inside that piece and selects the objects
  it intersects (`fabric.ActiveSelection`); `commit(editor)` = serialize the editor (selection discarded and restored),
  compare with the page's current JSON, on a change set/delete `markupPages` (via `payloadFromCanvas(json, scene.width,
  scene.height, viewport)`), `reloadPage(page, editor)`, `scheduleSave(page)`; `scheduleSave` debounces
  `AUTOSAVE_DELAY_MS` per page into `markupSaves.queue.setPage`; on unmount `abort()` runs first, then `flushSaves()`;
  `flushSaves` is also the `markupSaves.setEditCapture` (window close). `onClick` ignores targets inside `.pieceEditors`. Keys (pedal) call `abort()`, deselect,
  then turn. Test hooks on `#sheetViewerWrapper`: `data-selection="<page>:<count>"` (absent without a selection),
  `data-selection-box="x,y,w,h"` (screen CSS px, 1 decimal). Driver: `tapAt(at)`, `longPress(at, holdMs = 700)`,
  `touchDrag(from, to, { holdMs = 0, steps = 8 })`, `selection()`, `selectionBox()` — all in screen coordinates relative
  to `#sheetViewerWrapper`, by CDP touch.
  The old edit mode still works until Task 6; while it is on, `attachSheetInput` is detached and the layer hidden.

- [ ] **Step 1: Write the failing visual tests** in `alwaysEdit.visual.ts` (synthetic folders as in
  `playOrder.visual.ts`, a 3-page PDF with a text mark and a symbol on page 1, the PDF bytes kept to compare):
  `tapOnMarkTurns` (tap on the symbol → `rollMark` +1, no selection, PDF identical), `longPressSelects`
  (`selection() === "1:1"`), `releaseAfterLongPressDoesNotTurn` then `nextTapOnlyDeselects` then `thirdTapTurns`,
  `longPressDragMoves` (hold 700 ms then move 80 px: saved symbol `left` changed by 80 px in points ±1 within 5 s),
  `dragUnselectedDoesNothing`, `deleteControl` and `cloneControl` (tap at the corners of `selectionBox()`; saved object
  count 1 / 3), `slowTapOnPaperTurns` (700 ms on empty paper), `rubberBandSelectsTwo`, `pedalTurnsAndDeselects`,
  `samePageTwiceSyncs` (order 1,1 from `playOrder.visual.ts` fixtures: move on one piece, the other piece's pixels show
  it), `leaveWithinTwoSecondsSaves`, `openAndTouchWithoutChangeWritesNothing`, `notDrawnPieceTapTurns` (Review Focus 2).
- [ ] **Step 2: Run** `npx vitest run -c vitest.visual.config.mts tests/visual/alwaysEdit.visual.ts` — FAIL.
- [ ] **Step 3: Implement** `sheetInput.ts` and the viewer side per Interfaces (layer `pointer-events: auto` only where
  editors are; fabric's own selection, rubber band and drag stay off).
- [ ] **Step 4: Run** the new file plus `sameAsBefore`, `playOrder`, `whitePen`, `iconHitbox` visual files — PASS;
  `npm run lint && npm test` clean.
- [ ] **Step 5: Commit** `feat: select, move, clone and delete marks without a pen mode`

### Task 4: Zoom always

**Files:**
- Modify: `src/views/SheetViewer.vue`, `src/markup/sheetInput.ts`, `src/markup/zoomPageRenderer.ts`,
  `src/markup/pieceEditors.ts`, `src/App.vue`, `src/store/index.ts`, `tests/visual/electronDriver.ts`
- Test: `tests/visual/alwaysEdit.visual.ts` (zoom cases)

**Interfaces:**
- Consumes: `createGestureTracker`, `viewForWheel`, `viewToApply`, `clampView` (`editZoom.ts`), Task 1 `editorGeometry`.
- Produces: viewer state `sheetView: ZoomView` over `screen = { width: layoutWidth, height: screenHeight }`; the roll layer
  `.canvasWrapper` gets `transform: matrix(z,0,0,z,x,y)` (origin 0 0) while zoomed; `pieceEditors.show(boxes, sheetView,
  screen)` places editors by `editorGeometry`; `createZoomPageRenderer` gains `place: { offsetY: number; displayed: Size }`
  (the picture covers the screen, the page lies at `offsetY = screenTop - srcTop`, clipped like the editor) — one renderer
  per drawn piece, `SHARP_RENDER_DELAY_MS` unchanged. `sheetInput` routes two touches to the gesture tracker (a running
  drag is cancelled, a young stroke rule comes with the pen in Task 5). Wheel on `#sheetViewerWrapper`: Ctrl → zoom at the
  pointer; plain/Shift → pan only while zoomed (else the event is left alone). Store: `zoomed: boolean`,
  `zoomResetRequests: number` + `requestZoomReset()`; App bar button `data-testid="zoom-fit"` (`mdi-fit-to-page-outline`)
  while `store.zoomed`. Zoom is possible once every page of the visible pieces is drawn (`viewToApply` canZoom). Resize:
  `abort()`, deselect, reset zoom, then redraw. Turning keeps the view. Hooks: `data-sheet-zoom`, `data-sheet-view="z,x,y"`.
  While the old edit mode is on (until Task 6) the sheet view is reset and input detached.

- [ ] **Step 1: Write the failing tests:** `pinchZoomsWithoutPen` (pinch 100→300 px: `data-sheet-zoom` ≈ 3, page pixels
  sharp: same check as `editZoom.visual.ts` uses for its sharp picture), `turnKeepsZoom`, `zoomFitResets`,
  `ctrlWheelZooms`, `plainWheelPansOnlyWhenZoomed`, `longPressWhileZoomedHitsMarkUnderFinger`,
  `resizeWhileSelectedAndZoomed` (Review Focus 5: no selection, zoom 1, PDF identical).
- [ ] **Step 2: Run** `npx vitest run -c vitest.visual.config.mts tests/visual/alwaysEdit.visual.ts` — new cases FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `alwaysEdit`, `sameAsBefore`, `editZoom` (old edit mode still green), `playOrder` — PASS; lint, unit tests.
- [ ] **Step 5: Commit** `feat: zoom the sheet at any time`

### Task 5: Pen and inserting in the title bar; the old pen mode goes

**Files:**
- Modify: `src/App.vue`, `src/store/index.ts`, `src/views/SheetViewer.vue`, `src/markup/sheetInput.ts`,
  `src/playOrder.ts` (+ `tests/playOrder.test.ts`: `editTarget` goes), `tests/visual/electronDriver.ts`
- Delete: `src/markup/editTouchInput.ts` (its pen-touch matching and ending move into `sheetInput.ts`)
- Test: `tests/visual/alwaysEdit.visual.ts`; adapt `editZoom`, `iconHitbox`, `whitePen`, `writeBlock`, `sheetLoading`,
  `markupInPdf`, `exitGuard`, `compare`, `sameAsBefore` (drop `penMode`), `playOrder` (`pencilAfterJump` →
  `editAfterJump`); `tests/markup/editGestures.test.ts` stays.

**Interfaces:**
- Store (replaces `editMode`/`toggleEditMode`): `pen: { active: boolean; marker: boolean; color: { r; g; b }; size:
  1 | 6 | 18 }`, `insertRequest: "icon" | "text" | null`, `placing: boolean`, `cancelPlacingRequests: number`,
  `markupBlockReason: string | null` (set by the viewer: `writeBlockText(…)` or `LOAD_FAILED`, null when editable).
- App bar test ids: `pen-toggle` (`mdi-pencil` / `mdi-close`), `pen-pencil`, `pen-marker`, `pen-color` (menu) with
  `pen-color-green|red|blue|black|white` (no white for the marker), `pen-size` (menu, pencil only) with `pen-size-1|6|18`,
  `insert-icon` (`mdi-music`), `insert-text` (`mdi-format-text`), `place-hint` („Tippe auf die Stelle“), `place-cancel`
  (`mdi-close`). ✏ ♪ T: `:disabled` while loading, settings loading or the overview; with `markupBlockReason` they get
  class `blocked`, look disabled, and a tap shows `notices.show(markupBlockReason)`.
- Viewer: `applyPen(canvas, pen)` (from today's `setEditMode`, brush colour alpha 1 / 0.25) on every editor;
  pen on → `sheetInput` passes one finger/stylus to the editor under it (two fingers: gesture, a young first stroke is
  undone as today, `DISCARD_WINDOW_MS`); `path:created` → `commit`; `abort()` ends a stroke and keeps it.
  Insert: watching `insertRequest` opens the existing symbol dialog or text dialog; the choice builds the object
  (`createIconObject` / `createSvgObject` / `createTextObject`, from today's `addMusicIcon`, `addMusicSvg`,
  `addTextToCanvas`, without adding it) and sets `placing`; the next tap on a drawn piece adds it centred at
  `screenToScene` of the tap and commits; while placing taps never turn and a tap on a blank band or a white piece does
  nothing. Text edit: the edit control on a selected text opens the text dialog for that object; Ok commits.
  Removed: `watch(editMode)`, `createFabricCanvas`, `removeFabricCanvas`, `.fabContainer`, the hand/pen toggle,
  `buttonGroupLeft`, `editing`, `editedPosition`, `rollPositionOf`, `viewCenter` use, the old edit wheel handler, the
  edit-mode branches of `onKeyDown`/`onClick`. `data-current-page` is `currentPageMarker` only.
  Driver: `editButton` → `pen-toggle`; `toggleEdit()` toggles the pen; `captureEdit(n)` = `captureView(n)` for the new
  app (the legacy viewer path stays for `baseline.ts`); `addText(text, at?)` → `insert-text`, dialog, tap at `at`
  (default the centre of page n's first piece), wait for `data-placing` to go; `startDrawing`, `setPenColor`,
  `setPenSize` use the title bar; `touch`/`pen`/`stylusTouch`/`drawStroke` are relative to `#sheetViewerWrapper`.
  Hook: `data-placing` on the wrapper while placing.

- [ ] **Step 1: Write the failing tests:** `penDrawsOnPiece` (stroke on page 2's piece saved on page 2; tap does not
  turn; pedal turns), `strokePastPieceKeptWhole` (saved path's points reach past the piece's `srcBottom`),
  `pedalDuringStrokeKeepsIt`, `insertSymbolOnTwoPages` (symbol placed on the top piece of page 2 and one on the bottom
  piece of page 1 after a jump: each saved on its page at the tap point ±1 pt), `tapOnStripPlacesNothing`,
  `placingStaysAcrossTurn`, `editText`, `blockedPdfShowsReason` (encrypted fixture from `writeBlock.visual.ts`: ✏ tap →
  the write-block text, long press selects nothing), `overviewHidesEditing`.
- [ ] **Step 2: Run** the new cases — FAIL.
- [ ] **Step 3: Implement** per Interfaces, remove the old pen mode, adapt the listed visual files (assertions about
  pen mode become the same checks on the new controls; `sheetLoading` checks ✏ disabled until loaded).
- [ ] **Step 4: Run** `npm run lint && npm test` and
  `npx vitest run -c vitest.visual.config.mts tests/visual/alwaysEdit.visual.ts tests/visual/editZoom.visual.ts tests/visual/iconHitbox.visual.ts tests/visual/whitePen.visual.ts tests/visual/writeBlock.visual.ts tests/visual/sheetLoading.visual.ts tests/visual/markupInPdf.visual.ts tests/visual/exitGuard.visual.ts tests/visual/sameAsBefore.visual.ts tests/visual/playOrder.visual.ts` — PASS.
- [ ] **Step 5: Commit** `feat!: pen, symbols and text in the title bar instead of a pen mode`

### Task 6: Drag a mark onto another page

**Files:**
- Modify: `src/views/SheetViewer.vue`, `src/markup/pieceEditors.ts`
- Test: `tests/visual/alwaysEdit.visual.ts`

**Interfaces:**
- Consumes: `pieceAt`, `blankBands`, `screenToScene`, `moveScale`, `commit`.
- Produces: while a drag's finger is outside the source piece, a `.dragGhost` (an image of the selection,
  `toCanvasElement`) follows it above everything and the selection is hidden on its canvas. On `dragEnd`: target
  `pieceAt` with a drawn editor — same page → normal move (the object's centre at `screenToScene(target)`); another page
  → objects removed from the source page and added to the target page (centre under the finger, scale × `moveScale`),
  both pages committed (both saves scheduled; both `markupPages` entries updated before either save). Blank band, seam,
  roll end, white piece or outside → the selection returns to where it was. A multi-selection moves as a whole.

- [ ] **Step 1: Write the failing tests:** `dragToOtherPage` (D.S. fixture of `playOrder.visual.ts`: the symbol from
  page 2's piece dropped on page 1's segno piece: saved page 2 without it, page 1 with it at the drop point ±1 pt),
  `dropOnStripReturns` (PDF identical after 3 s), `dragOntoCopyOfSamePage` (order 1,1), `differentPageSizesKeepSize`
  (pages of heights 842 and 1191 pt: on-screen box width equal ±1 px; Review Focus 4), `multiSelectionToOtherPage`.
- [ ] **Step 2: Run** the new cases — FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `alwaysEdit`, `playOrder`, `sameAsBefore` visual files, lint, unit tests — PASS.
- [ ] **Step 5: Commit** `feat: drag a mark onto another page of the roll`

### Task 7: Docs and full run

**Files:**
- Modify: `AGENTS.md` ("Zoom in edit mode" becomes "Bearbeiten ohne Modus" with the gesture rules, constants, title-bar
  ids, DOM hooks and `alwaysEdit.visual.ts` cases; "Ablauf (Notenrolle)": pen-mode paragraph and DOM contract updated;
  the visual-test list), `docs/superpowers/specs/2026-11-23-edit-zoom-design.md` and
  `docs/superpowers/specs/2026-12-27-play-order-design.md` (one line each: replaced by the always-on editing spec).

- [ ] **Step 1:** Update the docs.
- [ ] **Step 2:** `npm run lint && npm test` — clean.
- [ ] **Step 3:** `npm run test:visual` (headless, takes ~30 min) — every file passes except the 6 known
  `compare.visual.ts` symbol-font PDFs (80er KULT(tour), A christmas festival, Amen, Around the world in 80 Days,
  Beauty-and-the-Beast, Pilatus - Alt-Sax 1); any other failure is fixed before the commit.
- [ ] **Step 4: Commit** `docs: always-on editing`
