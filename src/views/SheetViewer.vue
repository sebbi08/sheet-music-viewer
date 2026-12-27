<template>
  <div id="sheetViewerWrapper" class="canvasWrapper" :data-roll-mark="shownIndex" :data-current-page="currentPageShown"
    :data-sheet-zoom="sheetView.zoom" :data-sheet-view="`${sheetView.zoom},${sheetView.x},${sheetView.y}`">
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
    <!-- The marks: one fabric canvas per piece on screen, filled by PieceEditors only (hidden while the pen mode edits). -->
    <div ref="editorLayer" v-show="!editMode" class="pieceEditors"></div>
    <!-- Above the marks and the sharp pages of a zoom: the strip, the seams and the white past the roll end. -->
    <div class="rollOverlay">
      <div v-if="layout.stripAt !== null" class="rollStrip" :style="getStripStyle(layout.stripAt)"></div>
      <div v-for="(seam, index) in layout.seams" :key="index" class="rollSeam" :style="getSeamStyle(seam)"></div>
      <div v-for="(blank, index) in rollEndBlanks" :key="index" class="rollEnd" :style="getRollEndStyle(blank)"></div>
    </div>

    <div v-if="editMode" class="fabContainer" :class="buttonGroupLeft ? 'fabButtonsLeft' : ''" absolute bottom right>
      <v-btn color="blue darken-2" dark @click="toggleDrawingAndInteractiveMode"
        :icon="editState.interactiveMode ? 'mdi-hand-back-right-outline' : 'mdi-pencil'"></v-btn>
      <v-btn v-if="editState.drawingMode" color="green darken-1" dark small @click="togglePencilAndMarkerMode"
        :icon="editState.pencilMode ? 'mdi-pencil' : 'mdi-marker'">
      </v-btn>


      <v-speed-dial v-if="editState.drawingMode" location="left center" transition="slide-x-reverse-transition">
        <template v-slot:activator="{ props: activatorProps }">
          <v-btn v-bind="activatorProps" :class="getCurrentBrushClass()" color="green" small dark
            icon="mdi-square-rounded">
          </v-btn>
        </template>
        <v-btn key="1" color="grey" dark small @click="setRedColor" icon="mdi-square-rounded" class="square-red">
        </v-btn>
        <v-btn key="2" color="grey" dark small @click="setGreenColor" icon="mdi-square-rounded" class="square-green">
        </v-btn>
        <v-btn key="3" color="grey" dark small @click="setBlueColor" icon="mdi-square-rounded" class="square-blue">
        </v-btn>
        <v-btn key="4" color="grey" dark small @click="setBlackColor" icon="mdi-square-rounded" class="square-black">
        </v-btn>
        <v-btn key="5" v-if="editState.pencilMode" color="grey" dark small @click="setWhiteColor"
          icon="mdi-square-rounded" class="square-white">
        </v-btn>
      </v-speed-dial>



      <v-speed-dial v-if="editState.pencilMode && editState.drawingMode" location="left center"
        transition="slide-x-reverse-transition">
        <template v-slot:activator="{ props: activatorProps }">
          <v-btn v-bind="activatorProps" color="green" small dark icon="mdi-circle"
            :class="getCurrentBrushClass() + ' draw-size-' + editState.thickness">
          </v-btn>
        </template>
        <v-btn v-for="size in PEN_SIZES" :key="size" icon="mdi-circle" color="grey lighten-1" dark small
          @click="setThickness(size)" :class="getCurrentBrushClass() + ' draw-size-' + size">
        </v-btn>
      </v-speed-dial>

      <v-btn color="green" dark small @click="openMusicIconPopover" icon="mdi-music">
      </v-btn>
      <v-btn color="green" dark small @click="textDialog = !textDialog" icon="mdi-format-text">
      </v-btn>
      <v-btn v-if="isZoomed(zoomView)" data-testid="zoom-fit" color="blue darken-2" dark
        icon="mdi-fit-to-page-outline" @click="resetZoom"></v-btn>
    </div>
    <!--  Mode Selection  -->


    <v-dialog v-model="musicSymbolDialog" max-width="466px">
      <v-card>
        <v-card-title>
          <span>Add Symbol</span>
        </v-card-title>
        <div class="music-icons-wrapper">
          <div v-for="icon in allMusicIcons" v-bind:key="icon.name" :class="'icon-' + icon.name"
            :data-icon-code="icon.code" class="music-icon" @click="addMusicIcon(icon)" />

          <div v-for="icon in allMdiIcons" v-bind:key="icon.name" :class="'icon-' + icon.name"
            :data-icon-code="icon.code" class="mdi mdi-icon" @click="addMdiIcon(icon)" />

          <img v-for="icon in allMusicSVGs" v-bind:key="icon.name" :alt="icon.name" class="music-icon"
            v-bind:src="getImgUrl(icon.file)" @click="addMusicSvg(icon)" />

          <div v-for="icon in allNOTES" v-bind:key="icon.name" :class="'icon-' + icon.name" :data-icon-code="icon.code"
            class="music-icon note" @click="addMusicIcon(icon)" />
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
          <v-btn color="primary" text @click="addTextToCanvas">
            Ok
          </v-btn>
          <v-btn color="primary" text @click="textDialog = false">
            Cancel
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <WriteBlockDialog v-model="writeBlockDialog" :file-name="sheetFileName" :block="writeBlock" />

    <PlayOrderEditor v-if="overview" :page-count="pageNumbers" :page-layers="pageLayers" :drawn-runs="pageDrawnRuns"
      :page-height="displayedHeight" :screen-height="screenHeight" :initial="overview.initial" :default-order="defaultOrder"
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
  BRUSH_COLORS,
  type Icon,
  MDI_ICONS,
  MUSIC_ICONS,
  MUSIC_SVG,
  type Svg,
} from "../Enums";
import PlayOrderEditor from "../components/PlayOrderEditor.vue";
import WriteBlockDialog from "../components/WriteBlockDialog.vue";
import {
  disableObjectCaching,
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
  toViewportTransform,
  viewCenter,
  viewForWheel,
  viewToApply,
  type ZoomView,
} from "../markup/editZoom";
import { attachEditTouchInput } from "../markup/editTouchInput";
import { tightenIconBounds } from "../markup/iconBounds";
import { isWhiteout, whiteoutFirst, whiteoutIndex } from "../markup/whiteout";
import { type PieceEditor, PieceEditors } from "../markup/pieceEditors";
import { blankBands, type PieceBox, pieceAt, pieceBoxes, sceneSize } from "../markup/pieceGeometry";
import { attachSheetInput, hitsObject, type SheetInput } from "../markup/sheetInput";
import { displayTransform, payloadFromCanvas, rotatePayload, transformFabricJson } from "../markup/fabricTransform";
import { loadMarkupFonts } from "../markup/renderPng";
import { writeBlockText } from "../markup/writeBlockTexts";
import { createZoomPageRenderer, type ZoomPageRenderer } from "../markup/zoomPageRenderer";
import { type LoadMarkupResult, type MarkupPayload, type Rect, type WriteBlock } from "../models/markup";
import { MUSIC_FONT_FAMILY, OCG_NAME } from "../models/markupConstants";
import { type EditState } from "../models/types";
import { type PageDividers } from "../pageDivider";
import {
  buildRoll,
  currentPageMarker,
  defaultPlayOrder,
  editTarget,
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
  ring,
  type Roll,
  type RollPoint,
  rollPointAt,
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
const PAGE_LOAD_FAILED =
  "Die Markierungen dieser Seite konnten nicht geladen werden. Änderungen an dieser Seite werden nicht gespeichert.";




const allMusicIcons = ref(MUSIC_ICONS.ALL_ICONS);
const allMusicSVGs = ref(MUSIC_SVG.ALL_SGVS);
const allNOTES = ref(MUSIC_ICONS.NOTES);
const allMdiIcons = ref(MDI_ICONS.ALL_ICONS);
const pageNumbers = ref(0);
const currentPage = ref(1);
let editFabric: fabric.Canvas | undefined;
const sheetViewerWrapperId = "sheetViewerWrapper";
const editCanvasId = "";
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
/**
 * While the pencil is on: the page edited (shown whole from the top), where it begins on the roll entered
 * (`position`, `roll`) and as a roll point, to come back to the mark at that page part afterwards: at `position`
 * while the roll is the same, through the point after it changed (e.g. a resize). null outside edit mode.
 */
const editing = shallowRef<{ page: number; point: RollPoint; position: number; roll: Roll } | null>(null);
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
/** The edit canvas finished loading the page's markup; before that, leaving edit mode saves nothing. */
let editLoaded = false;
/** fabric JSON of the edit canvas right after loading: leaving edit mode without changes saves nothing. */
let editSnapshot: string | null = null;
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
/** Input on the editors (selecting, moving, turning by a tap); detached while the old pen mode edits. */
let sheetInput: SheetInput | undefined;
/** The editor whose canvas holds the selection (fabric's active object there): a selection is on one piece only. */
let selectedEditor: PieceEditor | null = null;
/** A long press on empty paper of this editor selected nothing: a drag from there draws a selection rectangle. */
let bandStart: { editor: PieceEditor; at: Point } | null = null;
/** The drag running: the selection moved (from where it was) or the selection rectangle drawn. */
let drag:
  | { kind: "move"; editor: PieceEditor; object: fabric.FabricObject; origin: { left: number; top: number }; start: Point }
  | { kind: "band"; editor: PieceEditor; start: Point; end: Point; element: HTMLDivElement }
  | null = null;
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
/**
 * What the screen shows: the roll at the mark, or while editing the edited page whole from the top with the red
 * marks of that page's own state (the next mark after its start; none on the last page), as before the roll.
 */
const layout = computed<ScreenLayout>(() => {
  const edited = editing.value;
  if (edited) {
    const piece = { page: edited.page, step: edited.point.step, srcTop: 0, srcBottom: displayedHeight(edited.page), screenTop: 0 };
    const pageStart = indexAtOrBefore(roll.value, editedPosition(edited));
    const nextMarkAt = roll.value.screenHeight > 0 ? screenLayout(roll.value, pageStart).nextMarkAt : null;
    return { pieces: [piece], stripAt: null, nextMarkAt, seams: [] };
  }
  return roll.value.screenHeight > 0 ? screenLayout(roll.value, shownIndex.value) : EMPTY_LAYOUT;
});
/**
 * Where the window shown goes past the roll end: the screen places of [L, a + H) on the ring (two ranges when they
 * wrap round), white as the spec says. None while editing, and none on the last page of a default roll (a + H = L).
 */
const rollEndBlanks = computed<{ top: number; height: number }[]>(() => {
  const r = roll.value;
  const H = r.screenHeight;
  if (editing.value || !(H > 0)) return [];
  const past = (r.marks[shownIndex.value] ?? 0) + H - r.length;
  // Closer than half a pixel is float noise of an exact end.
  if (past <= 0.5) return [];
  const top = ring(r.length, H);
  return top + past > H ? [{ top, height: H - top }, { top: 0, height: top + past - H }] : [{ top, height: past }];
});
/** `p` at the start of a page, `p + 0.5` inside it (`data-current-page`); the edited page while editing. */
const currentPageShown = computed(() => editing.value?.page ?? currentPageMarker(roll.value, shownIndex.value));
/** Width of the widest page on screen: the strip, the seams and the red marks span it. */
const layoutWidth = computed(() => Math.max(0, ...layout.value.pieces.map((piece) => displayedWidth(piece.page))));
/**
 * The sheet's zoom (spec 2026-12-28-always-on-editing, „Zoom“): a view over the screen band (`sheetScreen`, the widest
 * page on screen, centred in the sheet); FIT_VIEW is the whole page. Turning keeps it; a resize, „ganze Seite“, the
 * overview and the pen mode reset it.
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
const editState = ref<EditState>({
  thickness: 0,
  drawingMode: false,
  interactiveMode: false,
  color: { r: 0, g: 0, b: 0 },
  pencilMode: false,
});
const textDialog = ref(false);
const text = ref("");
const buttonGroupLeft = ref(false);
let pdf: pdfJs.PDFDocumentProxy;
let existingText: fabric.FabricObject | undefined;
/** Zoom of the edit canvas (spec 2026-11-23-edit-zoom); FIT_VIEW = the whole page. */
const zoomView = ref<ZoomView>(FIT_VIEW);
/** The sharp page picture under the zoomed edit canvas; only while editing. */
let zoomRenderer: ZoomPageRenderer | undefined;
/** Disconnects two-finger zooming from the edit canvas; only while editing. */
let detachEditTouch: (() => void) | undefined;



const store = useStore();
const notices = useNotices();
const markupSaves = useMarkupSaves();
const favorites = useFavorites();
const { editMode, playOrderMode } = storeToRefs(store);
const debouncedResize = _.debounce(onResize, 500);






onMounted(async () => {
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("click", onClick);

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
  store.markupEditDisabled = false;
  // The heart stays off until this sheet's mark is loaded.
  favorites.current = null;
  // Closing the window queues every change first: a gesture running ends (a drag goes back), then the changes waiting
  // for the autosave and those of an open edit canvas.
  markupSaves.setEditCapture(() => {
    sheetInput?.abort();
    saveDrawnData();
    flushSaves();
  });

  // The pencil waits for every page, for the check whether markup can be saved and for the sheet settings (app bar).
  store.sheetLoading = { loaded: 0, total: 0, checking: true };
  store.sheetSettingsLoading = true;
  currentPage.value = 1;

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
    store.markupEditDisabled = true;
    store.editMode = false;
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
    store.markupEditDisabled = true;
    store.editMode = false;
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
  // No further page is drawn, and a check still running is not looked at any more.
  renderRun++;
  store.sheetLoading = null;
  store.sheetSettingsLoading = false;
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("click", onClick);
  window.removeEventListener("resize", debouncedResize);
  // A resize just before leaving would otherwise still reset the zoom and load a page picture.
  debouncedResize.cancel();
  // Leaving the sheet while editing: the edit canvas is not removed, but its listeners on the document are.
  detachEditTouch?.();
  detachEditTouch = undefined;
  zoomRenderer?.dispose();
  zoomRenderer = undefined;
  if (prepareHandle !== null) window.cancelIdleCallback(prepareHandle);
  prepareHandle = null;
  // A gesture running ends first (a drag goes back), then the changes waiting for the autosave are queued.
  sheetInput?.detach();
  sheetInput = undefined;
  flushSaves();
  disposeSharpPages();
  store.zoomed = false;
  pieceEditors?.dispose();
  pieceEditors = undefined;
  // Unsaved changes stay in the markupSaves store and are retried there; an open edit canvas is queued.
  saveDrawnData();
  markupSaves.setEditCapture(null);
  store.markupEditDisabled = false;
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
    store.markupEditDisabled = true;
    store.editMode = false;
    notices.show(LOAD_FAILED);
    setChecking(false);
    return;
  }
  if (unmounted) return;
  if (block) {
    store.markupEditDisabled = true;
    store.editMode = false;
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
 * While editing (the pencil waits for the settings, but a resize run can still flip the gap rule), the edited
 * page keeps its roll position: its point is taken again from the new roll, whose steps may differ, so the exit
 * mark and the red marks follow the position, not a step index of the old order.
 */
function changeOrder(apply: () => void): void {
  const before = roll.value;
  const position = before.marks[shownIndex.value] ?? 0;
  const edited = editing.value;
  const editedAt = edited ? editedPosition(edited) : null;
  apply();
  const after = roll.value;
  if (after === before) return;
  rollIndex.value = indexAtOrBefore(after, position);
  if (edited && editedAt !== null) {
    editing.value = { ...edited, position: editedAt, point: rollPointAt(after, editedAt), roll: after };
  }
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
 * The overview (spec 2026-12-27, „Gesamtübersicht“) opens with the order played. It does not open while editing,
 * nor when the settings could not be read or the stored order is of a newer app (the notice says why). Leaving the
 * mode (Abbrechen, the app bar's button or back arrow) discards it.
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
  const settings = sheetSettings.value;
  if (store.editMode || !store.playOrderModeAvailable || settings === null) {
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
  // The white pen below every other mark, also in markup saved before that rule (view and edit mode).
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
 * An object added to an edit canvas or a piece editor (loaded or new): drawn without cache, a symbol with a box around its glyph,
 * a white stroke below every other mark, and the controls.
 */
function prepareEditObject(canvas: fabric.Canvas, object: fabric.FabricObject): void {
  // Drawn directly: a cached object is limited in size and turns blurry when zoomed in.
  disableObjectCaching(object);
  // A symbol's box around its glyph instead of fabric's much larger text box; saved unchanged.
  tightenIconBounds(object);
  // A new stroke of the white pen (or a clone of one) goes below every other mark.
  if (isWhiteout(object)) canvas.moveObjectTo(object, whiteoutIndex(canvas.getObjects(), object));
  setDefaultPropsOnFabricObject(object, (event, transform) => {
    text.value = transform.target.get("text");
    textDialog.value = true;
    existingText = transform.target;
  });
}

/** Autosave: a page's changes are queued this long after its last finished change (spec „Speichern“). */
const AUTOSAVE_DELAY_MS = 2000;

/**
 * Marks may be selected and changed (spec „Wann Bearbeiten gesperrt ist“): every page drawn and the check returned
 * without a block, the sheet settings loaded, markup that can be saved; not in the overview, not in the pen mode.
 */
const editable = computed(
  () =>
    pageNumbers.value > 0 &&
    store.sheetLoading === null &&
    !store.sheetSettingsLoading &&
    !store.markupEditDisabled &&
    !store.playOrderMode &&
    !store.editMode,
);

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
    zoomable: () => !store.playOrderMode && !store.editMode,
    applyView: applySheetView,
    editable: () => editable.value,
    selection,
    onTap,
    onLongPress,
    onDragMove,
    onDragEnd,
    onDragCancel,
  });
}

function detachInput(): void {
  sheetInput?.detach();
  sheetInput = undefined;
  deselect();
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

/** A tap (or a slow one on empty paper): with a selection it only deselects, else it turns by the window half. */
function onTap(_at: Point, clientX: number): void {
  bandStart = null;
  if (store.editMode || store.playOrderMode) return;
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
  // Marks that could not be loaded are neither selected nor overwritten.
  if (!editorSnapshots.has(editor)) return false;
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
  if (drag.kind === "move") {
    const start = sceneAt(drag.editor, drag.start);
    const now = sceneAt(drag.editor, at);
    drag.object.set({ left: drag.origin.left + now.x - start.x, top: drag.origin.top + now.y - start.y });
    drag.object.setCoords();
    drag.editor.canvas.requestRenderAll();
    updateSelectionHooks();
  } else {
    drag.end = at;
    placeBand(drag.element, bandRect(drag.editor.box, drag.start, at));
  }
}

/** The drag of the selection (it follows the finger from `from`) or of a selection rectangle after a long press. */
function startDrag(from: Point): typeof drag {
  const selected = selection();
  const object = selected?.editor.canvas.getActiveObject();
  if (selected && object) {
    return { kind: "move", editor: selected.editor, object, origin: { left: object.left, top: object.top }, start: from };
  }
  const wrapper = document.getElementById(sheetViewerWrapperId);
  if (!bandStart || !wrapper) return null;
  const element = document.createElement("div");
  element.className = "selectionBand";
  wrapper.appendChild(element);
  return { kind: "band", editor: bandStart.editor, start: bandStart.at, end: bandStart.at, element };
}

function onDragEnd(): void {
  const done = drag;
  drag = null;
  bandStart = null;
  if (!done) return;
  if (done.kind === "move") {
    commit(done.editor);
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
  done.object.set(done.origin);
  done.object.setCoords();
  done.editor.canvas.requestRenderAll();
  updateSelectionHooks();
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
  const { canvas, box } = editor;
  const page = box.page;
  const viewport = pageViewports.get(page);
  const loaded = editorSnapshots.get(editor);
  if (!viewport || loaded === undefined) return;
  // A multi-selection holds its objects relative to itself; serialize them in canvas coordinates.
  const selected = canvas.getActiveObjects();
  if (selected.length > 0) canvas.discardActiveObject();
  const json = editCanvasJson(canvas);
  const kept = selected.filter((object) => canvas.getObjects().includes(object));
  if (kept.length > 0 && editor === selectedEditor) selectObjects(editor, kept);
  else canvas.requestRenderAll();
  updateSelectionHooks();
  const snapshot = JSON.stringify(json);
  if (snapshot === loaded) return;
  editorSnapshots.set(editor, snapshot);
  if (json.objects.length === 0) {
    markupPages.delete(page);
  } else {
    markupPages.set(page, { rect: null, payload: payloadFromCanvas(json, box.scene.width, box.scene.height, viewport) });
  }
  void pieceEditors?.reloadPage(page, editor);
  scheduleSave(page);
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
  // Nothing turns while editing or in the overview.
  if (store.editMode || store.playOrderMode) {
    return;
  }
  // The pedal sends the arrows. A gesture running ends (a drag goes back) and the selection goes, then it turns.
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
  sheetInput?.abort();
  deselect();
  if (event.key === "ArrowRight") {
    turnForward();
  } else {
    turnBack();
  }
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
  if (store.editMode || store.playOrderMode) {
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
  // The edit canvas goes back to the whole page, with a picture of the new page.
  resetZoom();
  zoomRenderer?.dispose();
  zoomRenderer = undefined;
  if (editFabric) startZoomRenderer(editFabric);
  renderPdf();
}

watch(editMode, async (editMode) => {
  // Not while the sheet is still loading, and not if its markup could not be loaded (it would be overwritten)
  // or cannot be saved into the PDF (the hint says why).
  if (
    editMode &&
    (pageNumbers.value === 0 || store.sheetLoading !== null || store.sheetSettingsLoading || store.markupEditDisabled ||
      store.playOrderMode)
  ) {
    store.editMode = false
    if (store.markupEditDisabled) notices.show(writeBlock.value ? writeBlockText(writeBlock.value) : LOAD_FAILED);
    return;
  }
  if (editMode) {
    // The editors of the pieces are hidden while the pen mode edits; their input waits and the sheet is not zoomed.
    detachInput();
    applySheetView(FIT_VIEW);
    // The page that begins at the screen top (in the first step of a turn the next page), shown whole.
    const target = editTarget(roll.value, shownIndex.value);
    currentPage.value = target.page;
    editing.value = {
      page: target.page,
      point: rollPointAt(roll.value, target.position),
      position: target.position,
      roll: roll.value,
    };
    // The editors of the pieces are hidden meanwhile (`.pieceEditors`).
    await createFabricCanvas();
  } else {
    if (editFabric) {
      saveDrawnData();
      removeFabricCanvas();
    }
    const edited = editing.value;
    if (edited) {
      // Back at the last mark at or before the start of the page edited.
      editing.value = null;
      rollIndex.value = indexAtOrBefore(roll.value, editedPosition(edited));
      // The page's marks may have changed; its editors show them again.
      await pieceEditors?.reloadPage(edited.page);
    }
    // The pen mode may have been entered again meanwhile.
    if (!store.editMode) attachInput();
  }
})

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

// The screen follows the layout: a press, a page drawn (its size), dividers arriving, the pencil.
watch(layout, () => applyLayout(), { flush: "post" });

function turnForward(): void {
  rollIndex.value = nextIndex(roll.value, shownIndex.value);
}

function turnBack(): void {
  rollIndex.value = prevIndex(roll.value, shownIndex.value);
}

/**
 * Where the edited page begins on the roll shown now: the entry position while the roll is the one entered (the
 * point's share is rounded to 3 decimals, which could land just before a mark), else found again from the point.
 */
function editedPosition(edited: { point: RollPoint; position: number; roll: Roll }): number {
  return edited.roll === roll.value ? edited.position : rollPositionOf(roll.value, edited.point);
}

/** The roll position of `point` in `r`: the visible part of its step at or after the share, else what follows. */
function rollPositionOf(r: Roll, point: RollPoint): number {
  const solid = r.segments.filter((seg) => seg.page !== 0);
  const seg = solid.find((s) => s.step === point.step && point.y <= s.to) ?? solid.find((s) => s.step > point.step);
  if (!seg) return r.length;
  const share = Math.max(0, point.y - seg.from) / (seg.to - seg.from);
  return seg.step === point.step ? seg.rollStart + share * (seg.rollEnd - seg.rollStart) : seg.rollStart;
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


// @Watch("pagesLoaded", { immediate: true })
// async enableEditModeDebug() {
//   if (this.pagesLoaded === this.pageNumbers && this.pageNumbers !== 0) {

//     await new Promise(resolve => setTimeout(resolve, 1000));
//     this.editMode = true;
//   }
// }


function setGreenColor(): void {
  setEditMode({
    color: BRUSH_COLORS.GREEN.getColor(),
  });
}

function setRedColor(): void {
  setEditMode({
    color: BRUSH_COLORS.RED.getColor(),
  });
}

function setBlueColor(): void {
  setEditMode({
    color: BRUSH_COLORS.BLUE.getColor(),
  });
}

function setBlackColor(): void {
  setEditMode({
    color: BRUSH_COLORS.BLACK.getColor(),
  });
}
function setWhiteColor(): void {
  setEditMode({
    color: BRUSH_COLORS.WHITE.getColor(),
  });
}

function togglePencilAndMarkerMode(): void {
  if (editState.value.pencilMode) {
    setMarkerMode();
  } else {
    setPencilMode();
  }
}

function setMarkerMode(): void {
  setEditMode({
    pencilMode: false,
    thickness: 20,
    color: BRUSH_COLORS.RED.getColor(),
  });
}

/** Widths of the pen (free hand drawing) in canvas px; the first, thinnest one is the default. */
const PEN_SIZES = [1, 6, 18] as const;

function setThickness(thickness: number): void {
  setEditMode({
    thickness,
  });
}

function setPencilMode(): void {
  setEditMode({
    pencilMode: true,
    thickness: PEN_SIZES[0],
    color: BRUSH_COLORS.BLACK.getColor(),
  });
}

function getCurrentBrushClass(): string {
  if (!editState.value.color) return "";
  if (BRUSH_COLORS.RED.equals(editState.value.color)) {
    return "square-red";
  }
  if (BRUSH_COLORS.BLUE.equals(editState.value.color)) {
    return "square-blue";
  }
  if (BRUSH_COLORS.GREEN.equals(editState.value.color)) {
    return "square-green";
  }
  if (BRUSH_COLORS.BLACK.equals(editState.value.color)) {
    return "square-black";
  }
  if (BRUSH_COLORS.WHITE.equals(editState.value.color)) {
    return "square-white";
  }
  return "";
}

// function addSquare(): void {
//   if (!this.editFabric) {
//     return;
//   }

//   let rect = new fabric.Rect({
//     fill: "rgba(255,0,0,0.25)",
//     width: 50,
//     height: 50,
//     left: (this.editFabric.width || 0) / 2,
//     top: (this.editFabric.height || 0) / 2,
//   });
//   this.editFabric.add(rect);
//   this.editFabric.setActiveObject(rect);
// }

// addBlackSquare(): void {
//   if (!this.editFabric) {
//     return;
//   }

//   let rect = new fabric.Rect({
//     fill: "rgba(0,0,0,1)",
//     width: 50,
//     height: 50,
//     left: (this.editFabric.width || 0) / 2,
//     top: (this.editFabric.height || 0) / 2,
//   });
//   this.editFabric.add(rect);
//   this.editFabric.setActiveObject(rect);
// }

function addTextToCanvas(): void {
  if (!editFabric) {
    // The edit control of a selected text on a piece: Ok changes that text.
    const editor = existingText ? pieceEditors?.editors().find((e) => e.canvas === existingText?.canvas) : undefined;
    if (editor && existingText) {
      existingText.set("text", text.value);
      existingText.dirty = true;
      existingText.setCoords();
      commit(editor);
    }
    textDialog.value = false;
    text.value = "";
    existingText = undefined;
    return;
  }
  if (!editState.value.interactiveMode) {
    startInteractiveMode();
  }

  if (existingText) {
    if (editFabric.getObjects().some(o => o === existingText)) {
      existingText.set("text", text.value)
      existingText.dirty = true;
      editFabric.requestRenderAll();

      textDialog.value = false;
      text.value = ""
      existingText = undefined;
      return;
    } else {

      textDialog.value = false;
      text.value = ""
      existingText = undefined
      return
    }

  }

  textDialog.value = false;

  const textbox = new fabric.FabricText(text.value, {
    width: 100,
    height: 20,
    fontSize: 16,
    selectable: true,
    __isText: true
  });

  text.value = ""
  editFabric.add(textbox);

  const center = viewCenter(zoomView.value, editCanvasSize());
  textbox.set({ left: center.x, top: center.y });
  editFabric.setActiveObject(textbox);
}

function addMdiIcon(icon: Icon) {
  addMusicIcon(icon, "Material Design Icons")
}

function addMusicIcon(icon: Icon, fontFamily = MUSIC_FONT_FAMILY): void {
  if (!editFabric) return;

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

  editFabric?.add(iconObject);
  const center = viewCenter(zoomView.value, editCanvasSize());
  iconObject.set({ left: center.x, top: center.y });
  if (!editState.value.interactiveMode) {
    startInteractiveMode();
  }
  editFabric.setActiveObject(iconObject);

  musicSymbolDialog.value = false;
}

function addMusicSvg(svg: Svg): void {
  if (!editFabric) return;
  const group: any[] = [];

  fabric.loadSVGFromURL(
    getImgUrl(svg.file),
    () => {
      const loadedObjects = new fabric.Group(group);
      const center = viewCenter(zoomView.value, editCanvasSize());

      loadedObjects.set({
        left: center.x,
        top: center.y,
        width: svg.width,
        height: svg.height,
        scaleX: svg.scaleX,
        scaleY: svg.scaleY,
      });

      editFabric?.add(loadedObjects);

      musicSymbolDialog.value = false;

      if (!editState.value.interactiveMode) {
        startInteractiveMode();
      }

      editFabric?.setActiveObject(loadedObjects);
      editFabric?.renderAll();
    }
    // function (item: any, object: any) {
    //   object.set("id", item.getAttribute("id"));
    //   group.push(object);
    // }
  );
}

function openMusicIconPopover(): void {
  musicSymbolDialog.value = true;
}


function toggleDrawingAndInteractiveMode(): void {
  if (!editFabric) return;
  if (editState.value.interactiveMode) {
    editFabric.discardActiveObject()
    editFabric.renderAll()
    startDrawingMode();
  } else {
    startInteractiveMode();
  }
}

function startDrawingMode(): void {
  if (!editFabric) {
    return;
  }

  setEditMode({
    interactiveMode: false,
    drawingMode: true,
  });
  setPencilMode();
}

function startInteractiveMode(): void {
  if (!editFabric) {
    return;
  }
  setEditMode({
    interactiveMode: true,
    drawingMode: false,
  });
}

/** Edit canvas JSON as saved (the custom `__isText` flag included). */
const editCanvasJson = (canvas: fabric.Canvas) => canvas.toObject(["__isText"]) as { objects: unknown[] };

/**
 * Queues the edit canvas of the current page for saving. Nothing happens before the canvas has loaded
 * the page's markup (an empty canvas would delete it) or when nothing changed since loading.
 */
function saveDrawnData(): void {
  if (!editFabric || !editLoaded) return;
  const page = currentPage.value;
  const viewport = pageViewports.get(page);
  if (!viewport || !editFabric.width || !editFabric.height) return;
  // A multi-selection holds its objects relative to itself; serialize them in canvas coordinates.
  editFabric.discardActiveObject();
  const fabricJson = editCanvasJson(editFabric);
  const snapshot = JSON.stringify(fabricJson);
  if (snapshot === editSnapshot) return;
  editSnapshot = snapshot;

  if (fabricJson.objects.length === 0) {
    markupPages.delete(page);
    markupSaves.queue.setPage(sheetPath, page, null);
  } else {
    const entry = { rect: null, payload: payloadFromCanvas(fabricJson, editFabric.width, editFabric.height, viewport) };
    markupPages.set(page, entry);
    markupSaves.queue.setPage(sheetPath, page, entry);
  }
}

function setEditMode(newEditState: Partial<EditState>): void {
  const currentEditState = getEditMode();
  const combinedEditState = Object.assign(currentEditState, newEditState);

  if (!editFabric) {
    editState.value.drawingMode = false;
    editState.value.interactiveMode = false;
    editState.value.pencilMode = false;
    editState.value.color = { r: 0, g: 0, b: 0 };
    editState.value.thickness = 0;
    return;
  }
  editState.value.drawingMode = combinedEditState.drawingMode;
  editFabric.isDrawingMode = combinedEditState.drawingMode;
  editState.value.interactiveMode = combinedEditState.interactiveMode;
  // this.editFabric.interactive = newEditState.interactiveMode;

  let cssColor: string;
  if (combinedEditState.color) {
    cssColor = `rgba(${combinedEditState.color.r},${combinedEditState.color.g},${combinedEditState.color.b
      },${combinedEditState.pencilMode ? 1 : 0.25})`;
  } else {
    cssColor = "rgba(0,0,0,0)";
  }
  editState.value.color = combinedEditState.color;
  editFabric.freeDrawingBrush = new fabric.PencilBrush(editFabric);
  editFabric.freeDrawingBrush.color = cssColor;
  editState.value.thickness = combinedEditState.thickness;
  editFabric.freeDrawingBrush.width = combinedEditState.thickness || 0;
}

function getEditMode(): EditState {
  return editState.value;
}

async function createFabricCanvas(): Promise<void> {
  editLoaded = false;
  editSnapshot = null;
  const sheetViewerWrapper = document.getElementById(sheetViewerWrapperId);

  const currentPageCanvas =
    sheetViewerWrapper?.querySelector<HTMLCanvasElement>(
      `canvas[data-page="${currentPage.value}"]`
    );

  const editCanvas = document.createElement("canvas") as HTMLCanvasElement;
  editCanvas.className = editCanvasId;

  editCanvas.height = parseFloat(currentPageCanvas?.style.height || "") || 0;
  editCanvas.width = parseFloat(currentPageCanvas?.style.width || "") || 0;
  editCanvas.style.height = currentPageCanvas?.style.height || "0px";
  editCanvas.style.width = currentPageCanvas?.style.width || "0px";

  const canvasWrapper = document.querySelector<HTMLDivElement>(
    `#${sheetViewerWrapperId} > .canvasWrapper`
  );
  canvasWrapper?.appendChild(editCanvas);

  const currentPageData = markupPages.get(currentPage.value);
  const viewport = pageViewports.get(currentPage.value);

  editFabric = new fabric.Canvas(editCanvas, {
    isDrawingMode: false,
  });
  startInteractiveMode();
  sheetViewerWrapper?.addEventListener("wheel", onEditWheel, { passive: false });
  detachEditTouch = attachEditTouchInput({
    canvas: editFabric,
    view: () => zoomView.value,
    size: editCanvasSize,
    applyView: applyZoomView,
  });
  startZoomRenderer(editFabric);
  const handleSelection = () => {
    if (!editFabric) return;
    if (editFabric.getActiveObjects().length > 1) {
      const groupSelector = editFabric.getActiveObject()
      if (groupSelector) {
        setDefaultPropsOnFabricObject(groupSelector, () => { }, true)
        groupSelector.setCoords()
        editFabric.renderAll();
      }
    }
    checkFabButtonLocation();
  };


  const checkFabButtonLocation = () => {
    if (!editFabric) return;
    const activeObject = editFabric.getActiveObject()
    if (!activeObject) return;
    // On screen: the corner in scene coordinates through the zoom of the edit canvas.
    const br = fabric.util.transformPoint(activeObject.getCoords()[2], editFabric.viewportTransform);

    if (br.x > editFabric.width * 0.75 && br.y > editFabric.height * 0.75) {
      buttonGroupLeft.value = true
    } else {
      buttonGroupLeft.value = false
    }

  }
  editFabric.on("selection:created", handleSelection);
  editFabric.on("selection:updated", handleSelection);



  editFabric.on("object:moving", checkFabButtonLocation)
  editFabric.on("selection:cleared", () => {
    buttonGroupLeft.value = false
  });

  const created = editFabric;
  editFabric.on("object:added", (event) => prepareEditObject(created, event.target));

  const canvas = editFabric;
  if (currentPageData && viewport) {
    const fabricJson = fabricJsonForDisplay(currentPageData, viewport, canvas.width, canvas.height);
    await loadMarkupFonts();
    // Edit mode may have been left (or re-entered with a new canvas) meanwhile.
    if (editFabric !== canvas) return;
    try {
      await canvas.loadFromJSON(fabricJson);
    } catch (e) {
      if (editFabric !== canvas) return;
      // Not marked as loaded: leaving edit mode will not overwrite the page's markup.
      console.warn("Could not load the page's markup into the edit canvas", e);
      notices.show(PAGE_LOAD_FAILED);
      return;
    }
    if (editFabric !== canvas) return;
    canvas.renderAll();
  }
  editSnapshot = JSON.stringify(editCanvasJson(canvas));
  editLoaded = true;
}

function removeFabricCanvas(): void {
  document.getElementById(sheetViewerWrapperId)?.removeEventListener("wheel", onEditWheel);
  detachEditTouch?.();
  detachEditTouch = undefined;
  resetZoom();
  // Before the edit canvas is looked up below: the picture is a canvas in the same wrapper.
  zoomRenderer?.dispose();
  zoomRenderer = undefined;
  editFabric?.dispose();
  editFabric = undefined;
  editLoaded = false;
  editSnapshot = null;

  const sheetViewerWrapper = document.getElementById(sheetViewerWrapperId);
  sheetViewerWrapper?.querySelector(".canvasWrapper > canvas")?.remove();
  setEditMode({});
}

const editCanvasSize = (): Size => ({ width: editFabric?.width ?? 0, height: editFabric?.height ?? 0 });

/** Shows the edit canvas and the page under it at `view` (clamped to the page). */
function applyZoomView(view: ZoomView): void {
  // Nothing for a pan against the edge of the page (no sharp render to restart), and no zoom before the page
  // picture exists (getPage pending or failed): the marks would be zoomed over the 1x page.
  const next = viewToApply(zoomView.value, view, editCanvasSize(), zoomRenderer !== undefined);
  if (!next) return;
  zoomView.value = next;
  editFabric?.setViewportTransform(toViewportTransform(next));
  if (isZoomed(next)) zoomRenderer?.show(next);
  else zoomRenderer?.hide();
  const wrapper = document.getElementById(sheetViewerWrapperId);
  if (wrapper) {
    wrapper.dataset.editZoom = String(next.zoom);
    wrapper.dataset.editView = `${next.zoom},${next.x},${next.y}`;
  }
}

function resetZoom(): void {
  applyZoomView(FIT_VIEW);
}

/** Creates the page picture for the zoomed edit canvas `canvas` (unless edit mode was left meanwhile). */
function startZoomRenderer(canvas: fabric.Canvas): void {
  const page = currentPage.value;
  void pdf.getPage(page).then((pdfPage) => {
    const pageCanvas = document.querySelector<HTMLCanvasElement>(
      `#${sheetViewerWrapperId} > .canvasWrapper canvas[data-page="${page}"]`,
    );
    if (editFabric !== canvas || zoomRenderer || !pageCanvas) return;
    zoomRenderer = createZoomPageRenderer({
      editContainer: canvas.wrapperEl,
      pageCanvas,
      canvasSize: { width: canvas.width, height: canvas.height },
      page: pdfPage,
      optionalContentConfig,
      devicePixelRatio: window.devicePixelRatio,
    });
  }, (e: unknown) => console.warn("Could not load the page for zooming", e));
}

/**
 * In edit mode the wheel moves the page instead of the app: Ctrl + wheel (also a trackpad pinch) zooms
 * around the pointer, the wheel alone pans (Shift: sideways). The app itself never zooms here.
 */
function onEditWheel(event: WheelEvent): void {
  event.preventDefault();
  if (!editFabric || !zoomRenderer || !Number.isFinite(event.deltaX) || !Number.isFinite(event.deltaY)) return;
  const rect = editFabric.upperCanvasEl.getBoundingClientRect();
  const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  applyZoomView(viewForWheel(zoomView.value, event, at, editCanvasSize()));
}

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
  syncSharpPages();
  updateSelectionHooks();
  return shown;
}

/**
 * Whether the sheet can be zoomed now: every piece on screen shows a page drawn in this render run (its sharp page can
 * be rendered), not in the pen mode.
 */
function canZoom(): boolean {
  const { pieces } = layout.value;
  return (
    !store.editMode &&
    !editing.value &&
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
 * have their editors loaded before. Only at the real page sizes (not during a render run), not while the pen mode
 * edits.
 */
function prepareNeighbours(): void {
  const $wrapper = document.getElementById(sheetViewerWrapperId);
  const r = roll.value;
  if (unmounted || !pieceEditors || !$wrapper || !sizesComplete.value || editing.value || !(r.screenHeight > 0)) return;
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
      // Its pieces on screen get their editors (also while the pen mode hides them): new ones at a new size, the
      // ones kept are loaded again.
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

.canvas-container {
  left: 50%;
  transform: translateX(-50%);
  z-index: 96;
}

.v-btn--fab,
.v-speed-dial {
  z-index: 97 !important;
}

.fabContainer {

  &.fabButtonsLeft {
    left: 16px;
    right: auto;
  }

  position: absolute;
  bottom: 16px;
  right: 16px;
  display: flex;
  flex-direction: column-reverse;
  align-items: center;
  gap: 8px;
  z-index: 99;
}

.square-red {
  color: #ff0000 !important;
}

.square-green {
  color: #00ff00 !important;
}

.square-blue {
  color: #0000ff !important;
}

.square-black {
  color: #000000 !important;
}

.square-white {
  color: #ffffff !important;
}

/* The pen sizes' dots; the thinnest is drawn a little larger so that it stays visible. */
.draw-size-1 {
  font-size: 3px !important;
}

.draw-size-6 {
  font-size: 8px !important;
}

.draw-size-18 {
  font-size: 18px !important;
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

  // Not centred like the edit canvas of the pen mode: the editor's box is the page's.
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
