<template>
  <div id="sheetViewerWrapper" class="canvasWrapper" :data-roll-mark="shownIndex" :data-current-page="currentPageShown"
    :data-sheet-zoom="sheetView.zoom" :data-sheet-view="`${sheetView.zoom},${sheetView.x},${sheetView.y}`"
    :data-placing="store.placing ? 'true' : undefined">
    <div class="splitIndicator" v-if="splitIndicatorAt !== null" v-bind:style="getSplitIndicatorStyle(splitIndicatorAt)">
      <div class="indicatorLeft"></div>
      <div class="indicatorRight"></div>
    </div>
    <!-- The roll (spec 2026-12-27): every page once, placed and cut by applyLayout; zoomed by placeRollLayers. -->
    <div class="canvasWrapper rollLayer">
      <div v-for="pageNumber in pageNumbers" :key="pageNumber" class="pageWrapper" :data-page-wrapper="pageNumber">
        <canvas :data-page="pageNumber" class="pageCanvas" />
      </div>
      <!-- Copies for further pieces of a page that is already on screen; filled by applyLayout only. -->
      <div class="pageCopies"></div>
    </div>
    <!-- The marks: one fabric canvas per piece on screen, filled by PieceEditors only; the pen draws on them. -->
    <div ref="editorLayer" class="pieceEditors"></div>
    <!-- Above the marks and the sharp pages of a zoom: the strip, the seams and the white past the roll end. -->
    <div class="rollOverlay">
      <div v-if="layout.stripAt !== null" class="rollStrip" :style="getStripStyle(layout.stripAt)"></div>
      <div v-for="(seam, index) in layout.seams" :key="index" class="rollSeam" :style="getSeamStyle(seam)"></div>
      <div v-for="(blank, index) in rollEndBlanks" :key="index" class="rollEnd" :style="getRollEndStyle(blank)"></div>
    </div>

    <v-dialog v-model="musicSymbolDialog" max-width="466px">
      <v-card>
        <v-card-title>
          <span>Add Symbol</span>
        </v-card-title>
        <div class="music-icons-wrapper">
          <div v-for="icon in allMusicIcons" v-bind:key="icon.name" :class="'icon-' + icon.name"
            :data-icon-code="icon.code" class="music-icon" @click="chooseIcon(icon)" />

          <div v-for="icon in allMdiIcons" v-bind:key="icon.name" :class="'icon-' + icon.name"
            :data-icon-code="icon.code" class="mdi mdi-icon" @click="chooseIcon(icon, 'Material Design Icons')" />

          <img v-for="icon in allMusicSVGs" v-bind:key="icon.name" :alt="icon.name" class="music-icon"
            v-bind:src="getImgUrl(icon.file)" @click="chooseSvg(icon)" />

          <div v-for="icon in allNOTES" v-bind:key="icon.name" :class="'icon-' + icon.name" :data-icon-code="icon.code"
            class="music-icon note" @click="chooseIcon(icon)" />
        </div>
        <v-card-actions>
          <v-btn color="primary" text @click="musicSymbolDialog = false">
            Close
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>


    <v-dialog v-model="textDialog" max-width="466px">

      <v-card>
        <v-card-title>
          <span>Add Text</span>
        </v-card-title>
        <v-card-text>

          <v-text-field hide-details="auto" v-model="text"></v-text-field>
        </v-card-text>

        <v-card-actions>
          <v-btn color="primary" text @click="onTextOk">
            Ok
          </v-btn>
          <v-btn color="primary" text @click="onTextCancel">
            Cancel
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <WriteBlockDialog v-model="writeBlockDialog" :file-name="sheetFileName" :block="writeBlock" />

    <PlayOrderEditor v-if="overview" :page-count="pageNumbers" :page-layers="pageLayers" :drawn-runs="pageDrawnRuns"
      :page-height="displayedHeight" :screen-height="screenHeight" :screen-width="sheetAreaWidth" :initial="overview.initial" :default-order="defaultOrder"
      :replaces-stored="overview.replacesStored" @done="onOverviewDone" @cancel="store.playOrderMode = false" />
  </div>
</template>

<script setup lang="ts">
import * as fabric from 'fabric';
import _ from "lodash";
import * as pdfJs from "pdfjs-dist";
import { storeToRefs } from "pinia";
import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from "vue";
import {
  type Icon,
  MDI_ICONS,
  MUSIC_ICONS,
  MUSIC_SVG,
  type Svg,
} from "../Enums";
import PlayOrderEditor from "../components/PlayOrderEditor.vue";
import WriteBlockDialog from "../components/WriteBlockDialog.vue";
import {
  enhanceFabricPrototype,
  removeStretchControls,
  setDefaultPropsOnFabricObject,
} from "../fabricEnhancements";
import {
  clampView,
  FIT_VIEW,
  isZoomed,
  type Point,
  type Size,
  viewToApply,
  type ZoomView,
} from "../markup/editZoom";
import { tightenIconBounds } from "../markup/iconBounds";
import { isWhiteout, whiteoutFirst, whiteoutIndex } from "../markup/whiteout";
import { objectPicture, type PieceEditor, PieceEditors } from "../markup/pieceEditors";
import {
  blankBands,
  moveScale,
  type PieceBox,
  pieceAt,
  pieceBoxes,
  sceneSize,
  sceneToScreen,
  screenToScene,
} from "../markup/pieceGeometry";
import { attachSheetInput, hitsObject, type SheetInput } from "../markup/sheetInput";
import { displayTransform, payloadFromCanvas, rotatePayload, transformFabricJson } from "../markup/fabricTransform";
import { loadMarkupFonts } from "../markup/renderPng";
import { writeBlockText } from "../markup/writeBlockTexts";
import { createZoomPageRenderer, type ZoomPageRenderer } from "../markup/zoomPageRenderer";
import { type LoadMarkupResult, type MarkupPayload, type Rect, type WriteBlock } from "../models/markup";
import { MUSIC_FONT_FAMILY, OCG_NAME } from "../models/markupConstants";
import { type PageDividers } from "../pageDivider";
import {
  buildRoll,
  currentPageMarker,
  defaultPlayOrder,
  fitsPdf,
  gapViolations,
  indexAtOrBefore,
  isDefaultPlayOrder,
  nextIndex,
  normalizePlayOrder,
  type PlayOrder,
  playOrderDamagedText,
  playOrderLoadFailedText,
  playOrderNewerText,
  type PlayOrderRead,
  playOrderSaveFailedText,
  prevIndex,
  rollEndBlanks as rollEndBlanksAt,
  type Roll,
  samePlayOrder,
  type ScreenLayout,
  type ScreenPiece,
  screenLayout,
} from "../playOrder";
import router from "../router";
import type { LoadSheetSettingsResult } from "../sheetSettings";
import useStore from "../store";
import { useFavorites } from "../store/favorites";
import { useMarkupSaves } from "../store/markupSaves";
import { useNotices } from "../store/notices";
import { client } from "../trcpClient";

type MarkupEntry = { rect: Rect | null; payload: MarkupPayload };
type OptionalContentConfig = Awaited<ReturnType<pdfJs.PDFDocumentProxy["getOptionalContentConfig"]>>;

const LOAD_FAILED =
  "Die Markierungen dieser PDF konnten nicht geladen werden. Bearbeiten ist deaktiviert, damit sie nicht überschrieben werden.";
/** Ok in the text dialog, but its text is no longer there (its page's marks are gone): said, never dropped silently. */
const TEXT_EDIT_LOST = "Der Text konnte nicht geändert werden, weil er nicht mehr angezeigt wird. Bitte erneut versuchen.";
const PAGE_LOAD_FAILED =
  "Die Markierungen dieser Seite konnten nicht geladen werden. Änderungen an dieser Seite werden nicht gespeichert.";




const allMusicIcons = ref(MUSIC_ICONS.ALL_ICONS);
const allMusicSVGs = ref(MUSIC_SVG.ALL_SGVS);
const allNOTES = ref(MUSIC_ICONS.NOTES);
const allMdiIcons = ref(MDI_ICONS.ALL_ICONS);
const pageNumbers = ref(0);
const sheetViewerWrapperId = "sheetViewerWrapper";
// In dev, Vite serves the copied pdf.js assets; in the packaged app they are
// served from the asar via the custom "app" protocol.
const pdfJsAssetBaseUrl = window.location.protocol.startsWith("http")
  ? new URL("./pdfjs/", window.location.href).toString()
  : "app://bundle/pdfjs/";
// The route changes before this component unmounts, so the path is read once.
const sheetPath = router.currentRoute.value.params.path as string;
const sheetFileName = sheetPath.split(/[\\/]/).pop() ?? sheetPath;
/** Why markup cannot be saved into this PDF, found anew on every open (null: it can). */
const writeBlock = ref<WriteBlock | null>(null);
const writeBlockDialog = ref(false);
/** Page dividers of this sheet (page left of a turn -> ratio), as loaded; the marks of the default roll. */
const dividers = ref<PageDividers>({});
/** The play order stored for this sheet (`.config.json` → `playOrder`), as loaded; none until the settings arrive. */
const storedOrder = ref<PlayOrderRead>({ kind: "none" });
/**
 * The stored order breaks the gap rule (more than a screen between two marks) at the page sizes of the last
 * complete render run; decided only then, so pages drawn at guessed or old sizes never decide it.
 */
const storedOrderGaps = ref(false);
/** Every page of the current render run is drawn: the page sizes are real, not guessed or left from a resize. */
const sizesComplete = ref(false);
/** What `loadSheetSettings` returned (null until then): whether the overview can open, and why not. */
const sheetSettings = shallowRef<LoadSheetSettingsResult | null>(null);
/** The overview (`PlayOrderEditor`) while it is open: the order it started with and whether saving replaces a damaged one. */
const overview = shallowRef<{ initial: PlayOrder; replacesStored: boolean } | null>(null);
/** The notice about a stored order that is not played was shown on this open. */
let playOrderNoticeShown = false;
/** The roll mark shown (index into `roll.marks`); clamped to the roll's last reachable mark where it is used. */
const rollIndex = ref(0);
/** Set when the sheet is left: a load still running for it must not change the app any more. */
let unmounted = false;
/** Counts render runs (open, resize); a run stops drawing pages once a newer one started. */
let renderRun = 0;
/** The page being drawn with its marks (one at a time): a new run waits for it before it starts drawing. */
let pageStep: Promise<void> = Promise.resolve();
/**
 * Markup per 1-based page as shown; `rect` (PDF user space) null = drawn against the whole visible page.
 * Unsaved changes live in the markupSaves store (outside this component), keyed by the PDF path.
 */
const markupPages = new Map<number, MarkupEntry>();
let optionalContentConfig: OptionalContentConfig | undefined;
/** pdf.js viewport at scale 1 (displayed page size in points) per page. */
const pageViewports = new Map<number, pdfJs.PageViewport>();
/** pdf.js pages as loaded for drawing: the sharp pages of a zoom render from them. */
const pdfPages = new Map<number, pdfJs.PDFPageProxy>();
/** The sharp page under each piece editor shown while zoomed, with the placement it was made for and the view shown. */
const sharpPages = new Map<PieceEditor, { renderer: ZoomPageRenderer; key: string; shown: ZoomView | null }>();
const musicSymbolDialog = ref(false);
/** `.pieceEditors`, the layer of the marks above the roll. */
const editorLayer = ref<HTMLDivElement | null>(null);
/** The fabric canvases of the pieces on screen, each showing its page's marks. */
let pieceEditors: PieceEditors | undefined;
/**
 * The pages whose page canvas has a picture (from any render run). Only such a page gets editors; during a redraw a
 * page keeps those of its old picture (old size) until it is drawn again.
 */
const pagesWithPicture = new Set<number>();
/** Input on the editors (selecting, moving, drawing, placing, turning by a tap). */
let sheetInput: SheetInput | undefined;
/** The editor whose canvas holds the selection (fabric's active object there): a selection is on one piece only. */
let selectedEditor: PieceEditor | null = null;
/** A long press on empty paper of this editor selected nothing: a drag from there draws a selection rectangle. */
let bandStart: { editor: PieceEditor; at: Point } | null = null;
/**
 * A drag of the selection (spec „Über die Teilgrenze ziehen“): on its own piece it moves `object` (the active object)
 * from `origin` with the finger; off it the original is hidden and `ghost`, a picture of it, follows the finger above
 * everything. `grab` is the selection's centre minus the finger at the start (screen px): it stays, also at the drop.
 */
interface MoveDrag {
  kind: "move";
  editor: PieceEditor;
  object: fabric.FabricObject;
  /** The marks selected, in their order on the canvas. */
  objects: fabric.FabricObject[];
  origin: { left: number; top: number };
  start: Point;
  grab: Point;
  ghost: HTMLCanvasElement | null;
  /** The original is hidden (the finger is off its piece); its borders and controls as they were. */
  hidden: { hasBorders: boolean; hasControls: boolean } | null;
}
/** The drag running: the selection moved (from where it was) or the selection rectangle drawn. */
let drag: MoveDrag | { kind: "band"; editor: PieceEditor; start: Point; end: Point; element: HTMLDivElement } | null = null;
/**
 * fabric JSON of each editor as last loaded or committed: a commit without a change saves nothing, and an editor
 * whose marks could not be loaded has none (nothing can be selected or saved on it, its page's marks stay).
 */
const editorSnapshots = new WeakMap<PieceEditor, string>();
/** Editors with a change fabric made (a control's action) that is not committed yet. */
const pendingCommits = new Set<PieceEditor>();
/** Per page the autosave waiting for `AUTOSAVE_DELAY_MS` after its last finished change. */
const saveTimers = new Map<number, ReturnType<typeof setTimeout>>();
/** Pictures of the marks per page for the overview, made when it opens (the editors cover only the pieces on screen). */
let markupPictures = new Map<number, HTMLCanvasElement>();
/** Counts the overview openings: an older one does not hand its pictures over. */
let pictureRun = 0;
/** Displayed size per page; reactive, so the red marks follow each page as it is drawn. */
const pageSizes = shallowReactive<Array<{ width: number; height: number }>>([]);
/** Per page the render run that last finished drawing it with its marks: the overview paints its pictures again. */
const pageDrawnRuns = shallowReactive<number[]>([]);

/** Displayed height of a page; one not drawn yet counts with page 1's (0 before page 1 is drawn). */
const displayedHeight = (page: number) => pageSizes[page]?.height ?? pageSizes[1]?.height ?? 0;
const displayedWidth = (page: number) => pageSizes[page]?.width ?? pageSizes[1]?.width ?? 0;
const EMPTY_LAYOUT: ScreenLayout = { pieces: [], stripAt: null, nextMarkAt: null, seams: [] };

/** The screen ring's height: the largest displayed page height. */
const screenHeight = computed(() => {
  let height = 0;
  for (let page = 1; page <= pageNumbers.value; page++) height = Math.max(height, displayedHeight(page));
  return height;
});
/** The sheet area's width, for the overview's preview of the screen (kept by a ResizeObserver: a wider window may keep every page size). */
const sheetAreaWidth = ref(0);
let sheetAreaObserver: ResizeObserver | undefined;
/** The stored order if there is one that fits the PDF (its pages exist, some part is visible); else null. */
const fittingStoredOrder = computed<PlayOrder | null>(() => {
  const stored = storedOrder.value;
  return stored.kind === "ok" && pageNumbers.value > 0 && fitsPdf(stored.order, pageNumbers.value) ? stored.order : null;
});
/**
 * The order played: the stored one when it fits the PDF and keeps the gap rule, else the default (pages in turn,
 * marks at the page starts and the dividers).
 */
const activeOrder = computed<PlayOrder>(() =>
  fittingStoredOrder.value && !storedOrderGaps.value
    ? fittingStoredOrder.value
    : defaultPlayOrder(pageNumbers.value, dividers.value),
);
/** Why the stored order is not played (a broken, not fitting or gap-breaking one is damaged); null if it is, or none. */
const playOrderProblem = computed<"damaged" | "newer" | null>(() => {
  const stored = storedOrder.value;
  if (stored.kind === "newer") return "newer";
  if (stored.kind === "damaged") return "damaged";
  if (stored.kind === "ok" && pageNumbers.value > 0 && (!fittingStoredOrder.value || storedOrderGaps.value)) return "damaged";
  return null;
});
/** The default order (pages in turn, marks at the page starts and the dividers): what „Zurücksetzen“ restores. */
const defaultOrder = computed(() => defaultPlayOrder(pageNumbers.value, dividers.value));
/** The roll on a screen of the largest displayed page height; rebuilt whenever a page's size changes. */
const roll = computed<Roll>(() => buildRoll(activeOrder.value, displayedHeight, screenHeight.value));
/** The mark shown: a resize (or a page drawn) keeps `rollIndex`, clamped here. */
const shownIndex = computed(() => Math.min(rollIndex.value, roll.value.lastIndex));
/** What the screen shows: the roll at the mark. */
const layout = computed<ScreenLayout>(() =>
  roll.value.screenHeight > 0 ? screenLayout(roll.value, shownIndex.value) : EMPTY_LAYOUT,
);
/** Where the window shown goes past the roll end: white (`rollEndBlanks`). */
const rollEndBlanks = computed(() => rollEndBlanksAt(roll.value, shownIndex.value));
/** `p` at the start of a page, `p + 0.5` inside it (`data-current-page`). */
const currentPageShown = computed(() => currentPageMarker(roll.value, shownIndex.value));
/** Width of the widest page on screen: the strip, the seams and the red marks span it. */
const layoutWidth = computed(() => Math.max(0, ...layout.value.pieces.map((piece) => displayedWidth(piece.page))));
/**
 * The sheet's zoom (spec 2026-12-28-always-on-editing, „Zoom“): a view over the screen band (`sheetScreen`, the widest
 * page on screen, centred in the sheet); FIT_VIEW is the whole page. Turning keeps it; a resize, „ganze Seite“ and the
 * overview reset it.
 */
const sheetView = shallowRef<ZoomView>(FIT_VIEW);
/** Where the next mark's red marks are on the screen (zoomed: where that roll place shows); null when off screen. */
const splitIndicatorAt = computed<number | null>(() => {
  const at = layout.value.nextMarkAt;
  const view = sheetView.value;
  if (at === null || !isZoomed(view)) return at;
  const shown = view.y + view.zoom * at;
  return shown >= 0 && shown <= roll.value.screenHeight ? shown : null;
});
const textDialog = ref(false);
const text = ref("");
let pdf: pdfJs.PDFDocumentProxy;
/** The selected text whose edit control opened the text dialog: Ok changes it instead of placing a new one. */
let existingText: fabric.FabricObject | undefined;
/**
 * Where the text being edited lives: its page's marks as its editor held them when the dialog opened. If that editor is
 * gone by Ok (e.g. a resize meanwhile laid the pieces out anew), the change is applied to this copy and saved for the
 * page, so it is never lost.
 */
let existingTextOrigin: { canvas: fabric.Canvas; page: number; scene: { width: number; height: number }; json: { objects: unknown[] }; index: number } | undefined;
/** The symbol or text chosen in its dialog, waiting for the tap that places it (`store.placing`); null while none waits. */
let placingObject: fabric.FabricObject | null = null;



const store = useStore();
const notices = useNotices();
const markupSaves = useMarkupSaves();
const favorites = useFavorites();
const { playOrderMode } = storeToRefs(store);
const debouncedResize = _.debounce(onResize, 500);






onMounted(async () => {
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("click", onClick);
  if (editorLayer.value) {
    const layer = editorLayer.value;
    sheetAreaWidth.value = layer.clientWidth;
    sheetAreaObserver = new ResizeObserver(() => (sheetAreaWidth.value = layer.clientWidth));
    sheetAreaObserver.observe(layer);
  }

  enhanceFabricPrototype();
  if (editorLayer.value) {
    pieceEditors = new PieceEditors({
      layer: editorLayer.value,
      jsonFor: markupJson,
      drawn: (page) => pagesWithPicture.has(page),
      onObjectAdded: (editor, object) => prepareEditObject(editor.canvas, object),
      onLoaded: (editor) => {
        editorSnapshots.set(editor, JSON.stringify(editCanvasJson(editor.canvas)));
        if (editor === selectedEditor) updateSelectionHooks();
      },
      onChange: scheduleCommit,
    });
    attachInput();
  }

  window.addEventListener("resize", debouncedResize);
  store.markupBlockReason = null;
  // The heart stays off until this sheet's mark is loaded.
  favorites.current = null;
  // Closing the window queues every change first: a gesture running ends (a drag goes back, a stroke is kept), then the
  // changes waiting for the autosave.
  markupSaves.setEditCapture(() => {
    sheetInput?.abort();
    flushSaves();
  });

  // The pencil waits for every page, for the check whether markup can be saved and for the sheet settings (app bar).
  store.sheetLoading = { loaded: 0, total: 0, checking: true };
  store.sheetSettingsLoading = true;

  // Markup, PDF and dividers load at the same time; the pages are drawn once markup and PDF are there.
  const markupLoading = client.loadMarkup.query(sheetPath).catch((e: unknown) => {
    console.warn("Could not load the markup", e);
    return null;
  });
  let pdfLoadingTask = loadPdfDocument();
  // Dividers that arrive after some pages were drawn rebuild the roll (`loadDividers`).
  void loadDividers();

  const loaded: LoadMarkupResult | null = await markupLoading;
  if (unmounted) {
    discardPdfLoading(pdfLoadingTask);
    return;
  }
  if (!loaded || loaded.writeBlock) {
    // The sheet is still shown; editing stays off, so markup that could not be read is never overwritten
    // and markup that cannot be saved is never drawn in vain.
    blockMarkup(loaded?.writeBlock ? writeBlockText(loaded.writeBlock) : LOAD_FAILED);
  }
  if (!loaded) {
    notices.show(LOAD_FAILED);
    setChecking(false);
  } else if (loaded.writeBlock) {
    // On every open: the reason may have gone (or come) since the last one.
    writeBlock.value = loaded.writeBlock;
    writeBlockDialog.value = true;
    setChecking(false);
  } else if (loaded.orphans) {
    // Rare: the check repairs orphaned stamps, which takes them out of our optional content group (hidden
    // below). pdf.js must read the repaired file, or those stamps stay hidden on this open: the PDF loads
    // only after the check (the order before page-by-page loading).
    discardPdfLoading(pdfLoadingTask);
    await checkWritable();
    if (unmounted) return;
    pdfLoadingTask = loadPdfDocument();
  } else {
    // In the background (read-only, trial build): the pages do not wait for it, the pencil does.
    void checkWritable();
  }

  const loadedPdf = await pdfLoadingTask.promise.catch((e: unknown) => {
    console.warn("Could not load the PDF", e);
    return null;
  });
  if (unmounted) return;
  if (!loadedPdf) {
    // Nothing to show and nothing to edit; nothing loads any more.
    if (store.markupBlockReason === null) blockMarkup(LOAD_FAILED);
    if (loaded) notices.show(LOAD_FAILED);
    store.sheetLoading = null;
    return;
  }

  // Our stamps duplicate the fabric overlay: hide their optional content group (spec section 4), but only
  // if the markup data could be read; otherwise the stamps are all there is to see of it.
  const blockReason = loaded?.writeBlock?.reason;
  const markupRead = loaded !== null && blockReason !== "encrypted" && blockReason !== "unparseable";
  if (markupRead) {
    const config = await loadedPdf.getOptionalContentConfig();
    if (unmounted) return;
    for (const [id, group] of config) {
      if (group?.name === OCG_NAME) {
        config.setVisibility(id, false);
      }
    }
    optionalContentConfig = config;
  }

  if (loaded) applyLoadedMarkup(loaded);

  // Only now: a resize before this point must not draw the pages with our stamps shown.
  pdf = loadedPdf;
  await renderPdf();
});

onBeforeUnmount(() => {
  unmounted = true;
  sheetAreaObserver?.disconnect();
  // No further page is drawn, and a check still running is not looked at any more.
  renderRun++;
  store.sheetLoading = null;
  store.sheetSettingsLoading = false;
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("click", onClick);
  window.removeEventListener("resize", debouncedResize);
  // A resize just before leaving would otherwise still reset the zoom and load a page picture.
  debouncedResize.cancel();
  if (prepareHandle !== null) window.cancelIdleCallback(prepareHandle);
  prepareHandle = null;
  // A gesture running ends first (a drag goes back, a stroke is kept), then the changes waiting for the autosave are
  // queued.
  sheetInput?.detach();
  sheetInput = undefined;
  flushSaves();
  disposeSharpPages();
  store.zoomed = false;
  pieceEditors?.dispose();
  pieceEditors = undefined;
  // Unsaved changes stay in the markupSaves store and are retried there.
  markupSaves.setEditCapture(null);
  // The pen goes off with the sheet; its settings stay for the next one.
  store.pen.active = false;
  store.insertRequest = null;
  cancelPlacing();
  store.markupBlockReason = null;
  store.playOrderModeAvailable = false;
  store.playOrderMode = false;
  favorites.current = null;
})

/** Starts loading the whole PDF into pdf.js. */
function loadPdfDocument(): pdfJs.PDFDocumentLoadingTask {
  return pdfJs.getDocument({
    url: "local-resource://file.html?url=" + btoa(encodeURIComponent(sheetPath)),
    wasmUrl: new URL("wasm/", pdfJsAssetBaseUrl).toString(),
    cMapUrl: new URL("cmaps/", pdfJsAssetBaseUrl).toString(),
    standardFontDataUrl: new URL("standard_fonts/", pdfJsAssetBaseUrl).toString(),
    // Saving replaces the file, so pdf.js must hold all of it in memory instead of reading ranges later.
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
  });
}

/** Stops a pdf.js load whose document is not used; its rejection is expected and not reported. */
function discardPdfLoading(task: pdfJs.PDFDocumentLoadingTask): void {
  task.promise.catch(() => undefined);
  void task.destroy();
}

/** The check whether markup can be saved into the PDF runs (or no longer runs). */
function setChecking(checking: boolean): void {
  if (store.sheetLoading) store.sheetLoading.checking = checking;
}

/**
 * Checks in the background whether markup can be saved into this PDF; a block (e.g. read-only) keeps editing
 * off and shows the hint, a failed call is treated like markup that could not be loaded. Its result is ignored
 * once the sheet was left.
 */
async function checkWritable(): Promise<void> {
  let block: WriteBlock | null;
  try {
    block = await client.checkMarkupOnOpen.query(sheetPath);
  } catch (e: unknown) {
    if (unmounted) return;
    console.warn("Could not check whether markup can be saved", e);
    blockMarkup(LOAD_FAILED);
    notices.show(LOAD_FAILED);
    setChecking(false);
    return;
  }
  if (unmounted) return;
  if (block) {
    blockMarkup(writeBlockText(block));
    writeBlock.value = block;
    writeBlockDialog.value = true;
  }
  setChecking(false);
}

/**
 * Shows the markup saved in the PDF (a `.data` file next to it is ignored: the migration gate moved it
 * before any sheet opens). Unsaved changes of an earlier visit take precedence and are retried.
 */
function applyLoadedMarkup(loaded: LoadMarkupResult): void {
  if (loaded.source === "pdf") {
    for (const { page, rect, payload } of loaded.pages) {
      markupPages.set(page, { rect, payload });
    }
  }
  const pending = markupSaves.queue.pendingPages(sheetPath);
  for (const [page, state] of pending) {
    if (state) markupPages.set(page, state);
    else markupPages.delete(page);
  }
  if (pending.size > 0) void markupSaves.queue.save(sheetPath);
}

/**
 * Loads the sheet's play order, page dividers and favorite mark once per open (the app bar's heart shows the
 * mark). They rebuild the roll (`changeOrder`). If the load fails, the default roll with every cut in the middle
 * stays; there is no notice on open (the set lists and the migration gate report an unreadable `.config.json`;
 * the heart reports it when pressed). A stored order that is broken or of a newer app shows its notice once.
 */
async function loadDividers(): Promise<void> {
  const result: LoadSheetSettingsResult = await client.loadSheetSettings
    .query({ folder: store.sheetMusicFolder, pdfPath: sheetPath })
    .catch((e: unknown) => ({ kind: "unreadable", file: ".config.json", message: e instanceof Error ? e.message : String(e) }));
  if (unmounted) return;
  favorites.setCurrent(sheetPath, result);
  sheetSettings.value = result;
  store.sheetSettingsLoading = false;
  if (result.kind !== "ok" && result.kind !== "outside") console.warn("Could not load the sheet settings", result);
  changeOrder(() => {
    dividers.value = result.kind === "ok" ? result.dividers : {};
    storedOrder.value = result.kind === "ok" ? result.playOrder : { kind: "none" };
    if (sizesComplete.value) storedOrderGaps.value = breaksGaps();
  });
}

/**
 * Changes what decides the order played (`apply`); if the roll changed, the view goes to the last mark at or
 * before the roll position reached (the start if nothing was turned yet). A size change alone keeps the mark.
 */
function changeOrder(apply: () => void): void {
  const before = roll.value;
  const position = before.marks[shownIndex.value] ?? 0;
  apply();
  const after = roll.value;
  if (after === before) return;
  rollIndex.value = indexAtOrBefore(after, position);
}

/** The fitting stored order has more than a screen between two marks at the page sizes shown now. */
function breaksGaps(): boolean {
  const order = fittingStoredOrder.value;
  return order !== null && gapViolations(buildRoll(order, displayedHeight, screenHeight.value)).length > 0;
}

// A stored order that is not played says so once per open (it may only be known once the pages are drawn).
watch(playOrderProblem, (problem) => {
  if (problem === null || playOrderNoticeShown) return;
  playOrderNoticeShown = true;
  notices.show(problem === "newer" ? playOrderNewerText : playOrderDamagedText);
});

// The overview can be opened once every page is drawn and the sheet settings arrived, for a sheet in the sheet
// folder (also with one page). Whether markup can be saved into the PDF does not matter.
watch(
  [pageNumbers, sizesComplete, sheetSettings],
  ([pages, drawn, settings]) => {
    store.playOrderModeAvailable = pages > 0 && drawn && settings !== null && settings.kind !== "outside";
  },
  { immediate: true },
);

/**
 * The overview (spec 2026-12-27, „Gesamtübersicht“) opens with the order played. It does not open while the pen is on,
 * nor when the settings could not be read or the stored order is of a newer app (the notice says why); a symbol or text
 * waiting to be placed is dropped. Leaving the mode (Abbrechen, the app bar's button or back arrow) discards it.
 */
watch(playOrderMode, async (on) => {
  if (!on) {
    overview.value = null;
    pictureRun++;
    markupPictures = new Map();
    return;
  }
  if (overview.value) return;
  // The overview covers the sheet: the sheet goes back to the whole page.
  applySheetView(FIT_VIEW);
  cancelPlacing();
  const settings = sheetSettings.value;
  if (store.pen.active || !store.playOrderModeAvailable || settings === null) {
    store.playOrderMode = false;
    return;
  }
  if (settings.kind === "unreadable") {
    store.playOrderMode = false;
    notices.show(playOrderLoadFailedText(settings.file, settings.message, settings.newerVersion === true));
    return;
  }
  if (playOrderProblem.value === "newer") {
    store.playOrderMode = false;
    notices.show(playOrderNewerText);
    return;
  }
  const opening = { initial: activeOrder.value, replacesStored: playOrderProblem.value === "damaged" };
  const run = ++pictureRun;
  const pictures = await paintMarkupPictures();
  // Closed again (or left) meanwhile.
  if (unmounted || run !== pictureRun || !store.playOrderMode || overview.value) return;
  markupPictures = pictures;
  overview.value = opening;
});

/** The source page canvas of `page` and the picture of its marks, for the overview's pictures. */
function pageLayers(page: number): HTMLCanvasElement[] {
  const $wrapper = document.getElementById(sheetViewerWrapperId);
  const canvas = $wrapper?.querySelector<HTMLCanvasElement>(`canvas[data-page="${page}"]`);
  if (!$wrapper || !canvas) return [];
  const picture = markupPictures.get(page);
  return picture ? [canvas, picture] : [canvas];
}

/**
 * The marks of every page that has some, each drawn as the editors draw them (same canvas size and JSON) into a
 * picture of its own: the overview shows every page, the editors only the pieces on screen.
 */
async function paintMarkupPictures(): Promise<Map<number, HTMLCanvasElement>> {
  const pictures = new Map<number, HTMLCanvasElement>();
  await loadMarkupFonts();
  for (const page of markupPages.keys()) {
    const size = pageSizes[page];
    if (!size) continue;
    const scene = sceneSize(size);
    const json = markupJson(page, scene);
    if (!json || scene.width <= 0 || scene.height <= 0) continue;
    const canvas = new fabric.StaticCanvas(undefined, { ...scene, renderOnAddRemove: false });
    try {
      await canvas.loadFromJSON(json);
      canvas.renderAll();
      const source = canvas.getElement();
      const picture = document.createElement("canvas");
      picture.width = source.width;
      picture.height = source.height;
      picture.getContext("2d")?.drawImage(source, 0, 0);
      pictures.set(page, picture);
    } catch (e: unknown) {
      console.warn(`Could not draw the marks of page ${page} for the overview`, e);
    } finally {
      void canvas.dispose();
    }
  }
  return pictures;
}

/**
 * „Fertig“ in the overview: `order` plays from the start of the roll until the sheet is closed, saved or not (a
 * default order counts as none stored). It is saved only if it changed, or if it replaces a damaged one; the
 * default removes the stored order. A failed save says so.
 */
function onOverviewDone(order: PlayOrder): void {
  const opened = overview.value;
  if (!opened) return;
  const changed = opened.replacesStored || !samePlayOrder(order, opened.initial);
  const isDefault = isDefaultPlayOrder(order, pageNumbers.value, dividers.value);
  changeOrder(() => {
    storedOrder.value = isDefault ? { kind: "none" } : { kind: "ok", order: normalizePlayOrder(order) };
    storedOrderGaps.value = sizesComplete.value && breaksGaps();
  });
  rollIndex.value = 0;
  store.playOrderMode = false;
  if (changed) void savePlayOrder(isDefault ? null : normalizePlayOrder(order));
}

async function savePlayOrder(order: PlayOrder | null): Promise<void> {
  let message: string | null;
  try {
    const result = await client.savePlayOrder.mutate({ folder: store.sheetMusicFolder, pdfPath: sheetPath, playOrder: order });
    message = result.ok ? null : result.message;
  } catch (e: unknown) {
    message = e instanceof Error ? e.message : String(e);
  }
  if (message !== null) {
    console.warn("Could not save the play order", message);
    notices.show(playOrderSaveFailedText(message));
  }
}

/** Rect (PDF user space) -> normalized viewport rectangle at scale 1; null stays null. */
function viewRectOf(rect: Rect | null, viewport: pdfJs.PageViewport): Rect | null {
  if (!rect) return null;
  // pdf.js 6 has no convertToViewportRectangle; rotations are multiples of 90°, so two corners suffice.
  const [x0, y0] = viewport.convertToViewportPoint(rect[0], rect[1]) as [number, number];
  const [x1, y1] = viewport.convertToViewportPoint(rect[2], rect[3]) as [number, number];
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

/**
 * fabric JSON of `entry` in the pixels of a canvas covering the whole page. `canvasWidth`/`canvasHeight`
 * are its real integer size (the canvas attributes set from the truncated CSS size of the page; fabric's
 * logical size, unaffected by retina scaling).
 */
function fabricJsonForDisplay(
  entry: MarkupEntry,
  viewport: pdfJs.PageViewport,
  canvasWidth: number,
  canvasHeight: number,
) {
  // Turned along if another program rotated the page after the markup was saved.
  const payload = rotatePayload(entry.payload, viewport.rotation);
  // The white pen below every other mark, also in markup saved before that rule.
  return transformFabricJson(
    { ...payload.fabric, objects: whiteoutFirst(payload.fabric.objects) },
    displayTransform(viewRectOf(entry.rect, viewport), payload, viewport, canvasWidth, canvasHeight),
  );
}

/** fabric JSON of the marks of `page` for a canvas of `scene` points; null for a page without marks. */
function markupJson(page: number, scene: Size): object | null {
  const entry = markupPages.get(page);
  const viewport = pageViewports.get(page);
  return entry && viewport ? fabricJsonForDisplay(entry, viewport, scene.width, scene.height) : null;
}

/**
 * An object added to a piece editor (loaded or new): a symbol with a box around its glyph, a white stroke below every
 * other mark, and the controls. (Its object cache follows the zoom, `PieceEditors`.)
 */
function prepareEditObject(canvas: fabric.Canvas, object: fabric.FabricObject): void {
  // A symbol's box around its glyph instead of fabric's much larger text box; saved unchanged.
  tightenIconBounds(object);
  // A new stroke of the white pen (or a clone of one) goes below every other mark.
  if (isWhiteout(object)) canvas.moveObjectTo(object, whiteoutIndex(canvas.getObjects(), object));
  // The edit control of a selected text opens the text dialog for it (`onTextOk`).
  setDefaultPropsOnFabricObject(object, (event, transform) => {
    text.value = transform.target.get("text");
    textDialog.value = true;
    existingText = transform.target;
    existingTextOrigin = textOrigin(canvas, transform.target);
  });
}

/** Autosave: a page's changes are queued this long after its last finished change (spec „Speichern“). */
const AUTOSAVE_DELAY_MS = 2000;

/**
 * Marks may be selected and changed (spec „Wann Bearbeiten gesperrt ist“): every page drawn and the check returned
 * without a block, the sheet settings loaded, markup that can be saved; not in the overview.
 */
const editable = computed(
  () =>
    pageNumbers.value > 0 &&
    store.sheetLoading === null &&
    !store.sheetSettingsLoading &&
    store.markupBlockReason === null &&
    !store.playOrderMode,
);

/**
 * The marks of this sheet cannot be changed (`reason`: the notice the title bar's ✏ ♪ T show): the pen goes off and a
 * symbol or text waiting to be placed is dropped.
 */
function blockMarkup(reason: string): void {
  store.markupBlockReason = reason;
  store.pen.active = false;
  cancelPlacing();
}

// Editing becomes blocked (a resize starts a new run, the overview opens): a gesture running ends, the selection goes.
watch(editable, (can) => {
  if (can) return;
  sheetInput?.abort();
  deselect();
});

function attachInput(): void {
  if (!editorLayer.value || !pieceEditors || sheetInput || unmounted) return;
  const surface = document.getElementById(sheetViewerWrapperId);
  if (!surface) return;
  sheetInput = attachSheetInput({
    layer: editorLayer.value,
    surface,
    editorAt,
    view: () => sheetView.value,
    screen: sheetScreen,
    bandLeft,
    zoomable: () => !store.playOrderMode,
    applyView: applySheetView,
    editable: () => editable.value,
    // While a symbol or text waits, a tap places it, also with the pen on.
    drawing: () => store.pen.active && editable.value && !store.placing,
    mayDraw: editorReady,
    selection,
    onTap,
    onLongPress,
    onDragMove,
    onDragEnd,
    onDragCancel,
  });
}

/** Where the screen band (the widest page on screen) begins in the sheet, CSS px from its left edge: it is centred. */
const bandLeft = () => ((editorLayer.value?.clientWidth ?? 0) - layoutWidth.value) / 2;
/** The screen band the sheet's view zooms: the widest page on screen, as high as the screen ring. */
const sheetScreen = (): Size => ({ width: layoutWidth.value, height: screenHeight.value });
/** A screen point (CSS px of the sheet) in the screen band. */
const toBand = (at: Point): Point => ({ x: at.x - bandLeft(), y: at.y });

/** The editor of the drawn piece under the screen point; none on the strip, a seam, past the roll end or beside the pages. */
function editorAt(at: Point): PieceEditor | null {
  if (!pieceEditors) return null;
  const blanks = blankBands(layout.value, rollEndBlanks.value);
  const p = toBand(at);
  for (const editor of pieceEditors.editors()) {
    const { box } = editor;
    if (pieceAt([box], blanks, p, sheetView.value) === box) return editor;
  }
  return null;
}

/**
 * A change on `editor` can be committed now: its marks were loaded (a failed load leaves none to save) and no load of
 * them is running (it would replace the canvas, and a commit meanwhile would write what it held before).
 */
function editorReady(editor: PieceEditor): boolean {
  return editorSnapshots.has(editor) && pageViewports.has(editor.box.page) && !pieceEditors?.isLoading(editor);
}

/** The screen point (CSS px of the sheet) in the scene of `editor`'s canvas, mapped as fabric maps a pointer. */
function sceneAt(editor: PieceEditor, at: Point): fabric.Point {
  const { canvas } = editor;
  const rect = canvas.upperCanvasEl.getBoundingClientRect();
  const layer = editorLayer.value?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const viewport = new fabric.Point(
    ((at.x + layer.left - rect.left) * canvas.width) / rect.width,
    ((at.y + layer.top - rect.top) * canvas.height) / rect.height,
  );
  return viewport.transform(fabric.util.invertTransform(canvas.viewportTransform));
}

/** The topmost mark at the scene point (its box as fabric hits it: a symbol's box around its glyph). */
function topObjectAt(canvas: fabric.Canvas, scene: Point): fabric.FabricObject | null {
  const objects = canvas.getObjects();
  for (let i = objects.length - 1; i >= 0; i--) {
    const object = objects[i];
    if (object.visible && object.evented && object.selectable && hitsObject(object, scene, canvas.getZoom())) return object;
  }
  return null;
}

function selection(): { editor: PieceEditor; objects: fabric.FabricObject[] } | null {
  const editor = selectedEditor;
  if (!editor || !pieceEditors?.editors().includes(editor)) return null;
  const objects = editor.canvas.getActiveObjects();
  return objects.length > 0 ? { editor, objects } : null;
}

/** Selects `objects` of `editor` (several: as one multi-selection with the delete control only). */
function selectObjects(editor: PieceEditor, objects: fabric.FabricObject[]): void {
  const { canvas } = editor;
  if (objects.length === 1) {
    canvas.setActiveObject(objects[0]);
  } else {
    const group = new fabric.ActiveSelection(objects, { canvas });
    setDefaultPropsOnFabricObject(group, () => false, true);
    group.setCoords();
    canvas.setActiveObject(group);
  }
  selectedEditor = editor;
  canvas.requestRenderAll();
  updateSelectionHooks();
}

function deselect(): void {
  bandStart = null;
  const editor = selectedEditor;
  selectedEditor = null;
  if (editor?.canvas.getActiveObject()) {
    editor.canvas.discardActiveObject();
    editor.canvas.requestRenderAll();
  }
  updateSelectionHooks();
}

/**
 * A tap (or a slow one on empty paper): while a symbol or text waits it places it there; with the pen on it does
 * nothing; with a selection it only deselects; else it turns by the window half.
 */
function onTap(at: Point, clientX: number): void {
  bandStart = null;
  if (store.playOrderMode) return;
  if (store.placing) {
    placeAt(at);
    return;
  }
  if (store.pen.active) return;
  if (selection()) {
    deselect();
    return;
  }
  if (clientX > window.innerWidth / 2) turnForward();
  else turnBack();
}

/** A long press selects the topmost mark under it; on empty paper a drag from there draws a selection rectangle. */
function onLongPress(editor: PieceEditor, at: Point): boolean {
  deselect();
  // Marks that could not be loaded are neither selected nor overwritten; while placing the release places.
  if (!editorSnapshots.has(editor) || store.placing) return false;
  const target = topObjectAt(editor.canvas, sceneAt(editor, at));
  if (target) {
    selectObjects(editor, [target]);
    return true;
  }
  bandStart = { editor, at };
  return false;
}

function onDragMove(at: Point, from: Point): void {
  drag ??= startDrag(from);
  if (!drag) return;
  if (drag.kind === "band") {
    drag.end = at;
    placeBand(drag.element, bandRect(drag.editor.box, drag.start, at));
    return;
  }
  // Off its piece the selection is a ghost above every piece; on it the drag looks as it always did.
  if (editorAt(at) !== drag.editor) {
    showGhost(drag, at);
    return;
  }
  showOriginal(drag);
  const start = sceneAt(drag.editor, drag.start);
  const now = sceneAt(drag.editor, at);
  drag.object.set({ left: drag.origin.left + now.x - start.x, top: drag.origin.top + now.y - start.y });
  drag.object.setCoords();
  drag.editor.canvas.requestRenderAll();
  updateSelectionHooks();
}

/** The drag of the selection (it follows the finger from `from`) or of a selection rectangle after a long press. */
function startDrag(from: Point): typeof drag {
  const selected = selection();
  const object = selected?.editor.canvas.getActiveObject();
  if (selected && object) {
    const all = selected.editor.canvas.getObjects();
    const objects = [...selected.objects].sort((a, b) => all.indexOf(a) - all.indexOf(b));
    return {
      kind: "move",
      editor: selected.editor,
      object,
      objects,
      origin: { left: object.left, top: object.top },
      start: from,
      grab: minus(screenCentre(selected.editor, object), from),
      ghost: null,
      hidden: null,
    };
  }
  const wrapper = document.getElementById(sheetViewerWrapperId);
  if (!bandStart || !wrapper) return null;
  const element = document.createElement("div");
  element.className = "selectionBand";
  wrapper.appendChild(element);
  return { kind: "band", editor: bandStart.editor, start: bandStart.at, end: bandStart.at, element };
}

function onDragEnd(at: Point): void {
  const done = drag;
  drag = null;
  bandStart = null;
  if (!done) return;
  if (done.kind === "move") {
    dropSelection(done, at);
    return;
  }
  const rect = bandRect(done.editor.box, done.start, done.end);
  done.element.remove();
  const { canvas } = done.editor;
  const tl = sceneAt(done.editor, { x: rect.left, y: rect.top });
  const br = sceneAt(done.editor, { x: rect.right, y: rect.bottom });
  const inside = canvas
    .getObjects()
    .filter(
      (object) =>
        object.visible &&
        object.selectable &&
        (object.intersectsWithRect(tl, br) || object.isContainedWithinRect(tl, br) || object.containsPoint(tl)),
    );
  if (inside.length > 0) selectObjects(done.editor, inside);
}

function onDragCancel(): void {
  const done = drag;
  drag = null;
  bandStart = null;
  if (!done) return;
  if (done.kind === "band") {
    done.element.remove();
    return;
  }
  returnSelection(done);
}

const plus = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });

/** The centre of `object` of `editor` on the screen (CSS px of the sheet). */
function screenCentre(editor: PieceEditor, object: fabric.FabricObject): Point {
  const at = sceneToScreen(editor.box, object.getCenterPoint(), sheetView.value);
  return { x: at.x + bandLeft(), y: at.y };
}

/**
 * The finger is off the selection's piece: the original is hidden (kept on its canvas, so going back restores it
 * exactly) and its picture follows the finger, at the size it has on the screen, with the grab's offset.
 */
function showGhost(d: MoveDrag, at: Point): void {
  const wrapper = document.getElementById(sheetViewerWrapperId);
  if (!wrapper) return;
  if (!d.ghost) {
    const { box } = d.editor;
    d.ghost = objectPicture(d.object, sheetView.value.zoom * (box.displayed.width / box.scene.width));
    d.ghost.className = "dragGhost";
    wrapper.appendChild(d.ghost);
  }
  if (!d.hidden) {
    d.hidden = { hasBorders: d.object.hasBorders, hasControls: d.object.hasControls };
    d.object.set({ hasBorders: false, hasControls: false });
    for (const object of d.objects) object.set({ visible: false });
    d.editor.canvas.requestRenderAll();
  }
  const centre = plus(at, d.grab);
  d.ghost.style.display = "";
  d.ghost.style.left = centre.x - parseFloat(d.ghost.style.width) / 2 + "px";
  d.ghost.style.top = centre.y - parseFloat(d.ghost.style.height) / 2 + "px";
}

/** The finger is on the selection's piece again (or the drag is over): the original shows, the ghost hides. */
function showOriginal(d: MoveDrag): void {
  if (d.ghost) d.ghost.style.display = "none";
  if (!d.hidden) return;
  d.object.set(d.hidden);
  d.hidden = null;
  for (const object of d.objects) object.set({ visible: true });
  d.editor.canvas.requestRenderAll();
}

/** The selection goes back to where it was before the drag, still selected. */
function returnSelection(d: MoveDrag): void {
  d.ghost?.remove();
  showOriginal(d);
  d.object.set(d.origin);
  d.object.setCoords();
  d.editor.canvas.requestRenderAll();
  updateSelectionHooks();
}

/**
 * The drag of the selection ends at `at` (spec „Über die Teilgrenze ziehen“): on its own piece it stays where the
 * finger moved it; on another drawn piece its centre lands where the finger with the grab's offset is, in that piece's
 * page (another page: moved there, at the same size on the screen; the same page: moved within it) and it is selected
 * there; on the strip, a seam, past the roll end, a white piece or beside the pages it goes back.
 */
function dropSelection(d: MoveDrag, at: Point): void {
  const source = d.editor;
  const target = editorAt(at);
  // A mark is never lost nor doubled: it goes back unless both pages' marks can take the change now. Not when a
  // reload of the source page replaced the dragged marks meanwhile (they are off its canvas), nor onto or from an
  // editor whose load is running (it would replace them), nor when a commit of either page could not be done.
  if (
    !target ||
    !editable.value ||
    d.objects.some((object) => object.canvas !== source.canvas) ||
    !editorReady(source) ||
    !editorReady(target)
  ) {
    returnSelection(d);
    return;
  }
  if (target === source) {
    d.ghost?.remove();
    showOriginal(d);
    commit(source);
    return;
  }
  const centre = screenToScene(target.box, toBand(plus(at, d.grab)), sheetView.value);
  // From where it was, visible: its counterparts on a piece of the same page are where it was.
  returnSelection(d);
  const from = d.object.getCenterPoint();
  if (target.box.page === source.box.page) {
    moveWithinPage(d.objects, source, target, from, centre);
    return;
  }
  // Out of the multi-selection: the marks hold canvas coordinates again.
  deselect();
  source.canvas.remove(...d.objects);
  placeAround(d.objects, from, centre, moveScale(source.box, target.box));
  // One by one: fabric adds all objects before announcing any, so a white stroke placed on its announcement
  // (`whiteoutIndex`) would count the white strokes added with it that already lie at the end.
  for (const object of d.objects) target.canvas.add(object);
  selectObjects(target, d.objects);
  // Both pages' marks first, then both saves.
  const changed = [commitMarks(source), commitMarks(target)];
  for (const page of changed) if (page !== null) scheduleSave(page);
}

/**
 * Moves `objects` of `source` to a place of the same page shown by `target`: their counterparts on `target` (the
 * page's marks are the same on both) are moved there and selected. Should the two differ (a load still running), the
 * marks move on `source` itself.
 */
function moveWithinPage(
  objects: fabric.FabricObject[],
  source: PieceEditor,
  target: PieceEditor,
  from: Point,
  centre: Point,
): void {
  const indices = objects.map((object) => source.canvas.getObjects().indexOf(object));
  const targetObjects = target.canvas.getObjects();
  const same = editorSnapshots.get(source) === editorSnapshots.get(target) && indices.every((i) => i >= 0 && i < targetObjects.length);
  deselect();
  const editor = same ? target : source;
  const moved = same ? indices.map((i) => targetObjects[i]) : objects;
  placeAround(moved, from, centre, { sx: 1, sy: 1 });
  if (same) selectObjects(editor, moved);
  commit(editor);
}

/**
 * Places `objects` (canvas coordinates) so that what lay at `from` lies at `to`, their distances to it and their size
 * scaled by `scale`.
 */
function placeAround(objects: fabric.FabricObject[], from: Point, to: Point, scale: { sx: number; sy: number }): void {
  for (const object of objects) {
    const centre = object.getCenterPoint();
    object.set({ scaleX: object.scaleX * scale.sx, scaleY: object.scaleY * scale.sy });
    object.setPositionByOrigin(
      new fabric.Point(to.x + (centre.x - from.x) * scale.sx, to.y + (centre.y - from.y) * scale.sy),
      "center",
      "center",
    );
    object.setCoords();
  }
}

type ScreenRect = { left: number; top: number; right: number; bottom: number };

/** The rectangle from `a` to `b`, inside the piece of `box` as shown (screen CSS px, zoomed too). */
function bandRect(box: PieceBox, a: Point, b: Point): ScreenRect {
  const view = sheetView.value;
  const zoom = view.zoom;
  const left = bandLeft() + view.x + zoom * box.left;
  const top = view.y + zoom * box.screenTop;
  const piece = {
    left,
    top,
    right: left + zoom * box.displayed.width,
    bottom: top + zoom * (box.srcBottom - box.srcTop),
  };
  const x = (v: number) => Math.min(Math.max(v, piece.left), piece.right);
  const y = (v: number) => Math.min(Math.max(v, piece.top), piece.bottom);
  return {
    left: x(Math.min(a.x, b.x)),
    right: x(Math.max(a.x, b.x)),
    top: y(Math.min(a.y, b.y)),
    bottom: y(Math.max(a.y, b.y)),
  };
}

function placeBand(element: HTMLDivElement, rect: ScreenRect): void {
  element.style.left = rect.left + "px";
  element.style.top = rect.top + "px";
  element.style.width = rect.right - rect.left + "px";
  element.style.height = rect.bottom - rect.top + "px";
}

/** The box of the selection on the screen (CSS px of the sheet): where fabric draws its border, padding included. */
function selectionScreenBox(editor: PieceEditor): { x: number; y: number; width: number; height: number } | null {
  const { canvas } = editor;
  const object = canvas.getActiveObject();
  const layer = editorLayer.value?.getBoundingClientRect();
  if (!object || !layer) return null;
  const corners = object.getCoords().map((p) => p.transform(canvas.viewportTransform));
  const pad = object.padding;
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const rect = canvas.upperCanvasEl.getBoundingClientRect();
  const kx = rect.width / canvas.width;
  const ky = rect.height / canvas.height;
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  return {
    x: rect.left - layer.left + x * kx,
    y: rect.top - layer.top + y * ky,
    width: (Math.max(...xs) + pad - x) * kx,
    height: (Math.max(...ys) + pad - y) * ky,
  };
}

/** `data-selection="<page>:<count>"` and `data-selection-box="x,y,w,h"` on the wrapper while there is a selection. */
function updateSelectionHooks(): void {
  const wrapper = document.getElementById(sheetViewerWrapperId);
  if (!wrapper) return;
  const selected = selection();
  const box = selected ? selectionScreenBox(selected.editor) : null;
  if (!selected || !box) {
    delete wrapper.dataset.selection;
    delete wrapper.dataset.selectionBox;
    return;
  }
  wrapper.dataset.selection = `${selected.editor.box.page}:${selected.objects.length}`;
  wrapper.dataset.selectionBox = [box.x, box.y, box.width, box.height].map(oneDecimal).join(",");
}

/** fabric changed the editor's marks (a control: delete, clone, scale, move): committed once it is done. */
function scheduleCommit(editor: PieceEditor): void {
  if (pendingCommits.has(editor)) return;
  pendingCommits.add(editor);
  // After the control's action: delete discards the selection, clone selects the clone after adding it.
  setTimeout(() => {
    if (pendingCommits.delete(editor) && !unmounted) commit(editor);
  }, 0);
}

/**
 * A finished change on `editor`: its marks become the page's (`markupPages`), the page's other editors show them,
 * and the page is saved after `AUTOSAVE_DELAY_MS`. Nothing happens without a change, nor for an editor whose marks
 * were never loaded.
 */
function commit(editor: PieceEditor): void {
  const page = commitMarks(editor);
  if (page !== null) scheduleSave(page);
}

/**
 * The marks part of `commit`: `markupPages` and the page's other editors, without the save; returns the page if its
 * marks changed.
 */
function commitMarks(editor: PieceEditor): number | null {
  const { canvas, box } = editor;
  const page = box.page;
  const viewport = pageViewports.get(page);
  const loaded = editorSnapshots.get(editor);
  if (!viewport || loaded === undefined) return null;
  // A multi-selection holds its objects relative to itself; serialize them in canvas coordinates.
  const selected = canvas.getActiveObjects();
  if (selected.length > 0) canvas.discardActiveObject();
  const json = editCanvasJson(canvas);
  const kept = selected.filter((object) => canvas.getObjects().includes(object));
  if (kept.length > 0 && editor === selectedEditor) selectObjects(editor, kept);
  else canvas.requestRenderAll();
  updateSelectionHooks();
  const snapshot = JSON.stringify(json);
  if (snapshot === loaded) return null;
  editorSnapshots.set(editor, snapshot);
  if (json.objects.length === 0) {
    markupPages.delete(page);
  } else {
    markupPages.set(page, { rect: null, payload: payloadFromCanvas(json, box.scene.width, box.scene.height, viewport) });
  }
  void pieceEditors?.reloadPage(page, editor);
  return page;
}

/** Queues the page's marks for saving `AUTOSAVE_DELAY_MS` after its last finished change. */
function scheduleSave(page: number): void {
  clearTimeout(saveTimers.get(page));
  saveTimers.set(
    page,
    setTimeout(() => {
      saveTimers.delete(page);
      markupSaves.queue.setPage(sheetPath, page, markupPages.get(page) ?? null);
    }, AUTOSAVE_DELAY_MS),
  );
}

/** Queues every change now (leaving the sheet, closing the window): those of controls, then those waiting for the autosave. */
function flushSaves(): void {
  for (const editor of [...pendingCommits]) {
    pendingCommits.delete(editor);
    commit(editor);
  }
  if (saveTimers.size === 0) return;
  const pages = [...saveTimers.keys()];
  for (const timer of saveTimers.values()) clearTimeout(timer);
  saveTimers.clear();
  markupSaves.queue.setPages(
    sheetPath,
    pages.map((page): [number, MarkupEntry | null] => [page, markupPages.get(page) ?? null]),
  );
}

function onKeyDown(event: KeyboardEvent): void {
  // Nothing turns in the overview; with the pen on and while placing it does (spec „Blättern während einer Geste“).
  if (store.playOrderMode) {
    return;
  }
  // The symbol and the text dialog are modal: one is choosing or typing (the arrows move the caret), nothing turns.
  if (textDialog.value || musicSymbolDialog.value || isEditable(event.target)) return;
  // The pedal sends the arrows. A gesture running ends (a drag goes back, a stroke is ended and kept, here at once) and
  // the selection goes, then it turns; a symbol or text waiting stays ready.
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
  sheetInput?.abort();
  commitPending();
  deselect();
  if (event.key === "ArrowRight") {
    turnForward();
  } else {
    turnBack();
  }
}

/** Keys typed into a field (an input, a text area or editable content) are the field's. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

function onClick(event: MouseEvent): void {
  if (!event.target) {
    return;
  }
  const sheetViewerWrapper = document.getElementById("sheetViewerWrapper");
  if (!sheetViewerWrapper) {
    return;
  }
  // A tap in the overview never turns, also on „Fertig“ or „Abbrechen“, which close it before this runs (the
  // target is then detached, but still inside the editor's removed tree).
  if (event.target instanceof Element && event.target.closest(".poEditor")) {
    return;
  }
  if (!sheetViewerWrapper.contains(event.target as HTMLElement)) {
    return;
  }
  // On a piece's editor the sheet's input decides (`onTap`).
  if (event.target instanceof Element && event.target.closest(".pieceEditors")) {
    return;
  }
  // A tap beside the pages or on the strip never turns while the pen is on or a symbol or text waits.
  if (store.playOrderMode || store.pen.active || store.placing) {
    return;
  }
  // With a selection a tap beside it (here: beside the pages, on the strip) only deselects.
  if (selection()) {
    deselect();
    return;
  }
  // Turning works while the sheet loads; a page not drawn yet stays white until it is.
  if (event.clientX > window.innerWidth / 2) {
    turnForward();
  } else {
    turnBack();
  }
}

function onResize(): void {
  // A gesture running ends (a drag goes back), the selection goes and the sheet shows the whole page again, then the
  // pages are drawn anew (spec „Größenänderung“).
  sheetInput?.abort();
  deselect();
  applySheetView(FIT_VIEW);
  renderPdf();
}

// Loading ends once every page is drawn and the check returned: the app bar's bar goes, the pencil is ready, and
// the wrapper gets the "loaded" marker (tests wait for it).
watch(
  () => store.sheetLoading,
  (loading) => {
    if (!loading || loading.total === 0 || loading.loaded < loading.total || loading.checking) return;
    store.sheetLoading = null;
    document.getElementById(sheetViewerWrapperId)?.setAttribute("data-sheet-loaded", "true");
  },
  { deep: true },
);

// The screen follows the layout: a press, a page drawn (its size), dividers arriving.
watch(layout, () => applyLayout(), { flush: "post" });

function turnForward(): void {
  rollIndex.value = nextIndex(roll.value, shownIndex.value);
}

function turnBack(): void {
  rollIndex.value = prevIndex(roll.value, shownIndex.value);
}

/**
 * The red marks are centred vertically in the split indicator, so it is placed with its middle at the next
 * mark (`at`, screen px from the top), as high as fits on the screen around it.
 */
function getSplitIndicatorStyle(at: number): { width: string; height: string; top: string } {
  const screenHeight = roll.value.screenHeight;
  return {
    width: layoutWidth.value + "px",
    height: 2 * Math.min(at, screenHeight - at) + "px",
    top: Math.max(0, 2 * at - screenHeight) + "px",
  };
}

/** The black strip of 5 px below the newly shown part, 50 px wider than the page on each side. */
function getStripStyle(top: number): { top: string; width: string } {
  return { top: top + "px", width: Math.min(layoutWidth.value + 100, window.outerWidth) + "px" };
}

function getSeamStyle(top: number): { top: string; width: string } {
  return { top: top + "px", width: layoutWidth.value + "px" };
}

function getRollEndStyle(blank: { top: number; height: number }): { top: string; height: string; width: string } {
  return { top: blank.top + "px", height: blank.height + "px", width: layoutWidth.value + "px" };
}

function getImgUrl(icon: string): string {
  // let images = require.context("../assets/", false, /\.svg$/);
  // return images("./" + icon);
  return icon
}


/** The marker's width in canvas px (the pencil's are `PEN_SIZES`). */
const MARKER_WIDTH = 20;

/** The title bar's pen on an editor's canvas (spec „Stift“): fabric draws while it is on, the marker translucent. */
function applyPen(canvas: fabric.Canvas, pen: typeof store.pen): void {
  canvas.isDrawingMode = pen.active;
  if (!pen.active) return;
  const brush = canvas.freeDrawingBrush instanceof fabric.PencilBrush ? canvas.freeDrawingBrush : new fabric.PencilBrush(canvas);
  const { r, g, b } = pen.color;
  brush.color = `rgba(${r},${g},${b},${pen.marker ? 0.25 : 1})`;
  brush.width = pen.marker ? MARKER_WIDTH : pen.size;
  canvas.freeDrawingBrush = brush;
}

function applyPenToEditors(): void {
  for (const editor of pieceEditors?.editors() ?? []) applyPen(editor.canvas, store.pen);
}

// The pen switched or changed: a gesture running ends (a stroke is kept), the selection goes (a finger draws now).
watch(
  () => store.pen,
  (pen) => {
    sheetInput?.abort();
    if (pen.active) deselect();
    applyPenToEditors();
  },
  { deep: true },
);

/** Commits at once what fabric changed and is waiting for its commit (a stroke just ended by the pedal). */
function commitPending(): void {
  for (const editor of [...pendingCommits]) {
    pendingCommits.delete(editor);
    commit(editor);
  }
}

// The title bar's ♪ or T: the symbol or text dialog; the choice waits for the tap that places it.
watch(
  () => store.insertRequest,
  (request) => {
    if (request === null) return;
    store.insertRequest = null;
    if (!editable.value) return;
    if (request === "icon") {
      musicSymbolDialog.value = true;
    } else {
      existingText = undefined;
      text.value = "";
      textDialog.value = true;
    }
  },
);

// The title bar's ✕ while placing.
watch(
  () => store.cancelPlacingRequests,
  () => cancelPlacing(),
);

// The text dialog closed without Ok (e.g. a tap beside it): a text it was opened for is no longer edited.
watch(textDialog, (open) => {
  if (open) return;
  existingText = undefined;
  existingTextOrigin = undefined;
});

/** `object` waits for the tap that places it (the title bar says „Tippe auf die Stelle“); one waiting before is dropped. */
function startPlacing(object: fabric.FabricObject): void {
  deselect();
  placingObject = object;
  store.placing = true;
}

function cancelPlacing(): void {
  placingObject = null;
  store.placing = false;
}

/**
 * Places the symbol or text waiting with its centre at the screen point, on the page of the drawn piece there, and
 * commits it; on the strip, a seam, past the roll end, beside the pages, on a white piece or on a piece whose marks are
 * not loaded or loading (`editorReady`) nothing happens (it keeps waiting).
 */
function placeAt(at: Point): void {
  const object = placingObject;
  const editor = editorAt(at);
  if (!object || !editor || !editable.value || !editorReady(editor)) return;
  const scene = screenToScene(editor.box, toBand(at), sheetView.value);
  object.setPositionByOrigin(new fabric.Point(scene.x, scene.y), "center", "center");
  object.setCoords();
  cancelPlacing();
  editor.canvas.add(object);
  commit(editor);
}

/** A symbol of the music font (or of the Material Design Icons) as it is placed: red, font size 1 × 50. */
function createIconObject(icon: Icon, fontFamily = MUSIC_FONT_FAMILY): fabric.FabricObject {
  const iconObject = new fabric.FabricText(icon.code, {
    fill: "red",
    fontSize: 1,
    fontWeight: 500,
    fontFamily: fontFamily,
    selectable: true,
    scaleX: 50,
    scaleY: 50,
  });
  removeStretchControls(iconObject);
  return iconObject;
}

/** An SVG symbol as one group, sized as listed (none is listed at the moment, `MUSIC_SVG.ALL_SGVS`). */
async function createSvgObject(svg: Svg): Promise<fabric.FabricObject | null> {
  const { objects } = await fabric.loadSVGFromURL(getImgUrl(svg.file));
  const group = new fabric.Group(objects.filter((object): object is fabric.FabricObject => object !== null));
  group.set({ width: svg.width, height: svg.height, scaleX: svg.scaleX, scaleY: svg.scaleY });
  return group;
}

/** A user's text (`__isText`, kept apart from symbols, e.g. by `tightenIconBounds`). */
function createTextObject(value: string): fabric.FabricObject {
  return new fabric.FabricText(value, {
    width: 100,
    height: 20,
    fontSize: 16,
    selectable: true,
    __isText: true,
  });
}

function chooseIcon(icon: Icon, fontFamily = MUSIC_FONT_FAMILY): void {
  musicSymbolDialog.value = false;
  startPlacing(createIconObject(icon, fontFamily));
}

async function chooseSvg(svg: Svg): Promise<void> {
  musicSymbolDialog.value = false;
  try {
    const object = await createSvgObject(svg);
    if (object && !unmounted) startPlacing(object);
  } catch (e: unknown) {
    console.warn("Could not load the symbol", e);
  }
}

/** Ok in the text dialog: the text opened by its edit control changes; else the new text waits to be placed. */
function onTextOk(): void {
  const edited = existingText;
  const origin = existingTextOrigin;
  const value = text.value;
  existingText = undefined;
  existingTextOrigin = undefined;
  textDialog.value = false;
  text.value = "";
  if (!edited) {
    startPlacing(createTextObject(value));
    return;
  }
  // Its editor, also when it is kept hidden: the text is an object of its page, committed there. Only while the text is
  // still on that canvas: a reload of the page meanwhile (e.g. it was drawn again) replaced its objects.
  const editor = origin ? pieceEditors?.find(origin.canvas) : undefined;
  if (editor && editor.canvas.getObjects().includes(edited)) {
    markTextEdit("live");
    edited.set("text", value);
    edited.dirty = true;
    edited.setCoords();
    commit(editor);
    return;
  }
  const viewport = origin ? pageViewports.get(origin.page) : undefined;
  const object = origin?.json.objects[origin.index] as { text?: unknown } | undefined;
  if (!origin || !viewport || !object) {
    markTextEdit("lost");
    notices.show(TEXT_EDIT_LOST);
    return;
  }
  // The editor was removed or reloaded meanwhile: the change goes into the page's marks as they were when the dialog
  // opened.
  markTextEdit("recorded");
  object.text = value;
  if (origin.json.objects.length > 0) {
    markupPages.set(origin.page, {
      rect: null,
      payload: payloadFromCanvas(origin.json, origin.scene.width, origin.scene.height, viewport),
    });
  }
  void pieceEditors?.reloadPage(origin.page);
  scheduleSave(origin.page);
}

/** Hook for tests: how the last Ok of the text dialog for a text took its change (`data-text-edit`). */
function markTextEdit(path: "live" | "recorded" | "lost"): void {
  const wrapper = document.getElementById("sheetViewerWrapper");
  if (wrapper) wrapper.dataset.textEdit = path;
}

/** The editor of the text being edited and its page's marks at this moment (`existingTextOrigin`). */
function textOrigin(canvas: fabric.Canvas, object: fabric.FabricObject): typeof existingTextOrigin {
  const editor = pieceEditors?.find(canvas);
  const index = canvas.getObjects().indexOf(object);
  if (!editor || index < 0) return undefined;
  return { canvas, page: editor.box.page, scene: { ...editor.box.scene }, json: editCanvasJson(canvas), index };
}

function onTextCancel(): void {
  existingText = undefined;
  existingTextOrigin = undefined;
  textDialog.value = false;
  text.value = "";
}

/** A piece editor's JSON as saved (the custom `__isText` flag included). */
const editCanvasJson = (canvas: fabric.Canvas) => canvas.toObject(["__isText"]) as { objects: unknown[] };

/**
 * Shows `layout`: each piece is a page wrapper (the page canvas) placed so that its part `srcTop`–`srcBottom`
 * lies at `screenTop`, cut there with a clip-path; the first piece of a page is the page's own wrapper, every
 * further one a copy (`drawImage` of the page canvas). Wrappers not on screen stay laid out but hidden. The newly
 * shown part (above the strip) lies above the rest. Each piece's marks are on its editor, placed the same way.
 */
function applyLayout(): void {
  const $wrapper = document.getElementById(sheetViewerWrapperId);
  if (!$wrapper) return;
  const { pieces, stripAt } = layout.value;
  const sources = new Map<number, HTMLDivElement>();
  $wrapper
    .querySelectorAll<HTMLDivElement>("div.pageWrapper[data-page-wrapper]")
    .forEach((element) => sources.set(Number(element.dataset.pageWrapper), element));
  const copies = $wrapper.querySelector<HTMLDivElement>(".pageCopies");
  copies?.replaceChildren();
  const shown = new Set<HTMLDivElement>();
  pieces.forEach((piece, index) => {
    const source = sources.get(piece.page);
    if (!source) return;
    let element = source;
    if (shown.has(source)) {
      if (!copies) return;
      element = copyOfPage(source, piece.page);
      copies.appendChild(element);
    }
    shown.add(element);
    placePiece(element, piece, index, stripAt);
  });
  for (const source of sources.values()) {
    if (shown.has(source)) continue;
    source.style.visibility = "hidden";
    delete source.dataset.piece;
    delete source.dataset.pieceSrc;
    delete source.dataset.pieceScreen;
  }
  // Turning keeps the zoom; a band of another width (a page of another size on screen) keeps the screen covered.
  const clamped = clampView(sheetView.value, sheetScreen());
  if (!sameView(clamped, sheetView.value)) sheetView.value = clamped;
  placeRollLayers();
  void showEditors();
  schedulePrepare();
}

const sameView = (a: ZoomView, b: ZoomView) => a.zoom === b.zoom && a.x === b.x && a.y === b.y;
const pieceSize = (page: number): Size => ({ width: displayedWidth(page), height: displayedHeight(page) });

/**
 * An editor for every piece on screen of a page with a picture (none for the others), placed at the sheet's view, and
 * zoomed the sharp page under each; resolves once loaded.
 */
function showEditors(): Promise<void> {
  if (!pieceEditors) return Promise.resolve();
  const boxes = pieceBoxes(layout.value, pieceSize, layoutWidth.value);
  // Places the editors at once; only new or changed marks are loaded.
  const shown = pieceEditors.show(boxes, sheetView.value, sheetScreen());
  // New editors (and those shown again) draw with the pen as it is now.
  applyPenToEditors();
  syncSharpPages();
  updateSelectionHooks();
  return shown;
}

/**
 * Whether the sheet can be zoomed now: every piece on screen shows a page drawn in this render run (its sharp page can
 * be rendered).
 */
function canZoom(): boolean {
  const { pieces } = layout.value;
  return (
    pieces.length > 0 &&
    pieces.every((piece) => pageDrawnRuns[piece.page] === renderRun && pdfPages.has(piece.page))
  );
}

/**
 * Shows the sheet at `requested` (clamped so the screen band stays covered): the roll and its strip, seams and white
 * past the end at once by a CSS transform, the marks through their editors' view, and a sharp page under every piece.
 * No zoom before the pages on screen are drawn; back to the whole page always works.
 */
function applySheetView(requested: ZoomView): void {
  const next = viewToApply(sheetView.value, requested, sheetScreen(), canZoom());
  if (!next) return;
  sheetView.value = next;
  store.zoomed = isZoomed(next);
  placeRollLayers();
  void showEditors();
}

// The app bar's „ganze Seite“.
watch(
  () => store.zoomResetRequests,
  () => applySheetView(FIT_VIEW),
);

/**
 * The roll and its overlay (strip, seams, white past the end) zoomed by the sheet's view, cut to the screen band: the
 * transform maps the band's point p to bandLeft + view.zoom * p + (view.x, view.y). Zoomed, the sheet hides what lies
 * beyond it and takes every touch (no browser panning beside the band).
 */
function placeRollLayers(): void {
  const $wrapper = document.getElementById(sheetViewerWrapperId);
  if (!$wrapper) return;
  const view = sheetView.value;
  const zoomed = isZoomed(view);
  $wrapper.classList.toggle("sheetZoomed", zoomed);
  const left = bandLeft();
  const { width, height } = sheetScreen();
  const { zoom: z, x, y } = view;
  for (const layer of $wrapper.querySelectorAll<HTMLElement>(":scope > .rollLayer, :scope > .rollOverlay")) {
    if (!zoomed) {
      layer.style.transform = "";
      layer.style.clipPath = "";
      continue;
    }
    layer.style.transform = `matrix(${z}, 0, 0, ${z}, ${left * (1 - z) + x}, ${y})`;
    // In the layer's own coordinates (the clip is transformed with it): what lands on the screen band.
    const cut = { left: left - x / z, top: -y / z, right: left + (width - x) / z, bottom: (height - y) / z };
    const insets = [cut.top, layer.clientWidth - cut.right, layer.clientHeight - cut.bottom, cut.left];
    layer.style.clipPath = `inset(${insets.map((v) => v + "px").join(" ")})`;
  }
}

/** Where a piece editor's sharp page lies and what it shows: a new one is made when this changes. */
function sharpKey(editor: PieceEditor): string {
  const { box, canvas } = editor;
  const d = box.displayed;
  const placed = [box.page, box.left, box.screenTop - box.srcTop, d.width, d.height, canvas.width, canvas.height];
  return [...placed, pageDrawnRuns[box.page]].join(",");
}

/**
 * Zoomed, every piece editor shown has a sharp page below its marks (`createZoomPageRenderer` with `place`), shown at
 * the sheet's view; one of a piece no longer shown, or placed anew, goes with it. Not zoomed: none.
 */
function syncSharpPages(): void {
  const view = sheetView.value;
  const editors = isZoomed(view) && pieceEditors ? pieceEditors.editors() : [];
  const wanted = new Map(editors.map((editor) => [editor, sharpKey(editor)]));
  for (const [editor, sharp] of sharpPages) {
    if (wanted.get(editor) === sharp.key) continue;
    sharp.renderer.dispose();
    sharpPages.delete(editor);
  }
  for (const [editor, key] of wanted) {
    let sharp = sharpPages.get(editor);
    if (!sharp) {
      const renderer = createSharpPage(editor);
      if (!renderer) continue;
      sharp = { renderer, key, shown: null };
      sharpPages.set(editor, sharp);
    }
    if (sharp.shown !== view) {
      sharp.shown = view;
      sharp.renderer.show(view);
    }
  }
}

function createSharpPage(editor: PieceEditor): ZoomPageRenderer | null {
  const { box, canvas } = editor;
  const page = pdfPages.get(box.page);
  const pageCanvas = document.querySelector<HTMLCanvasElement>(
    `#${sheetViewerWrapperId} > .rollLayer canvas[data-page="${box.page}"]`,
  );
  if (!page || !pageCanvas) return null;
  return createZoomPageRenderer({
    editContainer: canvas.wrapperEl,
    pageCanvas,
    canvasSize: { width: canvas.width, height: canvas.height },
    page,
    optionalContentConfig,
    devicePixelRatio: window.devicePixelRatio,
    place: { offsetX: box.left, offsetY: box.screenTop - box.srcTop, displayed: box.displayed },
  });
}

function disposeSharpPages(): void {
  for (const sharp of sharpPages.values()) sharp.renderer.dispose();
  sharpPages.clear();
}

/** The idle callback that prepares the editors of the next and the previous mark, while one waits. */
let prepareHandle: number | null = null;

/** Once the app is idle: the pieces of the next and the previous mark get their editors, hidden (`prepare`). */
function schedulePrepare(): void {
  if (prepareHandle !== null) return;
  prepareHandle = window.requestIdleCallback(
    () => {
      prepareHandle = null;
      prepareNeighbours();
    },
    { timeout: 500 },
  );
}

/**
 * Turning shows the marks without a delay (at a concert, by the pedal): the pieces of the next and the previous mark
 * have their editors loaded before. Only at the real page sizes (not during a render run).
 */
function prepareNeighbours(): void {
  const $wrapper = document.getElementById(sheetViewerWrapperId);
  const r = roll.value;
  if (unmounted || !pieceEditors || !$wrapper || !sizesComplete.value || !(r.screenHeight > 0)) return;
  const at = shownIndex.value;
  // At the sheet's view: turning zoomed only places them as well.
  const boxes = [nextIndex(r, at), prevIndex(r, at)]
    .filter((index) => index !== at)
    .flatMap((index) => {
      const next = screenLayout(r, index);
      return pieceBoxes(next, pieceSize, Math.max(0, ...next.pieces.map((piece) => displayedWidth(piece.page))));
    });
  void pieceEditors.prepare(boxes, sheetView.value, sheetScreen());
}

const oneDecimal = (value: number) => String(Math.round(value * 10) / 10);

function placePiece(element: HTMLDivElement, piece: ScreenPiece, index: number, stripAt: number | null): void {
  const height = displayedHeight(piece.page);
  element.style.top = piece.screenTop - piece.srcTop + "px";
  element.style.width = displayedWidth(piece.page) + "px";
  element.style.height = height + "px";
  element.style.clipPath = `inset(${piece.srcTop}px 0px ${height - piece.srcBottom}px 0px)`;
  element.style.zIndex = stripAt !== null && piece.screenTop < stripAt ? "3" : "1";
  element.style.visibility = "visible";
  // Not drawn yet: white until it is.
  element.classList.toggle("pageBlank", !pageSizes[piece.page]);
  element.dataset.piece = String(index);
  element.dataset.pieceSrc = `${oneDecimal(piece.srcTop)},${oneDecimal(piece.srcBottom)}`;
  element.dataset.pieceScreen = oneDecimal(piece.screenTop);
}

/** A wrapper with a picture of the page canvas as drawn now (the piece's marks are on its own editor). */
function copyOfPage(source: HTMLDivElement, page: number): HTMLDivElement {
  const copy = document.createElement("div");
  copy.className = "pageWrapper pageCopy";
  copy.dataset.copyOf = String(page);
  const canvas = source.querySelector<HTMLCanvasElement>(":scope > canvas");
  if (canvas) {
    const picture = document.createElement("canvas");
    picture.width = canvas.width;
    picture.height = canvas.height;
    picture.style.width = canvas.style.width;
    picture.style.height = canvas.style.height;
    if (canvas.width > 0 && canvas.height > 0) picture.getContext("2d")?.drawImage(canvas, 0, 0);
    copy.appendChild(picture);
  }
  return copy;
}

/**
 * Draws the pages one after another from page 1, each with the marks of its pieces on screen; a page is shown
 * once it is done. A newer run (resize) or leaving the sheet stops it before the next page.
 */
async function renderPdf(): Promise<void> {
  if (!pdf || unmounted) {
    return;
  }
  const run = ++renderRun;
  sizesComplete.value = false;
  pageNumbers.value = pdf.numPages || 0;
  const $wrapper = document.getElementById(sheetViewerWrapperId) as HTMLDivElement | null;
  $wrapper?.removeAttribute("data-sheet-loaded");
  $wrapper?.querySelectorAll("canvas[data-rendered]").forEach((canvas) => canvas.removeAttribute("data-rendered"));
  store.sheetLoading = { loaded: 0, total: pageNumbers.value, checking: store.sheetLoading?.checking ?? false };

  // The canvases of the pages exist after the next render; the page step of an older run ends first (it
  // draws on the same canvases and may still show the marks of its page). The editors of earlier runs stay until
  // their page is drawn again (`drawPage`): until then they match the page picture still shown.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await pageStep;
  if (unmounted || run !== renderRun || !$wrapper) return;
  for (let i = 1; i <= pageNumbers.value; i++) {
    if (unmounted || run !== renderRun) return;
    pageStep = drawPage(i, $wrapper, run);
    await pageStep;
  }
  if (unmounted || run !== renderRun) return;
  // Every page has its real size now: whether the stored order keeps the gap rule is decided at these sizes.
  sizesComplete.value = true;
  changeOrder(() => {
    storedOrderGaps.value = breaksGaps();
  });
  applyLayout();
}

/**
 * One page of render run `run`: the page and the marks of its pieces on screen; then it counts as done (copies
 * follow).
 */
async function drawPage(pageNumber: number, $wrapper: HTMLDivElement, run: number): Promise<void> {
  const $canvas = $wrapper.querySelector<HTMLCanvasElement>(`canvas[data-page="${pageNumber}"]`);
  try {
    if ($canvas) await renderPage(pageNumber, $canvas, $wrapper);
    if (unmounted || run !== renderRun) return;
    if ($canvas) {
      // Its pieces on screen get their editors: new ones at a new size, the ones kept are loaded again.
      pagesWithPicture.add(pageNumber);
      const reload = pieceEditors?.reloadPage(pageNumber);
      await Promise.all([showEditors(), reload]);
    }
  } catch (e: unknown) {
    console.warn(`Could not draw page ${pageNumber}`, e);
  }
  if (unmounted || run !== renderRun) return;
  $canvas?.setAttribute("data-rendered", "");
  pageDrawnRuns[pageNumber] = run;
  if (store.sheetLoading) store.sheetLoading.loaded++;
  applyLayout();
}


async function renderPage(
  pageNumber: number,
  $canvas: HTMLCanvasElement,
  $wrapper: HTMLDivElement
): Promise<any> {
  if (!pdf) {
    return;
  }
  const scaling = 4;
  const page = await pdf.getPage(pageNumber);
  pdfPages.set(pageNumber, page);
  const scale1ViewPort = page.getViewport({
    scale: 1,
  });

  let scale = $wrapper.clientHeight / scale1ViewPort.height;

  let windowViewport = page.getViewport({ scale });

  if (windowViewport.width > $wrapper.clientWidth) {
    scale = $wrapper.clientWidth / scale1ViewPort.width;
    windowViewport = page.getViewport({ scale });
  }
  const viewport = scale1ViewPort;
  pageViewports.set(pageNumber, scale1ViewPort);

  // Prepare canvas using PDF page dimensions

  $canvas.height = viewport.height * scaling;
  $canvas.width = viewport.width * scaling;
  $canvas.style.height = windowViewport.height + "px";
  $canvas.style.width = windowViewport.width + "px";

  pageSizes[pageNumber] = {
    width: windowViewport.width,
    height: windowViewport.height,
  };

  // Render PDF page into canvas context
  const canvasContext = $canvas.getContext("2d");
  if (!canvasContext) return;
  canvasContext?.scale(scaling, scaling);
  const renderContext = {
    canvas: $canvas,
    canvasContext,
    viewport,
    background: "#ffffff",
    // Hides our stamps (spec section 4); other annotations are rendered as before.
    optionalContentConfigPromise: optionalContentConfig ? Promise.resolve(optionalContentConfig) : undefined,
  };

  await page.render(renderContext).promise;
}

</script>

<style lang="less">
.splitIndicator {
  pointer-events: none;
  position: absolute;
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  align-content: center;
  transform: translateX(-50%);
  left: 50%;
  top: 0;
  z-index: 99;

  >div {
    width: 10px;
    transform: translateY(2px);
    height: 5px;
    background-color: red;
  }

}

@font-face {
  font-family: notoIcons;
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(../assets/musicIcons/NotoMusic-Regular.ttf?some=true) format("truetype");
}

.music-icon {
  width: 25px;
  height: 40px;
  padding: 16px;
  box-sizing: content-box;
  border: 1px solid;
  font-size: 24px;
  line-height: 24px;
  position: relative;

  &:before {
    font-family: notoIcons;
    font-style: normal;
    font-weight: 400;
    content: attr(data-icon-code);
  }

  &:not(:last-child) {
    margin-right: 16px;
  }
}

.mdi-icon {
  width: 25px;
  height: 40px;
  padding: 16px;
  box-sizing: content-box;
  border: 1px solid;
  font-size: 24px;
  line-height: 24px;
  position: relative;

  &:before {
    font-style: normal;
    font-weight: 400;
    content: attr(data-icon-code);
  }

  &:not(:last-child) {
    margin-right: 16px;
  }
}

.note {
  font-size: 13px;
}

.music-icons-wrapper {
  padding-left: 16px;
  display: flex;
  flex-wrap: wrap;
}

.canvasWrapper {
  height: 100%;
  position: relative;
  background: black;
}

// The roll: zoomed by a CSS transform of its own (placeRollLayers). It takes every touch (two fingers zoom also beside
// the pages, the browser never pans).
.rollLayer {
  transform-origin: 0 0;
  touch-action: none;
}

// Strip, seams and the white past the roll end, above the marks (and the sharp pages of a zoom), zoomed like the roll.
.rollOverlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
  transform-origin: 0 0;
}

// Zoomed, nothing of the roll reaches beyond the sheet, and a touch beside the screen band zooms as well.
#sheetViewerWrapper.sheetZoomed {
  overflow: hidden;
  touch-action: none;
}

.pageCanvas {
  &.pageVisible {
    display: block;
  }

  background: transparent;
  position: absolute;
  transform: translateX(-50%);
  left: 50%;
  right: 0;
  top: 0;
  bottom: 0;
  display: none;
}

.pageWrapper {
  position: absolute;
  left: 50%;
  top: 0;
  transform: translateX(-50%);
  visibility: hidden;

  &.pageBlank {
    background: white;
  }

  // The page canvas fills the wrapper; the wrapper is placed and cut.
  >canvas {
    position: absolute;
    left: 0;
    top: 0;
    transform: none;
    display: block;
  }
}

// The marks of the pieces on screen, placed and cut like the page wrappers: above every page (z-index 1 and 3),
// below the strip, the white past the roll end, the seams and the red marks.
.pieceEditors {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
}

// The editors take the input on their pieces (`sheetInput`): taps turn there as well; the browser neither scrolls nor
// zooms under a finger.
.pieceEditor {
  position: absolute;
  left: 50%;
  top: 0;
  transform: translateX(-50%);
  pointer-events: auto;
  touch-action: none;

  // fabric's container fills the editor's box (the page's); a sharp page of a zoom lies right before it.
  >.canvas-container {
    left: 0;
    transform: none;
    z-index: auto;
  }

  // The lower canvas is a `.pageCanvas` (for the tests); it lies where the markup overlay lay in the page wrapper.
  canvas {
    left: 0;
    top: 0;
    transform: none;
    display: block;
  }
}

// The picture of a selection dragged off its piece: above everything, the finger's input goes on below it.
.dragGhost {
  position: absolute;
  pointer-events: none;
  z-index: 100;
}

// The rectangle a drag after a long press on empty paper draws to select the marks it touches (inside that piece).
.selectionBand {
  position: absolute;
  pointer-events: none;
  border: 1px dashed #1565c0;
  background: rgba(21, 101, 192, 0.12);
  z-index: 8;
}

.rollStrip,
.rollSeam,
.rollEnd {
  pointer-events: none;
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
}

.rollStrip {
  height: 5px;
  background: black;
  z-index: 5;
}

// Past the roll end the screen stays empty (white), in the new part like the pieces shown there.
.rollEnd {
  background: white;
  z-index: 6;
}

.rollSeam {
  height: 1px;
  background: rgba(0, 0, 0, 0.35);
  z-index: 7;
}
</style>
