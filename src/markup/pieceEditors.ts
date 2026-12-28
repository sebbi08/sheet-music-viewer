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
  /** The page has a picture (from any render run); a piece of a page that has none gets no editor. */
  drawn(page: number): boolean;
  onObjectAdded(editor: PieceEditor, object: fabric.FabricObject): void;
  /** The editor holds the page's marks as `jsonFor` gave them (also: none); called after every load. */
  onLoaded?(editor: PieceEditor): void;
  /** fabric added, removed or changed an object of the editor outside a load (e.g. a control's action). */
  onChange?(editor: PieceEditor): void;
}

interface Slot {
  editor: PieceEditor;
  /** Aborts the load running into the canvas; a newer load or removing the editor ends the older one. */
  loading: AbortController | null;
  /** Its page's marks changed while it was kept hidden: loaded again before it shows. */
  stale: boolean;
}

/**
 * Editors of pieces that left the screen, and those prepared for the next and the previous mark (`prepare`), are kept
 * hidden, this many (the most recent): turning there, also back or by a jump of the play order, only places them
 * instead of loading the marks.
 */
export const KEPT_EDITORS = 16;

const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height;
/**
 * The slot's editor can show `box`: same page at the same size. Its canvas size may differ (zoomed it is the screen
 * band's): placing resizes it, its marks stay.
 */
const fitsBox = (slot: Slot, box: PieceBox) =>
  slot.editor.box.page === box.page && sameSize(slot.editor.box.scene, box.scene);

export class PieceEditors {
  private slots: Slot[] = [];
  /** Editors kept hidden (not in the layer), the most recently hidden last. */
  private kept: Slot[] = [];

  constructor(private readonly opts: PieceEditorsOptions) {}

  /**
   * Gives every piece of a drawn page an editor: an editor of the same page and size is reused (placed, resized for a
   * zoom, not loaded again unless its page's marks changed meanwhile), shown ones first, then kept ones; the rest are
   * created and loaded. Editors of pieces no longer shown are kept hidden, or removed when their page now has another
   * size. Resolves when the editors are loaded.
   */
  async show(boxes: PieceBox[], view: ZoomView, screen: Size): Promise<void> {
    const free = [...this.slots];
    const kept = [...this.kept];
    const next: Slot[] = [];
    const loads: Promise<void>[] = [];
    for (const box of boxes) {
      if (!this.opts.drawn(box.page)) continue;
      const geometry = editorGeometry(box, view, screen);
      const fits = (slot: Slot) => fitsBox(slot, box);
      let slot: Slot | undefined;
      let at = free.findIndex((s) => fits(s) && s.editor.box.index === box.index);
      if (at < 0) at = free.findIndex(fits);
      if (at >= 0) {
        [slot] = free.splice(at, 1);
      } else {
        // The most recently hidden one first.
        at = kept.findLastIndex(fits);
        if (at >= 0) [slot] = kept.splice(at, 1);
      }
      if (slot) {
        slot.editor.box = box;
        if (slot.stale) loads.push(this.load(slot));
      } else {
        slot = this.create(box, geometry.canvas);
        loads.push(this.load(slot));
      }
      place(slot.editor, geometry);
      next.push(slot);
    }
    // An editor of a page shown now at another size never fits again.
    const outdated = (slot: Slot) =>
      boxes.some((box) => box.page === slot.editor.box.page && !sameSize(box.scene, slot.editor.box.scene));
    for (const slot of free) {
      if (outdated(slot)) this.remove(slot);
      else this.hide(slot, kept);
    }
    for (const slot of kept.filter(outdated)) this.remove(slot);
    this.kept = kept.filter((slot) => !outdated(slot));
    while (this.kept.length > KEPT_EDITORS) this.remove(this.kept.shift() as Slot);
    this.slots = next;
    // In piece order: the first editor of a page belongs to its first piece, the one the page's own wrapper shows.
    const { layer } = this.opts;
    next.forEach((slot, i) => {
      const at = layer.children[i] ?? null;
      if (at !== slot.editor.element) layer.insertBefore(slot.editor.element, at);
    });
    await Promise.all(loads);
  }

  /**
   * Gives the pieces of `boxes` (those of the next and the previous mark) hidden editors with their marks loaded, so a
   * turn there only places them; a piece that an editor on screen or one kept already fits needs none. Resolves when
   * they are loaded.
   */
  async prepare(boxes: PieceBox[], view: ZoomView, screen: Size): Promise<void> {
    const used = new Set<Slot>();
    const loads: Promise<void>[] = [];
    for (const box of boxes) {
      if (!this.opts.drawn(box.page)) continue;
      const geometry = editorGeometry(box, view, screen);
      const fits = (slot: Slot) => !used.has(slot) && fitsBox(slot, box);
      const found = this.slots.find(fits) ?? this.kept.find(fits);
      if (found) {
        used.add(found);
        // A hidden one gets its canvas size now (e.g. it was kept at 1x and the sheet is zoomed), not on the turn.
        if (this.kept.includes(found)) resize(found.editor.canvas, geometry.canvas);
        if (found.stale) loads.push(this.load(found));
        continue;
      }
      const slot = this.create(box, geometry.canvas);
      place(slot.editor, geometry);
      this.kept.push(slot);
      used.add(slot);
      loads.push(this.load(slot));
    }
    while (this.kept.length > KEPT_EDITORS) this.remove(this.kept.shift() as Slot);
    await Promise.all(loads);
  }

  editors(): PieceEditor[] {
    return this.slots.map((slot) => slot.editor);
  }

  /**
   * A load of the editor's marks is running: what is on its canvas now is replaced when it ends, so nothing may be put
   * there meanwhile (e.g. a mark dropped onto it).
   */
  isLoading(editor: PieceEditor): boolean {
    return [...this.slots, ...this.kept].some((slot) => slot.editor === editor && slot.loading !== null);
  }

  /** The editor of `canvas`, shown or kept hidden; undefined once it was removed. */
  find(canvas: fabric.Canvas): PieceEditor | undefined {
    return [...this.slots, ...this.kept].find((slot) => slot.editor.canvas === canvas)?.editor;
  }

  editorsOf(page: number): PieceEditor[] {
    return this.editors().filter((editor) => editor.box.page === page);
  }

  /**
   * Loads the page's marks again into each of its editors shown but `except` (e.g. the page was drawn or changed);
   * its hidden editors are loaded again when they show.
   */
  async reloadPage(page: number, except?: PieceEditor): Promise<void> {
    for (const slot of this.kept) if (slot.editor.box.page === page) slot.stale = true;
    await Promise.all(
      this.slots.filter((slot) => slot.editor.box.page === page && slot.editor !== except).map((slot) => this.load(slot)),
    );
  }

  dispose(): void {
    for (const slot of [...this.slots, ...this.kept]) this.remove(slot);
    this.slots = [];
    this.kept = [];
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
    // At 1x the marks draw from fabric's object cache, exactly as the read-only overlay drew them (spec: the same
    // pixels); zoomed they are drawn directly, as a cached object is limited in size and turns blurry.
    canvas.on("before:render", () => {
      const cached = canvas.getZoom() <= 1;
      for (const object of canvas.getObjects()) setObjectCaching(object, cached);
    });
    // Only now: fabric gives the upper canvas the lower one's classes, and only the lower one is the markup layer.
    lower.classList.add("pageCanvas", "overlayCanvas");
    lower.setAttribute("data-page-overlay", String(box.page));
    const editor: PieceEditor = { box, canvas, element };
    const slot: Slot = { editor, loading: null, stale: false };
    canvas.on("object:added", ({ target }) => {
      this.opts.onObjectAdded(editor, target);
      if (!slot.loading) this.opts.onChange?.(editor);
    });
    canvas.on("object:removed", () => {
      if (!slot.loading) this.opts.onChange?.(editor);
    });
    canvas.on("object:modified", () => {
      if (!slot.loading) this.opts.onChange?.(editor);
    });
    return slot;
  }

  private async load(slot: Slot): Promise<void> {
    slot.loading?.abort();
    const loading = new AbortController();
    slot.loading = loading;
    slot.stale = false;
    const { canvas, box } = slot.editor;
    try {
      const json = this.opts.jsonFor(box.page, box.scene);
      if (json) {
        // Symbols drawn before the music font is loaded would keep the fallback font.
        await loadMarkupFonts();
        if (loading.signal.aborted) return;
        await canvas.loadFromJSON(json, undefined, { signal: loading.signal });
      } else {
        canvas.clear();
      }
    } catch (e: unknown) {
      if (!loading.signal.aborted) console.warn(`Could not show the marks of page ${box.page}`, e);
      return;
    } finally {
      if (slot.loading === loading && !loading.signal.aborted) slot.loading = null;
    }
    if (loading.signal.aborted) return;
    canvas.renderAll();
    this.opts.onLoaded?.(slot.editor);
  }

  /** Takes the editor off the screen but keeps it and its marks (the most recently hidden last). */
  private hide(slot: Slot, kept: Slot[]): void {
    slot.editor.canvas.discardActiveObject();
    slot.editor.element.remove();
    kept.push(slot);
  }

  private remove(slot: Slot): void {
    slot.loading?.abort();
    slot.editor.element.remove();
    void slot.editor.canvas.dispose();
  }
}

/**
 * A picture of `object` (a mark or a multi-selection of an editor) at `scale` CSS px per canvas point, sharp for the
 * screen's pixel ratio, with its CSS size set: the ghost that follows a finger dragging a selection off its piece.
 */
export function objectPicture(object: fabric.FabricObject, scale: number): HTMLCanvasElement {
  const ratio = window.devicePixelRatio || 1;
  const picture = object.toCanvasElement({ multiplier: scale * ratio });
  picture.style.width = picture.width / ratio + "px";
  picture.style.height = picture.height / ratio + "px";
  return picture;
}

/**
 * Switches fabric's object cache on (fabric's default) or off for `object` and, in a group, for every object inside it
 * (a group without a cache lets each child cache itself). `toObject` does not serialize the flag.
 */
export function setObjectCaching(object: fabric.FabricObject, on: boolean): void {
  if (object.objectCaching !== on) {
    object.objectCaching = on;
    object.dirty = true;
  }
  if (object instanceof fabric.Group) object.getObjects().forEach((child) => setObjectCaching(child, on));
}

/** Zooming in or out: the canvas changes size, its objects stay (no load). */
function resize(canvas: fabric.Canvas, size: Size): void {
  if (canvas.width !== size.width || canvas.height !== size.height) canvas.setDimensions(size);
}

/** Places and cuts the editor's element like the page wrapper of its piece; zoomed it spans the screen band. */
function place(editor: PieceEditor, geometry: EditorGeometry): void {
  const { element, canvas, box } = editor;
  resize(canvas, geometry.canvas);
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
