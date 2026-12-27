import * as fabric from "fabric";
import type { Size, ZoomView } from "./editZoom";
import { editorGeometry, type EditorGeometry, type PieceBox } from "./pieceGeometry";
import { loadMarkupFonts } from "./renderPng";

/**
 * One fabric canvas per piece of the roll on the screen (spec 2026-12-28-always-on-editing), in the page's canvas
 * points like the markup overlay it replaces: same pixel size, same CSS size, same JSON, so the marks look the same.
 */
export interface PieceEditor {
  box: PieceBox;
  canvas: fabric.Canvas;
  element: HTMLDivElement;
}

export interface PieceEditorsOptions {
  /** `.pieceEditors`: holds the editors' elements in piece order. */
  layer: HTMLElement;
  /** The page's marks as fabric JSON for a canvas of `scene` points (`fabricJsonForDisplay`); null without marks. */
  jsonFor(page: number, scene: Size): object | null;
  /** The page is drawn in the current render run; a piece of a page that is not gets no editor. */
  drawn(page: number): boolean;
  onObjectAdded(editor: PieceEditor, object: fabric.FabricObject): void;
}

interface Slot {
  editor: PieceEditor;
  /** Aborts the load running into the canvas; a newer load or removing the editor ends the older one. */
  loading: AbortController | null;
}

const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height;
const canvasSize = (canvas: fabric.Canvas): Size => ({ width: canvas.width, height: canvas.height });

export class PieceEditors {
  private slots: Slot[] = [];

  constructor(private readonly opts: PieceEditorsOptions) {}

  /**
   * Gives every piece of a drawn page an editor: an editor of the same page and size is kept (moved, not loaded
   * again), the rest are created and loaded, editors of pieces no longer shown are removed. Resolves when the new
   * editors are loaded.
   */
  async show(boxes: PieceBox[], view: ZoomView, screen: Size): Promise<void> {
    const free = [...this.slots];
    const next: Slot[] = [];
    const loads: Promise<void>[] = [];
    for (const box of boxes) {
      if (!this.opts.drawn(box.page)) continue;
      const geometry = editorGeometry(box, view, screen);
      const fits = (slot: Slot) =>
        slot.editor.box.page === box.page &&
        sameSize(slot.editor.box.scene, box.scene) &&
        sameSize(canvasSize(slot.editor.canvas), geometry.canvas);
      let at = free.findIndex((slot) => fits(slot) && slot.editor.box.index === box.index);
      if (at < 0) at = free.findIndex(fits);
      let slot: Slot;
      if (at >= 0) {
        [slot] = free.splice(at, 1);
        slot.editor.box = box;
      } else {
        slot = this.create(box, geometry.canvas);
        loads.push(this.load(slot));
      }
      place(slot.editor, geometry);
      next.push(slot);
    }
    for (const slot of free) this.remove(slot);
    this.slots = next;
    // In piece order: the first editor of a page belongs to its first piece, the one the page's own wrapper shows.
    const { layer } = this.opts;
    next.forEach((slot, i) => {
      const at = layer.children[i] ?? null;
      if (at !== slot.editor.element) layer.insertBefore(slot.editor.element, at);
    });
    await Promise.all(loads);
  }

  editors(): PieceEditor[] {
    return this.slots.map((slot) => slot.editor);
  }

  editorsOf(page: number): PieceEditor[] {
    return this.editors().filter((editor) => editor.box.page === page);
  }

  /** Loads the page's marks again into each of its editors but `except` (e.g. the page was drawn or changed). */
  async reloadPage(page: number, except?: PieceEditor): Promise<void> {
    await Promise.all(
      this.slots.filter((slot) => slot.editor.box.page === page && slot.editor !== except).map((slot) => this.load(slot)),
    );
  }

  dispose(): void {
    for (const slot of this.slots) this.remove(slot);
    this.slots = [];
  }

  private create(box: PieceBox, size: Size): Slot {
    const doc = this.opts.layer.ownerDocument;
    const element = doc.createElement("div");
    element.className = "pieceEditor";
    const lower = doc.createElement("canvas");
    lower.width = size.width;
    lower.height = size.height;
    element.appendChild(lower);
    // Its CSS size is set by fabric to the canvas size, as it was for the overlay (the truncated page size).
    const canvas = new fabric.Canvas(lower, { selection: false });
    // Only now: fabric gives the upper canvas the lower one's classes, and only the lower one is the markup layer.
    lower.classList.add("pageCanvas", "overlayCanvas");
    lower.setAttribute("data-page-overlay", String(box.page));
    const editor: PieceEditor = { box, canvas, element };
    canvas.on("object:added", ({ target }) => this.opts.onObjectAdded(editor, target));
    return { editor, loading: null };
  }

  private async load(slot: Slot): Promise<void> {
    slot.loading?.abort();
    const loading = new AbortController();
    slot.loading = loading;
    const { canvas, box } = slot.editor;
    const json = this.opts.jsonFor(box.page, box.scene);
    if (!json) {
      canvas.clear();
      return;
    }
    // Symbols drawn before the music font is loaded would keep the fallback font.
    await loadMarkupFonts();
    if (loading.signal.aborted) return;
    try {
      await canvas.loadFromJSON(json, undefined, { signal: loading.signal });
    } catch (e: unknown) {
      if (!loading.signal.aborted) console.warn(`Could not show the marks of page ${box.page}`, e);
      return;
    }
    if (loading.signal.aborted) return;
    slot.loading = null;
    canvas.renderAll();
  }

  private remove(slot: Slot): void {
    slot.loading?.abort();
    slot.editor.element.remove();
    void slot.editor.canvas.dispose();
  }
}

/** Places and cuts the editor's element like the page wrapper of its piece. */
function place(editor: PieceEditor, geometry: EditorGeometry): void {
  const { element, canvas, box } = editor;
  element.dataset.pieceEditor = String(box.index);
  element.dataset.page = String(box.page);
  element.style.top = geometry.top + "px";
  element.style.marginLeft = geometry.left + "px";
  element.style.width = geometry.cssSize.width + "px";
  element.style.height = geometry.cssSize.height + "px";
  element.style.clipPath = geometry.clip;
  const current = canvas.viewportTransform;
  if (geometry.viewportTransform.some((value, i) => value !== current[i])) {
    canvas.setViewportTransform([...geometry.viewportTransform]);
  }
}
