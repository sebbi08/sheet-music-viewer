# AGENTS.md

## Build & Run

```bash
npm start              # dev mode (hot-reload)
npm run make           # build distributables (all platforms, x64 only)
npm run package        # package only (no installer)
npm run lint           # eslint --ext .ts,.tsx .
npm test               # vitest unit tests (tests/**/*.test.ts); Noten/ cases skip without the corpus
npm run test:visual    # visual comparison new app vs old app (see below)
```

### Visual tests (`npm run test:visual`)

- Compares the new app against the old app (commit `8301b5d`, override with
  `VISUAL_BASELINE_REF`) on every `Noten/*.pdf` that has a legacy `.data` file (spec section 8).
  Needs the local `Noten/` corpus with `.data` files; without it the corpus tests are skipped. The
  tests on synthetic folders below `test-results/visual/work/` run without it: `migrationGate.visual.ts`
  (the gate's flow), `writeBlock.visual.ts` (the check on open), `folderSetup.visual.ts` (choosing a new
  sheet folder shows the current one and the folder dialog opens at it), `singleInstance.visual.ts`,
  `folderConfig.visual.ts` (`.config.json`), `pageDivider.visual.ts` (the stored page dividers as the default marks),
  `sameAsBefore.visual.ts` (a sheet without its own order turns exactly like the app before the play order) and
  `playOrder.visual.ts` (the play order, see "Ablauf (Notenrolle)"),
  `alwaysEdit.visual.ts` (editing without a pen mode), `editZoom.visual.ts` (the sheet zoom with the pen on),
  `iconHitbox.visual.ts` (the box of a music symbol),
  `whitePen.visual.ts` (the white pen below other marks), `favorites.visual.ts` (favorites, see
  "Favoriten"), `sheetLoading.visual.ts` (loading a sheet page by page and the remembered write check, see
  "Loading a sheet") and the read-only folder case of
  `bulkMigration.visual.ts`;
  see "Markup storage" for what each file checks ("Page divider" for `pageDivider.visual.ts`, "Ablauf (Notenrolle)" for
  `sameAsBefore.visual.ts` and `playOrder.visual.ts`, "Bearbeiten ohne Modus" for `alwaysEdit.visual.ts` and
  `editZoom.visual.ts`).
- Never opens anything inside `Noten/`: every run works on a copy (the new app migrates on start).
- The comparison reaches the migration through the **migration gate**: per PDF a copy with only that PDF
  and its `.data` (`copyCorpusFiles`), the app starts with `bulkMigration: true` (the gate migrates the
  file), then the sheet is opened. The viewer itself never migrates. Without `bulkMigration: true` the
  driver sets `SMV_DISABLE_BULK_MIGRATION=1`, so the folder counts as migrated and the gate does nothing.
- Builds both apps (`electron-forge package`; the old one in a git worktree below
  `test-results/visual/worktrees/`). The old app's reference images are cached in
  `test-results/visual/baseline/<ref>/` and recaptured when the PDF, its `.data` or the commit
  change. An uncached run takes several minutes.
- The old app's build runs `npm ci --ignore-scripts` in its nested worktree (its own lockfile), so the
  first uncached run needs the network.
- Outputs go to `test-results/visual/` (gitignored): `diff/<pdf>/<page>-<check>.png`
  (reference | new | diff | markup masks) for every violation, `compare-summary.md` with all
  numbers. `VISUAL_DIFF_ALL=1` writes the images of passing checks, too.
  `VISUAL_KEEP_MIGRATED=1` keeps a copy of every migrated PDF in `test-results/visual/migrated/`
  (e.g. to check the markup in Acrobat or another viewer).
- Headless by default on Linux (`--ozone-platform=headless`, no display needed);
  `VISUAL_HEADED=1` shows the windows for debugging. **Windows:** Ozone is Linux-only, so Chromium
  ignores that flag and the driver does not hide the windows: each app start shows a 1200×1600
  window for a few seconds. Do not click into or resize them during the run. Not yet tried on
  Windows: if the OS keeps the window smaller than 1200×1600 (small screen), the run stops with
  `timed out waiting for window content 1200x1600`.

## Architecture

- **Electron Forge** + **Vite** (3 separate configs: main, preload, renderer)
- **Vue 3** + **Vuetify 4** + **Pinia** + **Vue Router** (hash mode)
- **tRPC** (`electron-trpc`) for type-safe IPC between main and renderer
- Entry points: `src/main.ts` (main), `src/preload.ts` (preload), `src/renderer.ts` (renderer)
- Vite build output goes to `.vite/`, Electron Forge output to `out/`
- ASAR packaging enabled; fuses: RunAsNode=false, CookieEncryption, AsarIntegrity

## Markup storage (spec: `docs/superpowers/specs/2026-11-15-markup-in-pdf-design.md`)

- Markup is stored **inside the PDF**: per page one Stamp annotation (`/NM (smv-markup-page)`) with a
  PNG appearance, the fabric JSON (in PDF points, plus the page's display rotation) in a hidden
  `/SMV_Data` stream, catalog metadata `/SMV_Markup`. Code: `src/pdfMarkup/` (main process, no
  Electron imports, unit-tested), constants in `src/models/markupConstants.ts`.
- Saved as an **incremental update** that is **replaced** on every save while it is the last one
  (the original bytes stay a prefix; the file does not grow); updates of other programs are kept.
  Written atomically (temp file, read-back verification, rename; retried ~3 s while Windows reports
  the file as locked).
- Our stamps belong to an **OCG** ("Sheet Music Viewer – Markierungen"); the app hides it in pdf.js and
  draws the markup with fabric instead only when it could read the markup data (for an encrypted or
  unreadable PDF the stamps stay visible); other viewers show and print the stamp.
- Markup is stored **only in the PDF** (spec: `docs/superpowers/specs/2026-11-20-strict-markup-migration-design.md`).
  A PDF that cannot be written (encrypted, unparseable, read-only, a structure the writer cannot update,
  still locked after the retries) is a save **error** with a reason; the PDF stays byte-identical and no
  `.data` file is ever written. `loadMarkup` never reads a `.data` file.
- **Check on open:** every open determines whether markup can be saved into the PDF (encrypted,
  unparseable, read-only incl. a folder probe file, or a trial build in memory that fails) and, if not,
  shows a dialog with the reason on **every** open (`src/components/WriteBlockDialog.vue`); the sheet stays
  readable, its marks cannot be changed (spec: `docs/superpowers/specs/2026-11-26-progressive-sheet-loading-design.md`).
  It runs in two steps (`src/pdfMarkup/markupFile.ts`):
  - `loadMarkup` (tRPC, `loadMarkupFromFile`) only parses: markup plus `LoadMarkupResult.writeBlock`, which
    is only `encrypted` or `unparseable` (markup not readable, the stamps stay visible), else `null`. No
    read-only check, no trial build, never writes. With a block the viewer shows the dialog at once and
    checks nothing more.
  - Otherwise the viewer starts `checkMarkupOnOpen` (tRPC query) in the background: it reads the file
    itself, checks read-only freshly on every open and takes the trial build's result from a cache in the
    profile (a miss builds it and remembers `ok` or the `structure` message; a failure only when it is
    deterministic for those bytes, `isDeterministicFailure`: not a `RangeError` such as a failed allocation,
    nor an error with a Node `code`, which block only this open), **`markup-write-check.json`** in userData
    (`src/pdfMarkup/writeCheckCache.ts`, set in `src/trcpRouter.ts` via `setWriteCheckCache`):
    `{ "version": 1, "entries": { "<sha256 hex>:<length>": { "ok": true } | { "ok": false, "message": "…" } } }`,
    keyed by the content of the whole file (`contentKey`, so a moved but identical PDF hits and any change
    misses), at most 1000 entries (the oldest go), written atomically; an unreadable or broken file counts as
    empty, a failed write is logged. Bump `FILE_VERSION` whenever the writer or the trial build changes what
    it accepts (another version counts as empty). A successful save remembers `ok` for the bytes it wrote.
    Its result is ignored once the sheet was left.
  - Only when the PDF can be written does the check repair orphaned stamps (`ok` is remembered for the
    repaired bytes). The repair takes them out of our OCG, so they show as plain images: `loadMarkup` reports
    them (`LoadMarkupResult.orphans`) and for such a PDF the viewer awaits the check **before** pdf.js loads
    the file (the PDF only then; every other PDF loads in parallel), so the repaired stamps show on that open.
  - `checkMarkupWritable` (migration pass 1) runs the same check through the same cache but never repairs.
  Nothing of this is written into the sheet folder (`.config.json` stays untouched).
- A page's changes are saved automatically (`AUTOSAVE_DELAY_MS` = 2000 after its last finished change, on leaving the
  sheet and on closing the window; see "Bearbeiten ohne Modus"). Unsaved changes live in the renderer's `markupSaves`
  store (`src/markup/saveQueue.ts`), survive
  leaving the sheet, are retried every 30 s, and closing the window asks before discarding them
  (renderer: `src/markup/closeGuard.ts`; main: `src/exitGuardMachine.ts` + `src/exitGuard.ts`). Main
  shows the dialog itself if the renderer has not reported within 10 s, on a second close while the
  save runs, or when the renderer hangs; a crashed renderer never blocks closing.
- **Migration gate** for legacy `.data` files: on start and after a folder change, a sheet folder that is
  not yet marked as migrated runs the gate behind a blocking dialog before any sheet can be opened
  (`src/components/MigrationDialog.vue`, store `src/store/bulkMigration.ts`, flow `src/migration/gate.ts`,
  logic in `src/migration/`, no Electron imports). Main scans like the sheet list (recursive, links to
  folders and PDFs followed, each real path once; an unreadable folder or link target is a failure); a
  candidate is a PDF with a `.data` file next to it. **Pass 1** converts and checks every candidate without
  writing anything (`migrateSidecarToFile` with `dryRun`). Only if all pass, main writes
  **`Markierungen-Backup YYYY-MM-DD HH-MM.zip`** (local time; ` (2)` … on a collision) into the sheet
  folder with every candidate PDF and `.data` and verifies it (size + CRC-32 per entry); an incomplete
  backup migrates nothing. **Pass 2** writes each PDF (read-back), then deletes its `.data` (a `.data`
  without markup, or one the PDF already holds, is only deleted). Any failure shows the full list
  (relative path, cause, what to do) with "Erneut prüfen", "Anderen Notenordner wählen" and "Schließen";
  "Abbrechen" during a run closes the app. A cancelled run that leaves the app open (its close was
  cancelled) shows "Die Übernahme wurde abgebrochen. …" with the same three buttons. A run without any
  failure writes **`markupMigrated`** into `.config.json` in the sheet folder (shared between PCs, so a
  fresh copy of the folder without that file runs the gate again); `.data` files in a marked folder are
  ignored from then on. An unreadable `.config.json` is a `configUnreadable` failure in the gate's list.
  The old `markup-migrated-folders.json` in the profile is deleted at start, its entries are not carried
  over (every folder passes the gate once more). A single-instance lock (per userData,
  `src/main.ts`) keeps a second start from running a second gate; it focuses the running window. `SMV_DISABLE_BULK_MIGRATION=1` makes the app
  treat every folder as migrated, so the gate is skipped and `.data` files are ignored; it is honoured
  only together with `IS_TEST=1` (tests only: the visual driver sets both, the first unless
  `bulkMigration: true`).
- Visual tests (`npm run test:visual`, see above): `compare.visual.ts` compares the markup the gate
  migrated against the old app (checks A–Er, per PDF); `bulkMigration.visual.ts` runs the whole corpus
  through the gate (no `.data` left, one backup zip with the original bytes, embedded pages, folder
  marked, no dialog on the second start) and prepared failures among the corpus (all listed, nothing
  changed, passes once fixed), plus a read-only folder; `migrationGate.visual.ts` checks the gate's
  flow on synthetic folders (failure list, "Erneut prüfen", folder change, also during a run, reload,
  "Abbrechen", no corpus needed); `writeBlock.visual.ts` checks the check on open (dialog on every open, pencil off, markup
  already in the PDF stays visible, a `.data` next to a PDF is ignored); `singleInstance.visual.ts`
  checks the single-instance lock; `folderConfig.visual.ts` checks `.config.json` (set lists stay in their
  folder on a folder change, takeover of `.set-lists.json`, no write on a start without changes, a broken
  file or one of a newer app shows a notice and is not overwritten, a save on set lists another PC changed
  meanwhile is refused and reloads them).

- **`.config.json`** in the sheet folder (`src/folderConfig.ts`, spec:
  `docs/superpowers/specs/2026-11-22-folder-config-design.md`) holds the set lists (`setLists`, formerly
  `.set-lists.json`), `markupMigrated` and per sheet (`sheets["<sheetKey>"]`) the page dividers
  (`pageDividers`, see "Page divider"), the favorite (`favorite`) and the PDF's fingerprint (`fingerprint`,
  see "Favoriten"). On the first
  load of a folder without it, `.set-lists.json` is taken over: `.config.json` is written and read back,
  only then the old file is deleted. Writes change
  one part, atomically and only on a real change; reads are retried while the file is locked. An
  unreadable file is never overwritten (set lists show a notice and are not saved; the gate lists it), and
  a sheet folder that does not exist is unreadable, not empty. A set-list save sends the set lists it was
  based on and writes only while the file still holds them; otherwise the store reloads them and asks to
  repeat the change. A file of a newer app (`version` above 1 or `setLists.version` above 2) is a
  `configNewer` failure in the gate and a set-list notice asking to update the app; unknown fields
  (also inside set lists, `markupMigrated` and a sheet's `fingerprint`) survive every write.

## Loading a sheet

- Spec: `docs/superpowers/specs/2026-11-26-progressive-sheet-loading-design.md`. On open
  (`src/views/SheetViewer.vue`) `loadMarkup`, pdf.js loading the whole file and `loadSheetSettings` start at
  the same time (pdf.js only after the check for a PDF with orphaned stamps, see "Check on open"); once PDF
  and markup are there, the pages are drawn **one after another from page 1**, each with the marks of its
  pieces on screen (one canvas per page; the roll shows pieces of it, see "Ablauf (Notenrolle)"; the marks are on
  the piece editors, see "Bearbeiten ohne Modus"; there are no half-step canvases or backdrops any more). A page's
  canvas is visible while pdf.js paints it and its marks follow right after; the page counts as done (`data-rendered`, bar) once both are there (pages can be turned meanwhile; a
  page not drawn yet stays white). The sheet settings (dividers, play order) that arrive later rebuild the roll over the pages already drawn. The write check
  (`checkMarkupOnOpen`, see "Check on open") runs in parallel.
- Progress: store `sheetLoading: { loaded, total, checking } | null` (`src/store/index.ts`), shown as a thin
  bar at the bottom of the app bar (`data-testid="sheet-loading"`, `src/App.vue`): share of pages done,
  indeterminate once all pages are done while the check still runs, gone afterwards. Editing (the long press, ✏ ♪ T
  in the title bar) waits until every page is done **and** the check returned without a block **and** `loadSheetSettings` returned (any
  result, also unreadable or outside; `store.sheetSettingsLoading`), so the order cannot change under an edit; the
  play-order button waits for every
  page and for `loadSheetSettings` (`store.playOrderModeAvailable`). Leaving the sheet sets `sheetLoading` to null and draws
  no further page. A PDF pdf.js cannot load leaves the pencil off and shows the `LOAD_FAILED` notice.
- A resize starts a new run (counter `renderRun`; a newer run or leaving stops the old one before its next
  page): again page by page with the bar; the piece editors of a page keep showing its marks until that page is
  drawn again.
- Markers for tests: `canvas[data-page="<n>"][data-rendered]` per page done in the current run (integer
  pages), `#sheetViewerWrapper[data-sheet-loaded="true"]` once every page with its markup is done and the
  check returned (`SHEET_LOADED` in `tests/visual/electronDriver.ts`; removed while a run is going).
- `tests/visual/sheetLoading.visual.ts` (synthetic folders, no corpus needed, a heavy 40-page PDF with markup
  on page 1 and the last page): page 1 with its markup shows before the last page is done (bar in the app
  bar, pencil off), pages finish in order, a second open takes the check from `markup-write-check.json`
  (prepared with another result), an encrypted PDF shows its hint without a check (no cache file), leaving
  during the load while the check waits for a remembered block (the cache file is a named pipe the test
  releases after leaving: no console error, no dialog, pencil state and `sheetLoading` untouched, no page
  marked done after leaving), a resize during the first load and during a redraw (every page again in order;
  the last page's old marks stay until it is redrawn), an orphaned stamp repaired on open shows on that
  open (page pixels), a PDF pdf.js cannot load (protocol replaced: pencil off, notice); every case except the
  repair checks the PDF stays byte-identical, and no network request. `playOrder.visual.ts` (`lateSettingsKeepPosition`) holds
  `.config.json` the same way to check that the sheet settings arriving late keep the position and that the pencil
  waits for them. The named pipes
  (`tests/visual/fifo.ts`) need POSIX; those cases skip on Windows.

## Page divider

- Spec: `docs/superpowers/specs/2026-11-23-page-divider-design.md` (the divider mode is replaced by the play order,
  see "Ablauf (Notenrolle)"). A divider is a **page-turn mark**: per page turn n → n+1 a **share of page n's
  height**, where the default roll sets the mark inside page n (key = the page on the left, default 0.5, range
  0.05-0.95, 3 decimals; logic in `src/pageDivider.ts`). The old divider mode took it as a share of page n+1's
  height; for pages of equal height both are the same.
  In the default roll of a sheet without its own order the dividers are the marks inside the pages, so such a
  sheet turns in half steps exactly as before.
- Stored in `.config.json` → `sheets["<path relative to the sheet folder, />"].pageDividers["<n>"]`
  (`sheetKey`/`pageDivider` in `src/folderConfig.ts`; tRPC `loadSheetSettings` in `src/trcpLib.ts`): only values
  other than 0.5, empty levels are removed. Never stored in the PDF. **The app no longer writes dividers**: there
  is no divider mode, no app-bar divider button (`mdi-arrow-split-horizontal`) and no `savePageDivider`;
  existing values stay in the file (older apps still read them) and are read as the default marks. For a sheet
  with a stored `playOrder` they are not read for marks (the marks are in the order).
- The cut is no longer a canvas of its own: the roll (`src/playOrder.ts`) decides which part of which page is
  where on the screen, `applyLayout` in `src/views/SheetViewer.vue` clips the page wrappers accordingly.
- Failures: an unreadable `.config.json` (also one of a newer app) leaves every cut in the middle. A sheet
  outside the sheet folder has no dividers (`loadSheetSettings` returns `outside`).
- `tests/visual/pageDivider.visual.ts` (synthetic folders, no corpus needed) checks the cut with and without a
  stored divider (page image, red marks, after a resize) and that a single-page PDF does not turn; nothing is
  written.

## Ablauf (Notenrolle)

- Spec: `docs/superpowers/specs/2026-12-27-play-order-design.md` (German). Every sheet is shown as a **roll**:
  the steps (pages in an order, a page may appear several times) one below the other, minus **holes** (skipped
  ranges), with **page-turn marks** ("when I am here, I press"). A press moves to the next mark: the part just
  played is replaced, in place, by what comes next; what is being read never moves. The screen is a ring of
  height `H` = the largest displayed page height; roll position `y` shows at `y mod H`. State = the mark `a` one
  stands at, visible = roll range `[a, a + H)`; the part past the roll end is white. Page heights are fractional
  px (e.g. 842 · (width / 595) when a page fits the width), so positions summed from them can lie a rounding step
  below a multiple of `H`: every place on the ring goes through `ring(y, H)` (within `TINY` of a multiple counts as
  0: offset, pieces, seams, `rollEndBlanks`), and the window reaching the roll end has the same tolerance. A sheet without a stored
  order plays the default roll (pages 1..n, marks at each page start and at the stored dividers) and looks and
  turns exactly like before the play order.
- Model, pure and unit-tested (`src/playOrder.ts`, no Electron imports): `PlayOrder` / `PlayStep`
  (`{ version: 1, steps: [{ page, holes?, marks? }] }`; positions are shares 0-1 of the displayed page height,
  3 decimals), `playOrderSchema`, `parsePlayOrder` (`ok` / `none` / `damaged` / `newer`), `normalizePlayOrder`,
  `fitsPdf`, `defaultPlayOrder(pageCount, dividers)`, `isDefaultPlayOrder`, `buildRoll(order, pageHeight, H)`,
  `screenLayout(roll, index)` (pieces of pages at screen places, strip, seams, next mark), `nextIndex` /
  `prevIndex` / `indexAtOrBefore`, `currentPageMarker`, `gapViolations` (more than `H` between two
  marks, from the start to the first mark or from the last mark to the roll end), `rollPointAt` and the German
  notice texts. Edit operations, also pure (`src/playOrderEdit.ts`): `appendStep`, `moveStep`, `removeStep`,
  `cutHole` (across step boundaries it becomes one hole per step), `setHoleEdge`, `removeHole`, `addMark`,
  `moveMark`, `removeMark`.
- Stored in `.config.json` → `sheets["<sheetKey>"].playOrder` (spec section "Speichern"; `applyPlayOrder` in
  `src/folderConfig.ts`, `FolderConfigPatch.sheet.playOrder`, `null` removes it): `holes` / `marks` optional,
  marks sorted and unique. An order equal to the default is never stored (saving it removes the field). The
  schema is not strict for the whole file: a broken `playOrder` never makes `.config.json` unreadable. Main:
  `loadSheetSettings` returns `playOrder: PlayOrderRead`, `saveSheetSetting` takes `{ playOrder }` next to
  `{ favorite }` (a write like any other entry write: move rules, fingerprint, unknown fields kept); tRPC
  `savePlayOrder` (`src/trcpLib.ts`, `src/trcpRouter.ts`; `savePageDivider` is gone). The PDF is never touched.
- Viewer (`src/views/SheetViewer.vue`): `roll` is built from the order in use (`activeOrder`: the stored order if it
  fits the PDF and the gap condition holds at the page sizes shown now, else the default) and the displayed page
  heights; a page not drawn yet counts with page 1's height. `rollIndex` is the mark; `changeOrder(apply)`
  wraps every change of what decides the order (late settings, saved order, "Fertig"): if the roll changed the
  view goes to the last mark at or before the roll position reached (the start if nothing was turned yet); a
  size change alone keeps the mark. Each page is drawn once per run into its canvas; the marks of every piece are on
  its own piece editor (see "Bearbeiten ohne Modus").
  `applyLayout` places the pieces: the first piece of a page uses the page's own wrapper, further pieces get
  copies (`drawImage` of the page canvas); all are positioned and cut with `clip-path`.
  The 5 px strip, the seams (a fine line where a hole is cut out) and the red marks (`.splitIndicator`, at the
  next mark, also while the pen is on) are drawn from the layout; strip, seams and `.rollEnd` lie in `div.rollOverlay`,
  above the marks and the sharp pages of a zoom. `rollEndBlanks` draws the white `div.rollEnd`
  over the screen places of the roll range past the roll end.
- DOM contract for tests: `#sheetViewerWrapper[data-roll-mark]` (index of the mark), `[data-current-page]` (`p` at
  the start of a page, `p + 0.5` inside it), `div.pageWrapper[data-page-wrapper=n]`,
  `.pageCopy[data-copy-of=n]`, per piece `[data-piece]` with `data-piece-src` and `data-piece-screen`,
  `.rollStrip`, `.rollSeam`, `.rollEnd`, `.splitIndicator`. The markers of "Loading a sheet" are unchanged; the
  editing hooks are in "Bearbeiten ohne Modus".
- Overview (`src/components/PlayOrderEditor.vue`, touch only): the app-bar button
  `data-testid="play-order-button"` (`src/App.vue`, `mdi-playlist-edit`, becomes `mdi-close`, app bar teal) sets
  `store.playOrderMode`; `store.playOrderModeAvailable` is true once the sheet is drawn, its settings arrived and
  it lies in the sheet folder; in the overview ✏ ♪ T are off and nothing can be edited, while the pen is on the
  button is hidden. Unreadable `.config.json` or a
  `playOrder` of a newer app: the button works but shows the reason and opens nothing. A damaged or non-fitting
  stored order plays the default with a notice once per open; the overview starts with the default, says
  that saving replaces the stored order (`po-replace-hint`), and "Fertig" counts as a change. Test ids:
  `po-tool-hole` ("Loch schneiden"), `po-tool-mark` ("Blättermarke"), `po-cancel`, `po-done`,
  `po-page-<n>` (palette: tap appends the page), `po-step-<i>` (`data-step-page`; drag to move),
  `po-step-remove-<i>`, `po-reset`, `po-roll`, `po-roll-step-<i>`, `po-delete`, `po-gap-hint`, `po-replace-hint`,
  `po-top-row`, `po-end-zone`, `po-end-hint`, `po-preview`, `po-preview-frame-<k>`;
  holes and marks are `.poHole[data-step][data-hole]` and `.poMark[data-step][data-mark]` (edges and marks can be
  dragged, a tap selects and shows "Löschen", kept in the part of the roll in sight). A gap over `H` is marked red
  (one area per page it crosses) and "Fertig" refuses to save.
  **Layout** (spec `2026-12-28-play-order-overview-layout-design.md`): one top row `po-top-row` „PDF:“ (palette) │
  „Ablauf:“ (order) and „Zurücksetzen“, wrapping only when needed; below it the roll (about two thirds) with every
  step as the whole page **side by side** (one width for all pages, the tallest fills the roll area's height, label
  „Seite n“ above the page, the step's box is the page's), scrolled sideways; a finger maps to a step by x (between two
  pages the nearer page edge, before the first its start, after the last its end) and to a share by y; during a cut, a
  mark drag or a hole-edge drag a finger within 60 px of the roll area's left or right edge (or beyond it) scrolls the
  roll and the gesture follows the place under the finger. **Marks** (spec `2026-12-28-play-order-marks-design.md`): a
  mark under a hole or past the end zone is kept and stored but does not act (`markState` in `src/playOrder.ts`;
  `buildRoll` leaves out marks strictly inside a hole), shown pale (`.poMark[data-inactive="hole"|"end"]`, class
  `poMarkInactive`; one under a hole cannot be tapped, one past the end can, to delete it); the end zone (`endZoneStart`:
  the mark from which the roll end shows, equal pages: the last page's top) is grey (`.poEndZone`); a tap there with
  „Blättermarke“ shows „Hier ist das Ende schon zu sehen.“ (`po-end-hint`, 3 s) and sets nothing, a mark dragged to a
  place where it would not act stays where it was; appending a page gives it a mark at its top only and the old last
  page a middle mark (0.5) unless it has an inner mark of its own (`appendStep`). **Preview** (`po-preview`, the lower
  third): one canvas per press (`po-preview-frame-<k>`, `data-mark-index`, labels „Start“, „Druck k“), marks
  `0..roll.lastIndex`, each the viewer's screen at that mark (`previewFrames` in `src/playOrderPreview.ts`, from
  `screenLayout`), cut to the widest page's width (no black bars on a wide window): pieces centred in the band of the
  widest page on that screen, black beside a narrower page, the strip, seams, white past the roll end (`rollEndBlanks`, shared with the viewer), the next mark
  as a red line, the part new with that press (roll range `[marks[k-1] + H, marks[k] + H)`) tinted teal (`data-fresh`,
  screen px; `data-scale`); repainted on every change. **Pictures**: every picture of the overview is made by
  `drawDownscaled` (`src/markup/downscale.ts`: halving step by step with `imageSmoothingQuality` high, so thin staff
  lines stay) from the viewer's page canvas and its markup picture, at the device pixel ratio capped at 2, cached per
  page and size and redone when the viewer's render run that last drew the page changes (`drawnRuns`,
  `canvas[data-drawn-run]`); a new size of the roll or the preview drops the cache. A tap in the overview never turns
  the page (`onClick` ignores `.poEditor`, also after "Fertig" / "Abbrechen" closed it).
- "Fertig" (`onOverviewDone`): the new order plays from the start of the roll until the sheet is closed; it is saved
  only on a real change (default: `playOrder` removed). **After a failed save the new order still plays until the
  sheet closes, and pressing "Fertig" again without an edit does not retry the save** (the order counts as
  unchanged against the overview's start; a later edit saves again). "Abbrechen", the back arrow and open/close
  without a change write nothing. The pedal and arrows do nothing in the overview.
- **Editing on the roll:** there is no pen mode any more (spec `2026-12-28-always-on-editing-design.md` replaces the
  section "Stift-Modus"): every piece on the screen, also a cut piece or a second copy of a page, is edited in place
  (see "Bearbeiten ohne Modus"); `editTarget` and the whole-page pen mode are gone.
- Tests: `tests/playOrder.test.ts`, `tests/playOrderEdit.test.ts`, `tests/playOrderIpc.test.ts` (plus the
  `playOrder` cases of `tests/folderConfig.test.ts` / `tests/sheetSettings.test.ts`);
  `tests/visual/sameAsBefore.visual.ts` builds the app at `PLAY_ORDER_BASELINE_REF` (default `02db1ee`, the app
  before the play order) in a git worktree below `test-results/visual/worktrees/` (needs the network once for its
  `npm ci --ignore-scripts`) and compares every press forward and backward of synthetic sheets (three pages with and
  without dividers, one page, markup, resize in a half step, five pages on a 701 px wide window where the
  page fits the width and its height is fractional) pixel-wise, with strip and red marks;
  `tests/visual/playOrder.visual.ts` (synthetic folders, no corpus needed): the spec's D.S. example press by press
  (what is read stays pixel-identical, the segno stands on top after the jump), "To Coda" in the middle of a page,
  the same page twice on one screen with its markup, resize keeps the mark, editing after a jump (`editAfterJump`), settings
  arriving late keep the position and the pencil waits for them (named pipe, POSIX only), the white region past
  the roll end, a damaged, newer or gap-breaking order plays the default (notice once, `po-replace-hint`), the
  overview by touch only (`touchAt` through the DevTools protocol: page size in the roll area, append, reorder,
  remove, hole across a page boundary, a hole longer than the roll area cut in one drag with the edge scroll,
  pictures painted again after a resize, set / move / delete a mark, gap refused, reset removes the field,
  unreadable and newer files do not open it; the layout: `rollIsHorizontal`, `topRowIsOneRow`, holes cut right to left
  and ending between two pages, thin staff lines visible in the roll picture (`thinLinesVisible`); the marks:
  `holeOverMarkComesBack`, `appendMiddleMark`, `endZoneRefusesMark`, `removedLastStepMarkPale`; the preview: one frame per
  press, each matching the viewer's screen after that many presses, following an edit, the new part tinted, as wide as
  the widest page also on a wide window) and that
  "Fertig" writes only `playOrder` of the sheet. Unit tests also `tests/playOrderPreview.test.ts`,
  `tests/markup/downscale.test.ts`. Every case
  checks the PDF stays byte-identical and there is no network request.

## Bearbeiten ohne Modus

- Spec: `docs/superpowers/specs/2026-12-28-always-on-editing-design.md` (German). It replaces the pen mode (a whole
  page with buttons at the bottom right, `.fabContainer`, the hand/pen switch, `store.editMode`, `editTarget`,
  `editTouchInput.ts`) and the play order's "Stift-Modus", and changes `2026-11-23-edit-zoom-design.md` (zoom at any
  time). Marks can always be selected (long press), moved, cloned and deleted on every piece of the roll; the pen,
  symbols and text live in the title bar; new symbols and texts are placed by a tap; a mark can be dragged onto
  another page; changes are saved automatically. Every UI text is German.
- **Piece editors** (`src/markup/pieceEditors.ts`, `PieceEditors` in `div.pieceEditors`): one fabric canvas per piece
  on the screen, `.pieceEditor[data-piece-editor=<piece index>][data-page=n]`, in the page's canvas points exactly
  like the markup overlay it replaced (same pixels). Geometry, pure (`src/markup/pieceGeometry.ts`): `PieceBox` /
  `pieceBoxes` (pages centred in the screen band, the widest page on screen), `blankBands` (strip, seams ±2 px, the
  white past the roll end), `pieceAt`, `screenToScene` / `sceneToScreen`, `editorGeometry` (size, place, view
  transform and clip; zoomed an editor spans the screen band), `moveScale`. A piece of a page without a picture
  gets no editor. Editors that left the screen and those prepared for the next and the previous mark (`prepare`, in
  an idle callback) are kept hidden (`KEPT_EDITORS` = 16), so turning only places them; `find(canvas)`,
  `isLoading(editor)`, `editorsOf(page)`, `reloadPage(page)`. `markupPages` holds a page's marks once: every
  finished change (stroke released, move ended, delete, clone, placed, text changed) updates it (`commit`), reloads
  the other pieces of that page and schedules the save; during a stroke or a drag only the piece worked on shows it.
  A selection exists on one piece only. **The marks draw exactly as the read-only overlay did** (same pixels,
  `compare.visual.ts`): at 1x from fabric's object cache, zoomed directly (a cached object is limited in size and
  turns blurry), switched before every render by the editor's zoom, recursively for groups (`setObjectCaching` in
  `src/markup/pieceEditors.ts`, `before:render`); the flag is not saved and the global fabric config is untouched. A
  symbol with its tight box (see "Symbol boxes") is drawn with fabric's own box.
- **Input** (`src/markup/sheetInput.ts`, `attachSheetInput`; press tracker `src/markup/pressGestures.ts`, pure): every
  pointer on an editor (finger, mouse, stylus alike) goes to the tracker and its mouse and touch events are kept from
  fabric; only a pointer on a control of the selection (delete, clone, edit text, scale) goes to fabric, and with
  the pen on a pointer on an editor goes to fabric, which draws. A control counts only on the selection's own piece
  (one its piece cuts away, beside a seam or the strip, is none: a tap there is a tap beside the selection), and fabric
  gets only the events on the press's own editor, never a neighbouring piece's. A **tap** is an up before `LONG_PRESS_MS` (500) within
  `LONG_PRESS_SLOP_PX` (10 CSS px); a **long press** is held that long within the slop; moving beyond the slop before
  cancels the press. With the pen off:
  - a short tap turns by the window half (also on a mark, also zoomed); with a selection it only deselects, also a
    tap on the selection itself and a slow tap beside it (a long press on the selection keeps it);
  - a long press on a mark selects the topmost one; moving on moves it at once (one gesture); lifting keeps it
    selected; the release after a long press never turns. A long press on paper and a drag draws a selection
    rectangle (`.selectionBand`) and selects every mark in it on that piece; a long press on paper without a drag is
    a tap;
  - a drag on the selection moves it; a drag on a mark that is not selected or on paper does nothing;
  - pedal / arrows turn and deselect; a running gesture ends first (a stroke is ended and kept, a drag goes back, also
    a control's drag: move handle or corner, the object returns to its state at the down and nothing is committed).
    Nothing turns while the text or symbol dialog is open, when a key lands in an editable field, or in the overview;
  - on a piece not drawn yet (white), the strip, a seam, the white past the roll end or beside the pages a long press
    and placing do nothing; a tap there turns.
  The browser's click after a press on the layer (or after a finger of a pinch) is swallowed, so a tap turns once,
  also across an editor's edge. A press whose up got lost (its editor left the page) is dropped by the next down of
  the same pointer kind, a pen's also when it hovers (`buttons` 0).
- **Two fingers** anywhere on the sheet zoom and pan (`src/markup/editGestures.ts`, pure tracker, fed by
  `sheetInput.ts`): two touch pointers make a gesture; the pen never starts one and a pen stroke is never discarded;
  touches that land while the pen is down are ignored (blocked); the mouse never counts as a finger. Chromium on
  Windows delivers a pen on the page as pen pointer events plus touch events (no `touchType`): the touch that starts
  within 2 px and 100 ms of a pointer's pointerdown is that pointer's, goes to fabric untouched and is never a
  finger. When the second finger lands, the first finger's input ends: a drag goes back, a stroke is discarded if it
  is younger than 300 ms (`DISCARD_WINDOW_MS`), otherwise ended and kept. That end is a synthetic touchend; the
  controls' mouse-up actions (delete, clone, edit text) ignore it (`isEndingFabricTouch`). A cancelled finger
  (`touchcancel`) ends fabric's input the same way. When one finger of a gesture lifts, the other stays blocked; a
  finger that lands beside it (no other finger, the pen neither down nor down meanwhile) resumes the pinch with it. A
  press on a control of the selection keeps a second finger out of a pinch.
- **Pen** (spec "Stift"): `data-testid="pen-toggle"` (`mdi-pencil`, `mdi-close` while on) sets `store.pen.active`;
  the title bar turns red and shows `pen-pencil` / `pen-marker`, the colour `pen-color` (`pen-color-<name>`; the
  marker has no white) and, for the pencil only, the width `pen-size` (`pen-size-<n>`, `PEN_SIZES` 1, 6, 18 in
  `src/store/index.ts`, the first is the default); the play-order, favorite and set-list buttons are hidden; the
  back arrow stays and leaving the sheet switches the pen off. The settings (`store.pen`: `active`, `marker`, `color`,
  `size`) stay for the app's run. A finger, the mouse or a stylus draws on the piece where the stroke begins (fabric's
  `isDrawingMode`), the stroke belongs to that piece's page; past the piece only the picture is cut, the data stay
  whole. A tap does not turn, the pedal and arrows do. On an editor whose marks could not be loaded or whose load is
  running (`editorReady` in `SheetViewer.vue`, `mayDraw`) a press draws nothing (and does not turn); placing a symbol
  or text there does nothing either.
- **Symbols and text** (spec "Symbole und Text"): `insert-icon` (♪, `mdi-music`) and `insert-text` (T,
  `mdi-format-text`) are always in the title bar (pen on or off); they set `store.insertRequest`, the viewer opens
  the symbol or text dialog. The chosen object waits (`store.placing`, `#sheetViewerWrapper[data-placing="true"]`): the
  title bar shows `place-hint` „Tippe auf die Stelle“ and `place-cancel` (✕, `store.cancelPlacingRequests`); the next
  tap on a drawn piece places it with its centre under the finger on that piece's page (`placeAt`), that tap never
  turns; a tap on the strip, a seam, the roll end, beside the pages or on a white piece places nothing; the pedal and
  arrows turn and placing stays ready. A selected text's edit control opens the text dialog; its Ok (`onTextOk`)
  changes the text on its editor if it is still there (`data-text-edit="live"`), else in the page's marks as they were
  when the dialog opened (`recorded`, e.g. after a resize or a redraw), else shows `TEXT_EDIT_LOST` (`lost`).
- **Drag onto another page** (spec "Über die Teilgrenze ziehen"): off its piece a picture of the selection
  (`.dragGhost`, `objectPicture`) follows the finger, not cut by the piece. Dropped on another drawn piece of another
  page it moves there at the finger (the grab offset kept), scaled by `moveScale` so it keeps its size on the screen
  also between pages of different displayed sizes, and stays selected there; both pages are committed and saved.
  Dropped on another piece of the same page it moves within the page. Dropped on the strip, a seam, the roll end,
  beside the pages, on a white piece, onto or from an editor whose load runs, or when a commit cannot be done, it
  goes back and nothing is saved: a mark is never lost or doubled. White strokes are added one at a time, so the
  whiteout order holds. A multi-selection moves as a whole.
- **Zoom** (spec "Zoom"; view math `src/markup/editZoom.ts`: `ZoomView` = zoom + offset, `clampView`, `zoomAt`,
  `panBy`, `pinchView`, `wheelZoomFactor`, `viewForWheel`, `viewToApply`, `isZoomed`): `sheetView` in the viewer, one
  view of the screen band for every piece, `MIN_ZOOM` 1 – `MAX_ZOOM` 20, at any time (pen on or off, not in the
  overview). Two fingers, Ctrl+wheel and a trackpad pinch zoom; the plain wheel pans and Shift+wheel pans sideways (by
  deltaX, as Chromium delivers it on Windows, else by deltaY) **only while zoomed**. Zoomed, each editor spans the
  screen band with the view in its `viewportTransform`, the roll layers and `div.rollOverlay` are transformed
  (`placeRollLayers`), and every piece shown gets its sharp page (`src/markup/zoomPageRenderer.ts`,
  `createZoomPageRenderer` with `place`, `canvas.zoomPageCanvas` below the editor's `.canvas-container`, rendered
  about 200 ms after the last view change, a newer view cancels an older render). No zoom before the sharp pictures
  can be shown (`viewToApply`); back to the whole page always works. Turning keeps the zoom; a window resize, the
  overview and the title bar's „ganze Seite“ (`data-testid="zoom-fit"`, `mdi-fit-to-page-outline`, shown while
  `store.zoomed`, `store.requestZoomReset`) reset it. The save path is unchanged (markup stays in PDF points).
- **Waits and blocks** (spec "Wann Bearbeiten gesperrt ist"): editing (long press, ✏ ♪ T) waits for every page
  drawn, the write check returned without a block and the sheet settings loaded, and is off in the overview
  (`editable` in the viewer; the buttons are disabled); turning and zooming work meanwhile. A write-blocked PDF or
  markup that could not be loaded (`store.markupBlockReason`): marks only visible, ✏ ♪ T look disabled (class
  `blocked`) and a tap on them shows the reason (today's notice text).
- **Saving:** `AUTOSAVE_DELAY_MS` (2000, `src/views/SheetViewer.vue`) after the last finished change of a page, plus on
  leaving the sheet and on closing the window (`markupSaves.setEditCapture`: a running gesture ends first, then the
  waiting pages are queued); errors as before (notice, retry every 30 s, the close guard asks). A resize while a mark
  is selected, dragged or zoomed: the selection goes, the zoom resets, the mark stays where it was, nothing is saved
  without a change.
- DOM hooks for tests on `#sheetViewerWrapper`: `data-selection="<page>:<count>"` and `data-selection-box="x,y,w,h"`
  (CSS px in the `.pieceEditors` layer) while there is a selection, `data-sheet-zoom`, `data-sheet-view="zoom,x,y"`,
  `data-placing`, `data-text-edit`; plus `.pieceEditor[data-piece-editor][data-page]`, `.selectionBand`,
  `.dragGhost`, `canvas.zoomPageCanvas`.
- Unit tests: `tests/markup/pressGestures.test.ts`, `pieceGeometry.test.ts`, `pieceEditors.test.ts`,
  `sheetInput.test.ts`, `editGestures.test.ts`, `editZoom.test.ts`, `zoomPageRenderer.test.ts`.
  `tests/visual/alwaysEdit.visual.ts` (synthetic folders, no corpus needed): a tap on a mark turns; a long press
  selects, the release after it does not turn, the next tap only deselects and the one after turns; a long-press drag
  moves, a drag on a mark not selected does nothing; delete and clone controls; a slow tap on paper turns; a
  selection rectangle selects two; the pedal turns and deselects, also during a drag (it goes back); a mouse tap
  across an editor's edge turns once; a page shown twice shows a change on both pieces; autosave, leaving and closing
  within 2 s save, touching without a change writes nothing; the roll end and a piece not drawn yet select nothing
  and a tap there turns; zoom without the pen (pinch, Ctrl+wheel, the wheel pans only zoomed, turning keeps it,
  „ganze Seite“, a long press zoomed hits the mark under the finger, a resize while selected and zoomed); the pen
  draws on its piece, a stroke past the piece is kept whole, the pedal during a stroke keeps it; symbols placed on
  two pages, a tap on the strip places nothing, placing stays across a turn; editing a text, also across a resize or
  a redraw; the arrows in the dialogs turn nothing; a blocked PDF says why and its marks cannot be selected; the
  overview turns editing off and the pen hides its buttons; dragging onto another page (also zoomed, a
  multi-selection, pages of different sizes keep the size on the screen), onto a copy of the same page, onto the
  strip and with the pedal (goes back); a tap on the selection and a slow tap beside it only deselect; a control cut
  away by its piece is none (a tap there deselects, a drag moves nothing on the neighbouring piece); the pedal during
  a drag of the move handle or a corner returns it; the pen draws nothing on a page whose marks could not be loaded.
  `tests/visual/editZoom.visual.ts` checks the sheet zoom with the pen on and
  the two-finger and pen rules (see the file for the cases). Every case checks the PDF stays byte-identical unless
  it saves, and no network request.

## Symbol boxes on the piece editors

- Music symbols are `FabricText` with font size 1 scaled ×50. fabric's box around them is far larger than the
  glyph (line height, the minimum text width of 2 units for combining marks like the accent „>“, and the
  default `strokeWidth` 1 although there is no stroke): the accent's box was ~150×106 px around a ~21×13 px
  glyph. `tightenIconBounds` (`src/markup/iconBounds.ts`, called for every object added to a piece editor, so also
  for symbols saved before) measures the ink on a scratch canvas and gives the symbol a box around it plus
  `ICON_HIT_PADDING` (8 screen px) for hitting, border, controls and multi-selection. The glyph stays where it
  was. `toObject` and `render` use fabric's own box (width, height, strokeWidth, left/top), so the saved markup is
  unchanged (older app versions and the PNG are unaffected) and the symbol draws on exactly the same pixels, also
  from fabric's object cache (sized and placed from the box). User texts (`__isText`)
  and `IText` are left alone.
- Unit tests: `tests/markup/iconBounds.test.ts` (fabric's node build, saved JSON identical, same pixels);
  `tests/visual/iconHitbox.visual.ts` checks the real app (a long press beside the glyph inside fabric's box does not
  select or move it, one on the glyph does, saved box unchanged).
- Font: symbols use `fontFamily: "noto-icons"` (`MUSIC_FONT_FAMILY` in `src/models/markupConstants.ts`).
  `loadMarkupFonts` (`src/markup/renderPng.ts`) registers the bundled Noto Music under that name with the
  FontFace API, so old and new symbols draw with it (piece editors, PNG). Before 2026-11-25
  no font had that name and the system fallback was used (on Windows a different look, e.g. spaced „m f“);
  the old app still draws them that way, so `compare.visual.ts` can show differences on symbols. The
  `notoIcons` `@font-face` in `SheetViewer.vue` is only for the symbol dialog. Note names (CIS, F, …) are not
  in Noto Music and still use the default font.

## White pen

- The white pen (a colour of the pencil, not of the marker; stroke `rgba(255,255,255,1)`) covers printed notes and
  always lies **below every other mark** (`src/markup/whiteout.ts`, pure): `whiteoutFirst` orders the objects when
  markup is shown or loaded (`fabricJsonForDisplay`) and when the PNG is rendered (`renderMarkupPng`), so
  markup saved with white on top shows it below as well; a new white stroke (or clone, or a white mark dragged onto
  another page) on a piece editor is moved right above the other white ones (`whiteoutIndex`, `object:added`).
  Saving writes that order. White can no longer cover the user's own marks (delete those instead).
- Pen sizes: `PEN_SIZES` in `src/store/index.ts` (1, 6, 18 canvas px; the first is the default).
- `tests/markup/whiteout.test.ts`, `tests/visual/whitePen.visual.ts` (new white stroke across a black one,
  markup saved with white on top; editor, view, saved order).

## Favoriten

- Spec: `docs/superpowers/specs/2026-11-25-favorites-design.md`. A sheet is marked as a favorite in the
  viewer (app-bar heart `data-testid="favorite-current"`, `src/App.vue`) or on its card in the folder view
  and the search results (`data-testid="favorite-toggle"`, `@click.stop`, `src/views/SheetSelection.vue`);
  the main page (`src/views/Overview.vue`) lists them below the two cards under „Favoriten“
  (`data-testid="favorite-card"`, name and folder, sorted by name then folder, German, ignoring case; a click
  opens the sheet, the heart unmarks and removes the card; none: „Noch keine Favoriten. Markiere Blätter mit
  dem Herz.“; an unreadable `.config.json`, also one of a newer app: the reason instead, the other cards work).
  Icons `mdi-heart` / `mdi-heart-outline`.
- Stored in `.config.json` → `sheets["<sheetKey>"].favorite: true` (unmarking removes the field) next to
  `pageDividers`, plus `fingerprint: { sha256, length }`; never in the PDF. Every write of an entry (favorite,
  divider) stores the PDF's current fingerprint (an unreadable PDF is saved without, a stored one stays; a
  stored one with the same sha256 and length is kept as it is, unknown fields included); an entry left with
  only `fingerprint` is removed. Opening and saving use the key spelled as on disk (`diskSpelling`: each part
  as listed, else the single name differing only in case, taken only when both spellings reach the same
  file), so a set list with an older spelling (Windows, case-only rename) finds the entry. Main:
  `src/sheetSettings.ts` (`loadSheetSettings`, `saveSheetSetting`, `loadFavorites`, `loadFavoriteKeys`,
  `relinkMissingFavorites`, `findMoveSource`, `diskSpelling`), tRPC in `src/trcpLib.ts`/`src/trcpRouter.ts`;
  renderer store `src/store/favorites.ts` (optimistic, saves serialized per sheet by `src/favoriteSaves.ts`,
  the last press counts, a failure reverts and shows a notice; keys and list remember their sheet folder and
  are dropped before a view renders another folder, `forgetOtherFolder`). Folder-view hearts look up
  `keySet` with keys built once per listing (`folderCardKey`, search results via `rendererSheetKey`).
- Fingerprint (`src/pdfFingerprint.ts`, fixed definition): SHA-256 (hex, lowercase) and length of the first
  *n* bytes, *n* from the last `/OriginalLength n … /UpdateStart m` with `%%EOF` before *n* and
  `n ≤ m ≤ length`, else the whole file (saving our markup does not change it); cached per real path by size
  and mtime.
- Move rules (all settings of the entry follow, not set lists): an entry is an **orphan** when it has a
  fingerprint and `stat` reports its PDF missing (`ENOENT`/`ENOTDIR`; any other error, an unreachable sheet
  folder or a missing PDF behind an offline link counts as unknown, nothing moves). It moves from A to B when
  A is an orphan, B exists without an entry of its own, B's fingerprint equals A's and no other orphan has it
  (a copy, whose original is still there, gets nothing); or when A is B renamed only in case (same file, A's
  spelling no longer listed). The move is a write like any other (rules checked again on the fresh file).
  When: on every write of an entry without its own entry (first move, then the requested state: the UI sends
  the wanted state, not a toggle), on opening a sheet without an entry (the PDF is read only when there are
  orphans), and from the main page for missing favorites (background search `relinkMissingFavorites` over
  `walkSheetPdfs`: same file name first, then same folder, then the rest; each missing favorite searched
  completely at most once per app run; a walk that skipped a folder or link, or an unreadable PDF, counts as
  incomplete and is searched again). The folder view never moves (a moved favorite shows an empty heart until
  opened or pressed). Opening a sheet, the folder view or the main page without a change never writes
  `.config.json`; a missing favorite keeps its mark and gets no card until its PDF is back. Once it is **not
  found** (no fingerprint, or searched completely in this run without a hit; `loadFavorites` → `notFound`,
  `relinkMissingFavorites` → `searched`, the main page reloads after such a search) the main page lists it under
  „N Favoriten nicht gefunden“ (collapsed, „Anzeigen“) with „Entfernen“ / „Alle entfernen“, which unmark it like
  the heart (dividers stay with the fingerprint); a missing PDF behind an unreachable link is never listed.
- Tests: `tests/sheetSettings.test.ts`, `tests/pdfFingerprint.test.ts`, `tests/favoritesIpc.test.ts`,
  `tests/favoriteSaves.test.ts`, `tests/favoriteKey.test.ts`; `tests/visual/favorites.visual.ts` (synthetic
  folders, no corpus needed): marking in the viewer and on cards (also search results), a card's heart never
  opens the sheet, quick presses, opening without a change writes nothing, an unreadable `.config.json`, a
  moved favorite on open, the main page (sorted cards open the sheet, the hint, unmarking, a moved and a
  renamed favorite found by the background search with the new keys in the file, a missing favorite hidden and
  back, favorites not found listed and removed („Entfernen“, „Alle entfernen“), a copy is no favorite, the reason for an unreadable file); every case checks the PDFs stay
  byte-identical.

## Auto-Update

- Uses `update-electron-app` which points at GitHub Releases via `update.electronjs.org`
- Disabled in dev (`!app.isPackaged`); configured in `src/main.ts` with `repo: "sebbi08/sheet-music-viewer"`
- Update events exposed to renderer via tRPC subscriptions in `src/trcpRouter.ts`
- `src/squirrelStartup.ts` (called first in `src/main.ts`) handles the Squirrel.Windows install/update/uninstall
  events (shortcuts, then quit); it replaces the archived `electron-squirrel-startup` package

## Release Process

- **Manual only**: pushes to `master` do **not** create a release. Run the `release` workflow
  (`.github/workflows/release.yml`) via Actions → "Run workflow" on `master`
  (or `gh workflow run release.yml --ref master`)
- The `release` job runs semantic-release: analyzes all commits since the last tag, bumps the
  version, updates `CHANGELOG.md`, creates the `v*` tag and **GitHub Release**, and commits back
  with `[skip ci]`. It fails if there is nothing to release (no feat/fix/breaking commits)
- The `publish` job then checks out that tag and uploads build artifacts (Windows) to the GitHub
  Release via `@electron-forge/publisher-github`
- `build.yml` (push to `master`/`renovate/**`, PRs) builds (`build` job) and runs `npm run lint` and
  `npm test` (`test` job, unit tests only; the `Noten/` cases skip); it never publishes. The visual tests
  do not run in CI (they need the local corpus and take about half an hour)
- `test-build.yml` (manual, any branch): Windows test build uploaded as workflow artifacts only
  (installer + portable ZIP); no tag, no GitHub Release, so auto-update and semantic-release ignore it
- Locally, `npm run semantic-release` runs `semantic-release --no-ci`; needs `GH_TOKEN`
  (or `GITHUB_TOKEN`) in the environment
- Only `master` branch is used

## Key Dependencies

- `fabric` (canvas manipulation), `pdfjs-dist` (PDF rendering)
- `pdf-lib` (1.17.1, exact pin) to parse and serialize PDF objects for the markup update; the
  incremental writer is our own (`src/pdfMarkup/incrementalWriter.ts`), pdf-lib never re-saves a file
- `lodash`, `fs-extra`, `glob`, `zod`, `superjson`
- `semantic-release` plugins: commit-analyzer, release-notes-generator, npm (publish disabled), changelog, git, github
- `@electron-forge/publisher-github` for publishing artifacts to GitHub Releases

## Commit Convention

- Follows [Conventional Commits](https://www.conventionalcommits.org/) for semantic-release
- Enforced via `commitlint` on `commit-msg` hook (managed by `simple-git-hooks`)
- Format: `<type>[(scope)]: <description>` — types: feat, fix, chore, docs, refactor, etc.

## Notes

- The `Noten/` folder (local sheet music data) and `.env` are gitignored
- The publisher TS file lives in `publisher/` and is compiled separately (not part of the main tsconfig)
- Windows-only Squirrel maker; ZIP for macOS; RPM/DEB for Linux
- `opencode.json` has nothing besides MCP chrome-devtools config
