<template>
  <!-- The overview of the play order (spec 2026-12-27, „Gesamtübersicht“): touch only, no text input. -->
  <div class="poEditor">
    <div class="poHeader">
      <span class="poTitle">Ablauf bearbeiten</span>
      <v-spacer></v-spacer>
      <v-btn data-testid="po-tool-hole" color="teal" :variant="tool === 'hole' ? 'flat' : 'outlined'"
        prepend-icon="mdi-content-cut" @click="toggleTool('hole')">Loch schneiden</v-btn>
      <v-btn data-testid="po-tool-mark" color="teal" :variant="tool === 'mark' ? 'flat' : 'outlined'"
        prepend-icon="mdi-format-line-weight" @click="toggleTool('mark')">Blättermarke</v-btn>
      <v-btn data-testid="po-cancel" variant="text" @click="emit('cancel')">Abbrechen</v-btn>
      <v-btn data-testid="po-done" color="teal" variant="flat" @click="finish">Fertig</v-btn>
    </div>
    <div v-if="replacesStored" data-testid="po-replace-hint" class="poHint">{{ REPLACE_HINT }}</div>
    <div v-if="gapHint" data-testid="po-gap-hint" class="poHint poHintError">{{ GAP_HINT }}</div>

    <div v-if="endHint" data-testid="po-end-hint" class="poHint">{{ END_HINT }}</div>

    <!-- One row (spec 2026-12-28-play-order-overview-layout): the PDF's pages, then the order; it wraps only when needed. -->
    <div ref="orderRow" class="poTopRow" data-testid="po-top-row">
      <span class="poRowLabel">PDF:</span>
      <button v-for="page in pageCount" :key="'p' + page" type="button" class="poThumb" :data-testid="`po-page-${page}`"
        @click="setOrder(appendStep(order, page))">
        <canvas :ref="(el) => paint(el, page, thumbWidth(page, THUMB_HEIGHT), THUMB_HEIGHT)"
          :data-drawn-run="drawnRuns[page] ?? 0" :style="sizeStyle(thumbWidth(page, THUMB_HEIGHT), THUMB_HEIGHT)"></canvas>
        <span>{{ page }}</span>
      </button>
      <span class="poRowDivider"></span>
      <span class="poRowLabel">Ablauf:</span>
      <div v-for="(step, index) in order.steps" :key="'s' + index" class="poOrderStep" :class="dropClass(index)"
        :data-testid="`po-step-${index}`" :data-step-page="step.page" :style="stepDragStyle(index)"
        @pointerdown="onStepPointerDown($event, index)">
        <canvas :ref="(el) => paint(el, step.page, thumbWidth(step.page, THUMB_HEIGHT), THUMB_HEIGHT)"
          :data-drawn-run="drawnRuns[step.page] ?? 0" :style="sizeStyle(thumbWidth(step.page, THUMB_HEIGHT), THUMB_HEIGHT)"></canvas>
        <span>{{ step.page }}</span>
        <button type="button" class="poStepRemove" :data-testid="`po-step-remove-${index}`"
          :disabled="order.steps.length <= 1" @pointerdown.stop @click="setOrder(removeStep(order, index))">×</button>
      </div>
      <v-btn data-testid="po-reset" variant="outlined" @click="setOrder(normalizePlayOrder(defaultOrder))">
        Zurücksetzen
      </v-btn>
    </div>

    <div class="poBody">
      <!-- The roll: every step as the whole page, side by side. -->
      <div ref="rollEl" class="poRoll" data-testid="po-roll" @scroll="rollScroll = rollEl?.scrollLeft ?? 0">
        <div class="poRollContent" :class="{ poWithTool: tool !== null }"
          :style="{ width: contentWidth + 'px', height: '100%' }" @pointerdown="onRollPointerDown">
          <div v-for="(step, index) in order.steps" :key="index" class="poRollStep" :data-testid="`po-roll-step-${index}`"
            :style="boxStyle(index)">
            <div class="poStepLabel">Seite {{ step.page }}</div>
            <canvas :ref="(el) => paint(el, step.page, pageWidth, boxes[index]?.height ?? 0)"
              :data-drawn-run="drawnRuns[step.page] ?? 0" :style="sizeStyle(pageWidth, boxes[index]?.height ?? 0)"></canvas>
          </div>
          <div v-for="(area, index) in endZoneAreas" :key="'end' + index" class="poEndZone"
            :data-testid="index === 0 ? 'po-end-zone' : undefined" :style="area"></div>
          <div v-for="(area, index) in gapAreas" :key="'gap' + index" class="poGap" :style="area"></div>
          <template v-for="(step, s) in order.steps" :key="'items' + s">
            <div v-for="(hole, h) in step.holes ?? []" :key="'hole' + h" class="poHole"
              :class="{ poSelected: isSelected('hole', s, h) }" :data-step="s" :data-hole="h"
              :style="spanStyle(s, hole[0], hole[1])">
              <span>übersprungen</span>
            </div>
            <template v-for="(hole, h) in step.holes ?? []" :key="'edges' + h">
              <div v-for="(edge, e) in EDGES" :key="edge" class="poHoleEdge" :data-step="s" :data-hole="h" :data-edge="edge"
                :style="{ top: displayY({ step: s, y: hole[e] }) - GRAB / 2 + 'px', left: boxRight(s) - EDGE_GRIP + 'px' }">
                <div class="poHoleEdgeGrip"></div>
              </div>
            </template>
            <div v-for="(mark, m) in step.marks ?? []" :key="'mark' + m" class="poMark"
              :class="{ poSelected: isSelected('mark', s, m), poMarkInactive: markStates[s]?.[m] !== 'active' }"
              :data-step="s" :data-mark="m"
              :data-inactive="markStates[s]?.[m] === 'active' ? undefined : markStates[s]?.[m]"
              :style="{ top: displayY({ step: s, y: mark }) - GRAB / 2 + 'px', left: boxLeft(s) + 'px', width: pageWidth + 'px' }">
              <div class="poMarkLine"></div>
            </div>
          </template>
          <div v-for="(area, index) in cutAreas" :key="'cut' + index" class="poCutPreview" :style="area"></div>
          <v-btn v-if="deleteAt !== null" class="poDelete" data-testid="po-delete" color="red" size="small"
            :style="{ top: deleteAt.top + 'px', left: deleteAt.left + 'px' }" @click="deleteSelected">Löschen</v-btn>
        </div>
      </div>
      <!-- Every press as the viewer's screen shows it, the part new with it tinted. -->
      <div ref="previewEl" class="poPreview" data-testid="po-preview">
        <div v-for="frame in frames" :key="frame.markIndex" class="poPreviewItem">
          <div class="poPreviewLabel">{{ frame.markIndex === 0 ? "Start" : `Druck ${frame.markIndex}` }}</div>
          <canvas :ref="(el) => paintFrame(el, frame)" :data-testid="`po-preview-frame-${frame.markIndex}`"
            :data-mark-index="frame.markIndex" :data-fresh="JSON.stringify(frame.fresh)" :data-scale="frameScale"
            :style="sizeStyle(frameWidth, frameHeight)"></canvas>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { drawDownscaled } from "../markup/downscale";
import { previewFrames, type PreviewFrame } from "../playOrderPreview";
import {
  buildRoll,
  endZoneStart,
  gapViolations,
  markState,
  normalizePlayOrder,
  type PlayOrder,
  type RollPoint,
  rollPointAt,
} from "../playOrder";
import {
  addMark,
  appendStep,
  cutHole,
  moveMark,
  moveStep,
  removeHole,
  removeMark,
  removeStep,
  setHoleEdge,
} from "../playOrderEdit";

const props = defineProps<{
  pageCount: number;
  /** The page canvas, then its markup overlays, as the viewer drew them (pictures are drawn from them). */
  pageLayers: (page: number) => HTMLCanvasElement[];
  /**
   * Per page the viewer's render run that last finished drawing it: a picture painted while the viewer redrew the
   * page (e.g. during a resize) is painted again once that page is done.
   */
  drawnRuns: readonly number[];
  /** Displayed height of a page in the viewer (px), for the gap rule. */
  pageHeight: (page: number) => number;
  /** The viewer's screen height (px), for the gap rule and the preview. */
  screenHeight: number;
  initial: PlayOrder;
  defaultOrder: PlayOrder;
  /** The stored order is damaged: saving replaces it (said in a hint). */
  replacesStored: boolean;
}>();
const emit = defineEmits<{ done: [order: PlayOrder]; cancel: [] }>();

const REPLACE_HINT = "Der gespeicherte Ablauf ist beschädigt und wird beim Speichern ersetzt.";
const GAP_HINT = "Zwischen zwei Blättermarken liegt mehr als ein Bildschirm. Bitte dort eine Blättermarke setzen.";
const END_HINT = "Hier ist das Ende schon zu sehen.";
/** How long the end hint shows (ms). */
const END_HINT_MS = 3000;
/** Above each page in the roll: its label. */
const LABEL_HEIGHT = 24;
const STEP_GAP = 16;
const ROLL_PADDING = 8;
/** Height of the grab area of a mark or hole edge (the line lies in its middle). */
const GRAB = 48;
/** Width of a hole edge's grip, at the right of the page. */
const EDGE_GRIP = 96;
/** Above each preview frame: its label; below, room for the scroll bar. */
const PREVIEW_LABEL_HEIGHT = 22;
const PREVIEW_PADDING = 12;
/** The strip and the red mark in a preview frame (screen px). */
const STRIP_HEIGHT = 5;
/** The viewer's sheet area beside the pages. */
const SHEET_BACKGROUND = "#000000";
/** The part new with a press, over the frame. */
const FRESH_TINT = "rgba(0, 150, 136, 0.15)";
/** Room for the „Löschen“ button (px). */
const DELETE_WIDTH = 110;
/** Height of the pages in the top row (PDF and order). */
const THUMB_HEIGHT = 64;
/** The pictures' pixel density is capped at this (memory on a tablet). */
const PICTURE_RATIO_MAX = 2;
/** A finger that moves less than this (px) taps. */
const TAP_SLOP = 8;
/** A finger this close (px) to the roll area's left or right edge, or beyond it, scrolls the roll while it drags. */
const EDGE_ZONE = 60;
/** Scroll per tick (px) with the finger at or beyond the edge; less the farther inside the zone it is (at least 1). */
const EDGE_SCROLL_MAX = 24;
const EDGE_SCROLL_TICK_MS = 16;
const EDGES = ["from", "to"] as const;

/** The order edited, always normalized: hole and mark indices refer to it. */
const order = shallowRef<PlayOrder>(normalizePlayOrder(props.initial));
const tool = ref<"hole" | "mark" | null>(null);
/** The hole or mark tapped last: it shows the „Löschen“ button. */
const selected = ref<{ kind: "hole" | "mark"; step: number; index: number } | null>(null);
const gapHint = ref(false);
const endHint = ref(false);
let endHintTimer: number | undefined;
const rollEl = ref<HTMLDivElement | null>(null);
const orderRow = ref<HTMLDivElement | null>(null);
const rollWidth = ref(0);
const rollHeight = ref(0);
const previewEl = ref<HTMLDivElement | null>(null);
const previewHeight = ref(0);
/** How far the roll is scrolled sideways (px): the „Löschen“ button stays in sight. */
const rollScroll = ref(0);
/** While a hole is being cut: from where to where so far. */
const cutPreview = ref<{ from: RollPoint; to: RollPoint } | null>(null);
/** While a step of the order row is dragged: which one, how far, and where it would go. */
const stepDrag = ref<{ index: number; pointerId: number; x: number; y: number; dx: number; dy: number; to: number; moved: boolean } | null>(null);

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Height over width of a page, from the viewer's page canvas (A4 until it has a size). */
const aspects = new Map<number, number>();
function aspectOf(page: number): number {
  let aspect = aspects.get(page);
  if (aspect === undefined) {
    const canvas = props.pageLayers(page)[0];
    aspect = canvas && canvas.width > 0 && canvas.height > 0 ? canvas.height / canvas.width : Math.SQRT2;
    aspects.set(page, aspect);
  }
  return aspect;
}
const thumbWidth = (page: number, height: number) => Math.round(height / aspectOf(page));
const sizeStyle = (width: number, height: number) => ({ width: width + "px", height: height + "px" });

/** Every step as the whole page, side by side, all pages at one width: the tallest fills the roll area's height. */
const pageWidth = computed(() => {
  const available = Math.max(0, rollHeight.value - LABEL_HEIGHT - 2 * ROLL_PADDING);
  let aspect = 0;
  for (let page = 1; page <= props.pageCount; page++) aspect = Math.max(aspect, aspectOf(page));
  return aspect > 0 ? Math.floor(available / aspect) : 0;
});
const boxes = computed(() =>
  order.value.steps.map((step, index) => ({
    left: ROLL_PADDING + index * (pageWidth.value + STEP_GAP),
    top: ROLL_PADDING + LABEL_HEIGHT,
    height: pageWidth.value * aspectOf(step.page),
  })),
);
const contentWidth = computed(() => {
  const last = boxes.value[boxes.value.length - 1];
  return last ? last.left + pageWidth.value + ROLL_PADDING : 0;
});
const boxLeft = (step: number) => boxes.value[step]?.left ?? 0;
const boxRight = (step: number) => boxLeft(step) + pageWidth.value;
const boxStyle = (step: number) => {
  const box = boxes.value[step];
  return box ? { left: box.left + "px", top: box.top + "px", width: pageWidth.value + "px", height: box.height + "px" } : {};
};
/** Where a place of a step lies in the roll (content px from the top). */
const displayY = (point: RollPoint) => {
  const box = boxes.value[point.step];
  return box ? box.top + point.y * box.height : 0;
};
/** The area of shares `from` … `to` of a step's page. */
const spanStyle = (step: number, from: number, to: number) => ({
  top: displayY({ step, y: from }) + "px",
  height: Math.max(0, displayY({ step, y: to }) - displayY({ step, y: from })) + "px",
  left: boxLeft(step) + "px",
  width: pageWidth.value + "px",
});
/** A range of the roll from one place to another, one area per step it crosses (none of zero height). */
function areasBetween(a: RollPoint, b: RollPoint) {
  const [from, to] = a.step < b.step || (a.step === b.step && a.y <= b.y) ? [a, b] : [b, a];
  const areas: ReturnType<typeof spanStyle>[] = [];
  for (let step = from.step; step <= to.step; step++) {
    const top = step === from.step ? from.y : 0;
    const bottom = step === to.step ? to.y : 1;
    if (bottom > top) areas.push(spanStyle(step, top, bottom));
  }
  return areas;
}

/** The order on the viewer's screen; ranges of more than a screen between two marks are shown red. */
const roll = computed(() => buildRoll(order.value, props.pageHeight, props.screenHeight));
const violations = computed(() => (props.screenHeight > 0 ? gapViolations(roll.value) : []));
const gapAreas = computed(() =>
  violations.value.flatMap(({ from, to }) => areasBetween(rollPointAt(roll.value, from), rollPointAt(roll.value, to))),
);
/** From the mark at which the end shows whole to the roll end: no further mark makes sense there (grey). */
const endZoneAreas = computed(() => {
  const last = order.value.steps.length - 1;
  if (!(props.screenHeight > 0) || last < 0) return [];
  return areasBetween(rollPointAt(roll.value, endZoneStart(roll.value)), { step: last, y: 1 });
});
/** Per step and mark: `"active"`, or pale under a hole (`"hole"`) or past the end (`"end"`). */
const markStates = computed(() =>
  order.value.steps.map((step, s) => (step.marks ?? []).map((_, m) => (props.screenHeight > 0 ? markState(roll.value, order.value, s, m) : "active"))),
);
const cutAreas = computed(() => (cutPreview.value ? areasBetween(cutPreview.value.from, cutPreview.value.to) : []));

const isSelected = (kind: "hole" | "mark", step: number, index: number) =>
  selected.value?.kind === kind && selected.value.step === step && selected.value.index === index;
/** The „Löschen“ button's place, at the selected hole (inside it) or mark (below its line). */
const deleteAt = computed(() => {
  const chosen = selected.value;
  const step = chosen ? order.value.steps[chosen.step] : undefined;
  if (!chosen || !step) return null;
  // On the selected step's page, inside the part of the roll in sight.
  const left = Math.max(
    boxLeft(chosen.step) + 8,
    Math.min(rollScroll.value + 8, Math.min(boxRight(chosen.step), rollScroll.value + rollWidth.value) - DELETE_WIDTH),
  );
  if (chosen.kind === "mark") {
    const mark = step.marks?.[chosen.index];
    return mark === undefined ? null : { top: displayY({ step: chosen.step, y: mark }) + GRAB / 2 + 4, left };
  }
  const hole = step.holes?.[chosen.index];
  return hole === undefined ? null : { top: displayY({ step: chosen.step, y: hole[0] }) + 8, left };
});

/** The state of the mark at `point` in `candidate` (an edit that put or moved it there); null when it is not there. */
function markStateAt(candidate: PlayOrder, point: RollPoint): "active" | "hole" | "end" | null {
  const marks = candidate.steps[point.step]?.marks ?? [];
  const index = marks.findIndex((mark) => Math.abs(mark - point.y) < 0.0005);
  if (index < 0) return null;
  return markState(buildRoll(candidate, props.pageHeight, props.screenHeight), candidate, point.step, index);
}

function showEndHint(): void {
  endHint.value = true;
  window.clearTimeout(endHintTimer);
  endHintTimer = window.setTimeout(() => (endHint.value = false), END_HINT_MS);
}

/** Takes an edited order (a refused edit returns the same one: nothing changes). */
function setOrder(next: PlayOrder): void {
  if (next === order.value) return;
  order.value = next;
  selected.value = null;
  gapHint.value = false;
}

function toggleTool(chosen: "hole" | "mark"): void {
  tool.value = tool.value === chosen ? null : chosen;
  selected.value = null;
}

function deleteSelected(): void {
  const chosen = selected.value;
  if (!chosen) return;
  setOrder(
    chosen.kind === "mark"
      ? removeMark(order.value, chosen.step, chosen.index)
      : removeHole(order.value, chosen.step, chosen.index),
  );
  selected.value = null;
}

/** „Fertig“: not with more than a screen between two marks (the hint says where to set one). */
function finish(): void {
  if (violations.value.length > 0) {
    gapHint.value = true;
    return;
  }
  emit("done", order.value);
}

// --- pictures of the pages ---

const painted = new WeakMap<HTMLCanvasElement, string>();
/** Downscaled pictures of the pages, per page and size (device px), with the render run they were made from. */
const pictures = new Map<string, { run: number; canvas: HTMLCanvasElement }>();
const pictureRatio = () => Math.min(PICTURE_RATIO_MAX, window.devicePixelRatio || 1);

/**
 * The page with its markup at `width` × `height` device px: halved step by step from the viewer's canvas, so thin
 * staff lines stay. Made once per page, size and render run of the page.
 */
function pictureOf(page: number, width: number, height: number): HTMLCanvasElement {
  const key = `${page}:${width}x${height}`;
  const run = props.drawnRuns[page] ?? 0;
  const cached = pictures.get(key);
  if (cached && cached.run === run) return cached.canvas;
  const canvas = cached?.canvas ?? document.createElement("canvas");
  drawDownscaled(canvas, props.pageLayers(page), width, height);
  pictures.set(key, { run, canvas });
  return canvas;
}

/** Draws the page with its markup into `el` at the given CSS size, once per page, size and render run of the page. */
function paint(el: unknown, page: number, width: number, height: number): void {
  if (!(el instanceof HTMLCanvasElement) || !(width > 0) || !(height > 0)) return;
  const ratio = pictureRatio();
  const w = Math.round(width * ratio);
  const h = Math.round(height * ratio);
  const key = `${page}:${w}x${h}#${props.drawnRuns[page] ?? 0}`;
  if (painted.get(el) === key) return;
  painted.set(el, key);
  const picture = pictureOf(page, w, h);
  el.width = w;
  el.height = h;
  el.getContext("2d")?.drawImage(picture, 0, 0);
}

// --- the preview of every press ---

/** A page's width in the viewer (px), from its height there and its aspect. */
const viewerWidth = (page: number) => props.pageHeight(page) / aspectOf(page);
/** The preview shows the screen at the widest page's width: no black bars beside the pages on a wide window. */
const frameScreenWidth = computed(() => {
  let width = 0;
  for (let page = 1; page <= props.pageCount; page++) width = Math.max(width, viewerWidth(page));
  return width;
});
const frames = computed<PreviewFrame[]>(() =>
  props.screenHeight > 0 && frameScreenWidth.value > 0 ? previewFrames(roll.value, viewerWidth, frameScreenWidth.value) : [],
);
const frameHeight = computed(() => Math.max(0, Math.floor(previewHeight.value - PREVIEW_LABEL_HEIGHT - 2 * PREVIEW_PADDING)));
/** Frame px per screen px. */
const frameScale = computed(() => (props.screenHeight > 0 ? frameHeight.value / props.screenHeight : 0));
const frameWidth = computed(() => Math.round(frameScreenWidth.value * frameScale.value));
const framePainted = new WeakMap<HTMLCanvasElement, string>();

/** Draws `frame` into `el`: the pieces from the page pictures, then the strip, seams, white past the end, the next mark and the tint. */
function paintFrame(el: unknown, frame: PreviewFrame): void {
  if (!(el instanceof HTMLCanvasElement) || !(frameWidth.value > 0) || !(frameHeight.value > 0)) return;
  const k = frameScale.value * pictureRatio();
  const runs = frame.pieces.map((piece) => props.drawnRuns[piece.page] ?? 0).join(",");
  const key = `${JSON.stringify(frame)}|${k}|${frameWidth.value}x${frameHeight.value}|${runs}`;
  if (framePainted.get(el) === key) return;
  framePainted.set(el, key);
  el.width = Math.round(frameScreenWidth.value * k);
  el.height = Math.round(props.screenHeight * k);
  const context = el.getContext("2d");
  if (!context) return;
  // Beside a page narrower than the widest the viewer's sheet area is black.
  context.fillStyle = SHEET_BACKGROUND;
  context.fillRect(0, 0, el.width, el.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  for (const piece of frame.pieces) {
    const picture = pictureOf(piece.page, Math.round(piece.width * k), Math.round(props.pageHeight(piece.page) * k));
    const share = picture.height / props.pageHeight(piece.page);
    const height = (piece.srcBottom - piece.srcTop) * share;
    if (!(height > 0)) continue;
    context.drawImage(picture, 0, piece.srcTop * share, picture.width, height,
      piece.left * k, piece.screenTop * k, piece.width * k, (piece.srcBottom - piece.srcTop) * k);
  }
  const bandX = frame.bandLeft * k;
  const bandW = frame.bandWidth * k;
  context.fillStyle = "#ffffff";
  for (const blank of frame.blanks) context.fillRect(bandX, blank.top * k, bandW, blank.height * k);
  context.fillStyle = "rgba(0, 0, 0, 0.35)";
  for (const seam of frame.seams) context.fillRect(bandX, seam * k, bandW, Math.max(1, k));
  if (frame.stripAt !== null) {
    context.fillStyle = "#000000";
    context.fillRect(Math.max(0, bandX - 50 * k), frame.stripAt * k, Math.min(el.width, bandW + 100 * k), Math.max(1, STRIP_HEIGHT * k));
  }
  if (frame.nextMarkAt !== null) {
    context.fillStyle = "#ff0000";
    const line = Math.max(1, 2 * k);
    context.fillRect(bandX, frame.nextMarkAt * k - line / 2, bandW, line);
  }
  context.fillStyle = FRESH_TINT;
  for (const band of frame.fresh) context.fillRect(bandX, band.top * k, bandW, band.height * k);
}

// A new size (window, roll area, preview) drops the pictures of the old sizes.
watch([pageWidth, rollHeight, frameScale], () => pictures.clear());

// --- the roll: from a finger to a place in a step ---

function stepBoxes(): DOMRect[] {
  return [...(rollEl.value?.querySelectorAll<HTMLElement>(".poRollStep") ?? [])].map((el) => el.getBoundingClientRect());
}

const shareIn = (box: DOMRect, clientY: number) => round3(clamp01((clientY - box.top) / box.height));

/**
 * The step and share at a window point, from the step elements: the step by x (between two pages the nearer page edge,
 * before the first its start, after the last its end), the share by y.
 */
function pointAt(clientX: number, clientY: number): RollPoint | null {
  const list = stepBoxes();
  for (let i = 0; i < list.length; i++) {
    const box = list[i];
    if (clientX < box.left) {
      if (i === 0) return { step: 0, y: 0 };
      return clientX - list[i - 1].right < box.left - clientX ? { step: i - 1, y: 1 } : { step: i, y: 0 };
    }
    if (clientX <= box.right) return { step: i, y: shareIn(box, clientY) };
  }
  return list.length > 0 ? { step: list.length - 1, y: 1 } : null;
}

type RollGesture = { pointerId: number; x: number; y: number; base: PlayOrder; moved: boolean } & (
  | { kind: "edge"; step: number; hole: number; edge: "from" | "to" }
  | { kind: "mark"; step: number; mark: number }
  | { kind: "hole"; step: number; hole: number }
  | { kind: "cut"; start: RollPoint }
  | { kind: "addMark"; start: RollPoint }
  | { kind: "surface" }
);
let gesture: RollGesture | null = null;

const ignoredButton = (event: PointerEvent) => event.pointerType === "mouse" && event.button !== 0;
const datum = (el: HTMLElement, key: string) => Number(el.dataset[key]);

/**
 * A finger (pen, mouse) on the roll. With a tool it cuts a hole (drag) or sets a mark (tap), wherever it lands.
 * Without one, a hole edge or a mark is dragged, a tap on a hole or mark selects it, and anything else scrolls the
 * roll (the browser's pan; a tap clears the selection).
 */
function onRollPointerDown(event: PointerEvent): void {
  if (gesture || stepDrag.value || ignoredButton(event)) return;
  const target = event.target as HTMLElement;
  if (target.closest(".poDelete")) return;
  const base = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, base: order.value, moved: false };
  const edge = target.closest<HTMLElement>(".poHoleEdge");
  const mark = target.closest<HTMLElement>(".poMark");
  const hole = target.closest<HTMLElement>(".poHole");
  if (tool.value !== null) {
    const start = pointAt(event.clientX, event.clientY);
    if (!start) return;
    gesture = tool.value === "hole" ? { ...base, kind: "cut", start } : { ...base, kind: "addMark", start };
  } else if (edge) {
    gesture = { ...base, kind: "edge", step: datum(edge, "step"), hole: datum(edge, "hole"), edge: edge.dataset.edge === "to" ? "to" : "from" };
  } else if (mark) {
    gesture = { ...base, kind: "mark", step: datum(mark, "step"), mark: datum(mark, "mark") };
  } else if (hole) {
    gesture = { ...base, kind: "hole", step: datum(hole, "step"), hole: datum(hole, "hole") };
  } else {
    gesture = { ...base, kind: "surface" };
  }
  window.addEventListener("pointermove", onRollPointerMove);
  window.addEventListener("pointerup", onRollPointerUp);
  window.addEventListener("pointercancel", onRollPointerCancel);
}

/** Applies a drag of `g` to the finger at (clientX, clientY): edges and marks follow it live, a cut shows its area. */
function dragTo(g: RollGesture, clientX: number, clientY: number): void {
  if (g.kind === "edge") {
    const box = stepBoxes()[g.step];
    if (box) setOrder(setHoleEdge(g.base, g.step, g.hole, g.edge, shareIn(box, clientY)));
  } else if (g.kind === "mark") {
    const to = pointAt(clientX, clientY);
    if (!to) return;
    // A place inside a hole or in the end zone is refused: the mark stays where it was.
    const moved = moveMark(g.base, g.step, g.mark, to);
    if (moved !== g.base && markStateAt(moved, to) === "active") setOrder(moved);
  } else if (g.kind === "cut") {
    const end = pointAt(clientX, clientY);
    if (end) cutPreview.value = { from: g.start, to: end };
  }
}

function onRollPointerMove(event: PointerEvent): void {
  const g = gesture;
  if (!g || event.pointerId !== g.pointerId) return;
  if (!g.moved && Math.hypot(event.clientX - g.x, event.clientY - g.y) < TAP_SLOP) return;
  g.moved = true;
  dragTo(g, event.clientX, event.clientY);
  fingerX = event.clientX;
  fingerY = event.clientY;
  if (edgeScrollTimer === undefined && edgeScrollStep() !== 0) {
    edgeScrollTimer = window.setInterval(edgeScrollTick, EDGE_SCROLL_TICK_MS);
  }
}

/** The last window point of the dragging finger, for the edge scroll (a resting finger sends no moves). */
let fingerX = 0;
let fingerY = 0;
let edgeScrollTimer: number | undefined;

/** How far the roll scrolls per tick for the finger at `fingerY` during a cut, mark or edge drag (0: none). */
function edgeScrollStep(): number {
  const g = gesture;
  const el = rollEl.value;
  if (!g || !g.moved || !(g.kind === "cut" || g.kind === "mark" || g.kind === "edge") || !el) return 0;
  const box = el.getBoundingClientRect();
  // At least a whole px: a smaller step would be rounded away and the roll would not move.
  const into = (depth: number) => Math.max(1, EDGE_SCROLL_MAX * Math.min(1, depth / EDGE_ZONE));
  if (fingerX < box.left + EDGE_ZONE) return -into(box.left + EDGE_ZONE - fingerX);
  if (fingerX > box.right - EDGE_ZONE) return into(fingerX - (box.right - EDGE_ZONE));
  return 0;
}

/** Scrolls the roll under a finger at its edge; the drag follows the place now under the finger. */
function edgeScrollTick(): void {
  const g = gesture;
  const el = rollEl.value;
  const step = edgeScrollStep();
  if (!g || !el || step === 0) {
    stopEdgeScroll();
    return;
  }
  const before = el.scrollLeft;
  el.scrollLeft = before + step;
  if (el.scrollLeft !== before) dragTo(g, fingerX, fingerY);
}

function stopEdgeScroll(): void {
  if (edgeScrollTimer !== undefined) window.clearInterval(edgeScrollTimer);
  edgeScrollTimer = undefined;
}

function onRollPointerUp(event: PointerEvent): void {
  const g = gesture;
  if (!g || event.pointerId !== g.pointerId) return;
  endRollGesture();
  if (g.moved) {
    if (g.kind === "cut") {
      const end = pointAt(event.clientX, event.clientY);
      if (end) setOrder(cutHole(g.base, g.start, end));
    } else {
      dragTo(g, event.clientX, event.clientY);
    }
    return;
  }
  if (g.kind === "mark") selected.value = { kind: "mark", step: g.step, index: g.mark };
  else if (g.kind === "edge" || g.kind === "hole") selected.value = { kind: "hole", step: g.step, index: g.hole };
  else if (g.kind === "addMark") addMarkAt(g.start);
  else if (g.kind === "surface") selected.value = null;
}

/** A tap with „Blättermarke“: a mark there, unless in a hole (silent) or in the end zone (the hint says why). */
function addMarkAt(point: RollPoint): void {
  const added = addMark(order.value, point);
  if (added === order.value) return;
  const state = markStateAt(added, point);
  if (state === "active") setOrder(added);
  else if (state === "end") showEndHint();
}

/** The browser took the finger (e.g. to scroll): a drag goes back to where it started. */
function onRollPointerCancel(event: PointerEvent): void {
  const g = gesture;
  if (!g || event.pointerId !== g.pointerId) return;
  endRollGesture();
  if (g.moved && (g.kind === "edge" || g.kind === "mark")) setOrder(g.base);
}

function endRollGesture(): void {
  gesture = null;
  stopEdgeScroll();
  cutPreview.value = null;
  window.removeEventListener("pointermove", onRollPointerMove);
  window.removeEventListener("pointerup", onRollPointerUp);
  window.removeEventListener("pointercancel", onRollPointerCancel);
}

// --- the order row: drag a step to another place ---

/**
 * Where the step `from` would go for a finger at (x, y): before the first other step the finger is before (an
 * earlier row, or the same row left of its middle), else at the end. The index is the one `moveStep` takes.
 */
function insertionIndex(from: number, x: number, y: number): number {
  const others = [...(orderRow.value?.querySelectorAll<HTMLElement>(".poOrderStep") ?? [])].filter((_, i) => i !== from);
  const index = others.findIndex((el) => {
    const box = el.getBoundingClientRect();
    return y < box.top || (y <= box.bottom && x < box.left + box.width / 2);
  });
  return index === -1 ? others.length : index;
}

function onStepPointerDown(event: PointerEvent, index: number): void {
  if (stepDrag.value || gesture || ignoredButton(event)) return;
  stepDrag.value = { index, pointerId: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, to: index, moved: false };
  window.addEventListener("pointermove", onStepPointerMove);
  window.addEventListener("pointerup", onStepPointerUp);
  window.addEventListener("pointercancel", onStepPointerCancel);
}

function onStepPointerMove(event: PointerEvent): void {
  const drag = stepDrag.value;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < TAP_SLOP) return;
  stepDrag.value = { ...drag, dx, dy, moved: true, to: insertionIndex(drag.index, event.clientX, event.clientY) };
}

function onStepPointerUp(event: PointerEvent): void {
  const drag = stepDrag.value;
  if (!drag || event.pointerId !== drag.pointerId) return;
  endStepDrag();
  if (drag.moved) setOrder(moveStep(order.value, drag.index, insertionIndex(drag.index, event.clientX, event.clientY)));
}

function onStepPointerCancel(event: PointerEvent): void {
  if (stepDrag.value && event.pointerId === stepDrag.value.pointerId) endStepDrag();
}

function endStepDrag(): void {
  stepDrag.value = null;
  window.removeEventListener("pointermove", onStepPointerMove);
  window.removeEventListener("pointerup", onStepPointerUp);
  window.removeEventListener("pointercancel", onStepPointerCancel);
}

/** The dragged step follows the finger. */
function stepDragStyle(index: number) {
  const drag = stepDrag.value;
  if (!drag || drag.index !== index || !drag.moved) return {};
  return { transform: `translate(${drag.dx}px, ${drag.dy}px)`, zIndex: 2, opacity: 0.8 };
}

/** A bar where the dragged step would land: before the step it would push back, or after the last one. */
function dropClass(index: number): string {
  const drag = stepDrag.value;
  if (!drag || !drag.moved || index === drag.index) return "";
  const position = index < drag.index ? index : index - 1;
  if (position === drag.to) return "poDropBefore";
  return position === order.value.steps.length - 2 && drag.to === order.value.steps.length - 1 ? "poDropAfter" : "";
}

let resizeObserver: ResizeObserver | undefined;
onMounted(() => {
  const el = rollEl.value;
  if (!el) return;
  rollWidth.value = el.clientWidth;
  rollHeight.value = el.clientHeight;
  previewHeight.value = previewEl.value?.clientHeight ?? 0;
  resizeObserver = new ResizeObserver(() => {
    rollWidth.value = el.clientWidth;
    rollHeight.value = el.clientHeight;
    previewHeight.value = previewEl.value?.clientHeight ?? 0;
  });
  resizeObserver.observe(el);
  if (previewEl.value) resizeObserver.observe(previewEl.value);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  window.clearTimeout(endHintTimer);
  endRollGesture();
  endStepDrag();
});
</script>

<style lang="less" scoped>
.poEditor {
  position: absolute;
  inset: 0;
  z-index: 200;
  display: flex;
  flex-direction: column;
  background: #ffffff;
  color: rgba(0, 0, 0, 0.87);
}

.poHeader {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.12);
}

.poTitle {
  font-size: 1.15rem;
  font-weight: 500;
}

.poHint {
  padding: 8px 12px;
  background: #fff3cd;

  &.poHintError {
    background: #fdecea;
    color: #b71c1c;
  }
}

.poTopRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  max-height: 40vh;
  overflow-y: auto;
  // Room for the × buttons, which stick out at the top right of each step.
  padding: 10px 12px 6px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.12);
}

.poRowLabel {
  font-size: 0.85rem;
  font-weight: 500;
}

.poRowDivider {
  align-self: stretch;
  width: 1px;
  margin: 0 4px;
  background: rgba(0, 0, 0, 0.2);
}

.poThumb,
.poOrderStep {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: none;
  border: 1px solid rgba(0, 0, 0, 0.3);
  border-radius: 4px;
  padding: 4px;
  background: #fafafa;
  font-size: 0.85rem;
}

.poOrderStep {
  position: relative;
  touch-action: none;
  user-select: none;

  &.poDropBefore {
    box-shadow: -6px 0 0 -2px #009688;
  }

  &.poDropAfter {
    box-shadow: 6px 0 0 -2px #009688;
  }
}

.poStepRemove {
  position: absolute;
  top: -10px;
  right: -10px;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: #616161;
  color: #ffffff;
  font-size: 18px;
  line-height: 32px;

  &:disabled {
    opacity: 0.3;
  }
}

.poBody {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.poPreview {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  gap: 12px;
  padding: 12px;
  overflow-x: auto;
  overflow-y: hidden;
  border-top: 1px solid rgba(0, 0, 0, 0.12);
  background: #f5f5f5;
}

.poPreviewItem {
  flex: none;

  >canvas {
    display: block;
    background: #ffffff;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
  }
}

.poPreviewLabel {
  height: 22px;
  font-size: 0.85rem;
}

.poRoll {
  flex: 2 1 0;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
  background: #e0e0e0;
}

.poRollContent {
  position: relative;
  // Without a tool a finger scrolls the roll; with one it cuts or sets marks.
  touch-action: pan-x;
  user-select: none;

  &.poWithTool {
    touch-action: none;

    .poHole,
    .poHoleEdge,
    .poMark {
      pointer-events: none;
    }
  }
}

.poRollStep {
  position: absolute;

  >canvas {
    display: block;
    background: #ffffff;
  }
}

// Above the page, so the step's box is the page's.
.poStepLabel {
  position: absolute;
  left: 0;
  bottom: 100%;
  height: 24px;
  line-height: 24px;
  font-size: 0.85rem;
  white-space: nowrap;
}

.poHole,
.poGap,
.poEndZone,
.poCutPreview {
  position: absolute;
}

.poEndZone {
  z-index: 1;
  pointer-events: none;
  background: rgba(158, 158, 158, 0.35);
}

.poHole {
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(97, 97, 97, 0.7);
  color: #ffffff;
  font-weight: 500;
  overflow: hidden;

  &.poSelected {
    outline: 3px solid #ff9800;
  }
}

.poGap {
  z-index: 1;
  pointer-events: none;
  background: rgba(229, 57, 53, 0.3);
  border-top: 2px solid #e53935;
  border-bottom: 2px solid #e53935;
}

.poCutPreview {
  z-index: 2;
  pointer-events: none;
  background: rgba(97, 97, 97, 0.45);
}

.poMark {
  position: absolute;
  z-index: 3;
  height: 48px;
  touch-action: none;

  &.poSelected .poMarkLine {
    box-shadow: 0 0 0 3px rgba(255, 152, 0, 0.7);
  }

  // Pale: under a hole (not tappable, the hole lies above) or past the end (tappable, to delete it).
  &.poMarkInactive {
    opacity: 0.35;
  }

  &[data-inactive="hole"] {
    pointer-events: none;
  }
}

.poMarkLine {
  position: absolute;
  left: 0;
  right: 0;
  top: 23px;
  height: 2px;
  background: #1D9E75;
}

.poHoleEdge {
  position: absolute;
  z-index: 4;
  width: 96px;
  height: 48px;
  touch-action: none;
  display: flex;
  align-items: center;
  justify-content: center;
}

.poHoleEdgeGrip {
  width: 64px;
  height: 10px;
  border-radius: 5px;
  background: #424242;
}

.poDelete {
  position: absolute;
  z-index: 5;
}
</style>
