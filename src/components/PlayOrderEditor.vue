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

    <div class="poSection">
      <div class="poLabel">Seiten im PDF (antippen = hinten anhängen):</div>
      <div class="poPalette">
        <button v-for="page in pageCount" :key="page" type="button" class="poThumb" :data-testid="`po-page-${page}`"
          @click="setOrder(appendStep(order, page))">
          <canvas :ref="(el) => paint(el, page, thumbWidth(page, PALETTE_HEIGHT), PALETTE_HEIGHT)"
            :data-drawn-run="drawnRuns[page] ?? 0" :style="sizeStyle(thumbWidth(page, PALETTE_HEIGHT), PALETTE_HEIGHT)"></canvas>
          <span>{{ page }}</span>
        </button>
      </div>
    </div>

    <div class="poSection">
      <div class="poLabel">Reihenfolge (ziehen = verschieben, × = entfernen):</div>
      <div ref="orderRow" class="poOrderRow">
        <div v-for="(step, index) in order.steps" :key="index" class="poOrderStep" :class="dropClass(index)"
          :data-testid="`po-step-${index}`" :data-step-page="step.page" :style="stepDragStyle(index)"
          @pointerdown="onStepPointerDown($event, index)">
          <canvas :ref="(el) => paint(el, step.page, thumbWidth(step.page, ORDER_HEIGHT), ORDER_HEIGHT)"
            :data-drawn-run="drawnRuns[step.page] ?? 0" :style="sizeStyle(thumbWidth(step.page, ORDER_HEIGHT), ORDER_HEIGHT)"></canvas>
          <span>{{ step.page }}</span>
          <button type="button" class="poStepRemove" :data-testid="`po-step-remove-${index}`"
            :disabled="order.steps.length <= 1" @pointerdown.stop @click="setOrder(removeStep(order, index))">×</button>
        </div>
        <v-btn data-testid="po-reset" variant="outlined" @click="setOrder(normalizePlayOrder(defaultOrder))">
          Zurücksetzen
        </v-btn>
      </div>
    </div>

    <div ref="rollEl" class="poRoll" data-testid="po-roll">
      <div class="poRollContent" :class="{ poWithTool: tool !== null }" :style="{ height: contentHeight + 'px' }"
        @pointerdown="onRollPointerDown">
        <div v-for="(step, index) in order.steps" :key="index" class="poRollStep" :data-testid="`po-roll-step-${index}`"
          :style="{ top: boxes[index].top + 'px', height: boxes[index].height + 'px', width: LABEL_COLUMN + pageWidth + 'px' }">
          <div class="poStepLabel">Seite {{ step.page }}</div>
          <canvas :ref="(el) => paint(el, step.page, pageWidth, boxes[index]?.height ?? 0)"
            :data-drawn-run="drawnRuns[step.page] ?? 0" :style="sizeStyle(pageWidth, boxes[index].height)"></canvas>
        </div>
        <div v-for="(gap, index) in gapAreas" :key="'gap' + index" class="poGap" :style="areaStyle(gap.top, gap.bottom)">
        </div>
        <template v-for="(step, s) in order.steps" :key="'items' + s">
          <div v-for="(hole, h) in step.holes ?? []" :key="'hole' + h" class="poHole"
            :class="{ poSelected: isSelected('hole', s, h) }" :data-step="s" :data-hole="h"
            :style="areaStyle(displayY({ step: s, y: hole[0] }), displayY({ step: s, y: hole[1] }))">
            <span>übersprungen</span>
          </div>
          <template v-for="(hole, h) in step.holes ?? []" :key="'edges' + h">
            <div v-for="(edge, e) in EDGES" :key="edge" class="poHoleEdge" :data-step="s" :data-hole="h" :data-edge="edge"
              :style="{ top: displayY({ step: s, y: hole[e] }) - GRAB / 2 + 'px', left: LABEL_COLUMN + pageWidth - EDGE_GRIP + 'px' }">
              <div class="poHoleEdgeGrip"></div>
            </div>
          </template>
          <div v-for="(mark, m) in step.marks ?? []" :key="'mark' + m" class="poMark"
            :class="{ poSelected: isSelected('mark', s, m) }" :data-step="s" :data-mark="m"
            :style="{ top: displayY({ step: s, y: mark }) - GRAB / 2 + 'px', left: LABEL_COLUMN + 'px', width: pageWidth + 'px' }">
            <div class="poMarkLine"></div>
          </div>
        </template>
        <div v-if="cutPreview" class="poCutPreview" :style="areaStyle(cutPreview.top, cutPreview.bottom)"></div>
        <v-btn v-if="deleteAt !== null" class="poDelete" data-testid="po-delete" color="red" size="small"
          :style="{ top: deleteAt + 'px', left: LABEL_COLUMN + 8 + 'px' }" @click="deleteSelected">Löschen</v-btn>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import {
  buildRoll,
  gapViolations,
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
  /** The viewer's screen height (px), for the gap rule. */
  screenHeight: number;
  initial: PlayOrder;
  defaultOrder: PlayOrder;
  /** The stored order is damaged: saving replaces it (said in a hint). */
  replacesStored: boolean;
}>();
const emit = defineEmits<{ done: [order: PlayOrder]; cancel: [] }>();

const REPLACE_HINT = "Der gespeicherte Ablauf ist beschädigt und wird beim Speichern ersetzt.";
const GAP_HINT = "Zwischen zwei Blättermarken liegt mehr als ein Bildschirm. Bitte dort eine Blättermarke setzen.";
/** Left of each page in the roll: its label. */
const LABEL_COLUMN = 80;
const STEP_GAP = 16;
const ROLL_PADDING = 8;
/** Height of the grab area of a mark or hole edge (the line lies in its middle). */
const GRAB = 48;
/** Width of a hole edge's grip, at the right of the page. */
const EDGE_GRIP = 96;
const PALETTE_HEIGHT = 96;
const ORDER_HEIGHT = 72;
/** A finger that moves less than this (px) taps. */
const TAP_SLOP = 8;
/** The tallest page takes this share of the roll area's height, so about 1.5 pages show at once. */
const PAGE_SHARE_OF_ROLL = 0.6;
/** A finger this close (px) to the roll area's top or bottom edge, or beyond it, scrolls the roll while it drags. */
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
const rollEl = ref<HTMLDivElement | null>(null);
const orderRow = ref<HTMLDivElement | null>(null);
const rollWidth = ref(0);
const rollHeight = ref(0);
/** While a hole is being cut: the area so far (content px). */
const cutPreview = ref<{ top: number; bottom: number } | null>(null);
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

/** Every step as the whole page, one below the other: the tallest page 0.6 of the roll area high, at most as wide as it. */
const pageWidth = computed(() => {
  const full = Math.max(0, rollWidth.value - LABEL_COLUMN);
  let aspect = 0;
  for (let page = 1; page <= props.pageCount; page++) aspect = Math.max(aspect, aspectOf(page));
  return aspect > 0 && rollHeight.value > 0 ? Math.min(full, (PAGE_SHARE_OF_ROLL * rollHeight.value) / aspect) : full;
});
const boxes = computed(() => {
  let top = ROLL_PADDING;
  return order.value.steps.map((step) => {
    const box = { top, height: pageWidth.value * aspectOf(step.page) };
    top += box.height + STEP_GAP;
    return box;
  });
});
const contentHeight = computed(() => {
  const last = boxes.value[boxes.value.length - 1];
  return last ? last.top + last.height + ROLL_PADDING : 0;
});
/** Where a place of a step lies in the roll (content px). */
const displayY = (point: RollPoint) => {
  const box = boxes.value[point.step];
  return box ? box.top + point.y * box.height : 0;
};
const areaStyle = (top: number, bottom: number) => ({
  top: top + "px",
  height: Math.max(0, bottom - top) + "px",
  left: LABEL_COLUMN + "px",
  width: pageWidth.value + "px",
});

/** The order on the viewer's screen; ranges of more than a screen between two marks are shown red. */
const roll = computed(() => buildRoll(order.value, props.pageHeight, props.screenHeight));
const violations = computed(() => (props.screenHeight > 0 ? gapViolations(roll.value) : []));
const gapAreas = computed(() =>
  violations.value.map(({ from, to }) => ({
    top: displayY(rollPointAt(roll.value, from)),
    bottom: displayY(rollPointAt(roll.value, to)),
  })),
);

const isSelected = (kind: "hole" | "mark", step: number, index: number) =>
  selected.value?.kind === kind && selected.value.step === step && selected.value.index === index;
/** The „Löschen“ button's top, beside the selected hole (inside it) or mark (below its line). */
const deleteAt = computed(() => {
  const chosen = selected.value;
  const step = chosen ? order.value.steps[chosen.step] : undefined;
  if (!chosen || !step) return null;
  if (chosen.kind === "mark") {
    const mark = step.marks?.[chosen.index];
    return mark === undefined ? null : displayY({ step: chosen.step, y: mark }) + GRAB / 2 + 4;
  }
  const hole = step.holes?.[chosen.index];
  return hole === undefined ? null : displayY({ step: chosen.step, y: hole[0] }) + 8;
});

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

/** Draws the page with its markup into `el` at the given CSS size, once per page, size and render run of the page. */
function paint(el: unknown, page: number, width: number, height: number): void {
  if (!(el instanceof HTMLCanvasElement) || !(width > 0) || !(height > 0)) return;
  const ratio = window.devicePixelRatio || 1;
  const key = `${page}:${width}x${height}@${ratio}#${props.drawnRuns[page] ?? 0}`;
  if (painted.get(el) === key) return;
  painted.set(el, key);
  el.width = Math.round(width * ratio);
  el.height = Math.round(height * ratio);
  const context = el.getContext("2d");
  if (!context) return;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, el.width, el.height);
  for (const layer of props.pageLayers(page)) {
    if (layer.width > 0 && layer.height > 0) context.drawImage(layer, 0, 0, el.width, el.height);
  }
}

// --- the roll: from a finger to a place in a step ---

function stepBoxes(): DOMRect[] {
  return [...(rollEl.value?.querySelectorAll<HTMLElement>(".poRollStep") ?? [])].map((el) => el.getBoundingClientRect());
}

const shareIn = (box: DOMRect, clientY: number) => round3(clamp01((clientY - box.top) / box.height));

/** The step and share at a window y, from the step elements; between two steps the nearer edge. */
function pointAt(clientY: number): RollPoint | null {
  const list = stepBoxes();
  for (let i = 0; i < list.length; i++) {
    const box = list[i];
    if (clientY < box.top) {
      if (i === 0) return { step: 0, y: 0 };
      return clientY - list[i - 1].bottom < box.top - clientY ? { step: i - 1, y: 1 } : { step: i, y: 0 };
    }
    if (clientY <= box.bottom) return { step: i, y: shareIn(box, clientY) };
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
    const start = pointAt(event.clientY);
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

/** Applies a drag of `g` to the finger at `clientY`: edges and marks follow it live, a cut shows its area. */
function dragTo(g: RollGesture, clientY: number): void {
  if (g.kind === "edge") {
    const box = stepBoxes()[g.step];
    if (box) setOrder(setHoleEdge(g.base, g.step, g.hole, g.edge, shareIn(box, clientY)));
  } else if (g.kind === "mark") {
    const to = pointAt(clientY);
    // A place inside a hole is refused: the mark stays where it was.
    if (to) setOrder(moveMark(g.base, g.step, g.mark, to));
  } else if (g.kind === "cut") {
    const end = pointAt(clientY);
    if (end) {
      const [a, b] = [displayY(g.start), displayY(end)].sort((p, q) => p - q);
      cutPreview.value = { top: a, bottom: b };
    }
  }
}

function onRollPointerMove(event: PointerEvent): void {
  const g = gesture;
  if (!g || event.pointerId !== g.pointerId) return;
  if (!g.moved && Math.hypot(event.clientX - g.x, event.clientY - g.y) < TAP_SLOP) return;
  g.moved = true;
  dragTo(g, event.clientY);
  fingerY = event.clientY;
  if (edgeScrollTimer === undefined && edgeScrollStep() !== 0) {
    edgeScrollTimer = window.setInterval(edgeScrollTick, EDGE_SCROLL_TICK_MS);
  }
}

/** The last window y of the dragging finger, for the edge scroll (a resting finger sends no moves). */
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
  if (fingerY < box.top + EDGE_ZONE) return -into(box.top + EDGE_ZONE - fingerY);
  if (fingerY > box.bottom - EDGE_ZONE) return into(fingerY - (box.bottom - EDGE_ZONE));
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
  const before = el.scrollTop;
  el.scrollTop = before + step;
  if (el.scrollTop !== before) dragTo(g, fingerY);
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
      const end = pointAt(event.clientY);
      if (end) setOrder(cutHole(g.base, g.start, end));
    } else {
      dragTo(g, event.clientY);
    }
    return;
  }
  if (g.kind === "mark") selected.value = { kind: "mark", step: g.step, index: g.mark };
  else if (g.kind === "edge" || g.kind === "hole") selected.value = { kind: "hole", step: g.step, index: g.hole };
  else if (g.kind === "addMark") setOrder(addMark(order.value, g.start));
  else if (g.kind === "surface") selected.value = null;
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
  resizeObserver = new ResizeObserver(() => {
    rollWidth.value = el.clientWidth;
    rollHeight.value = el.clientHeight;
  });
  resizeObserver.observe(el);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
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

.poSection {
  padding: 6px 12px;
  border-bottom: 1px solid rgba(0, 0, 0, 0.12);
}

.poLabel {
  font-size: 0.85rem;
  margin-bottom: 4px;
}

.poPalette {
  display: flex;
  gap: 8px;
  overflow-x: auto;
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

.poOrderRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  max-height: 40vh;
  overflow-y: auto;
  // Room for the × buttons, which stick out at the top right of each step.
  padding: 10px 10px 0 0;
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

.poRoll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: #e0e0e0;
}

.poRollContent {
  position: relative;
  // Without a tool a finger scrolls the roll; with one it cuts or sets marks.
  touch-action: pan-y;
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
  left: 0;
  display: flex;

  >canvas {
    display: block;
    background: #ffffff;
  }
}

.poStepLabel {
  width: 80px;
  flex: none;
  padding: 4px 8px;
  font-size: 0.85rem;
}

.poHole,
.poGap,
.poCutPreview {
  position: absolute;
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
