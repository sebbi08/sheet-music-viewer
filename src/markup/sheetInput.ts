import * as fabric from "fabric";
import type { Point, ZoomView } from "./editZoom";
import type { PieceEditor } from "./pieceEditors";
import { createPressTracker, LONG_PRESS_MS, type PressEvent } from "./pressGestures";

/**
 * Input on the marks of the sheet without a pen mode (spec 2026-12-28-always-on-editing, „Grundzustand“). Points are
 * screen coordinates: CSS px relative to the layer (it covers `#sheetViewerWrapper`).
 */
export interface SheetInputOptions {
  /** `.pieceEditors`: the editors' elements are in it; it covers the sheet. */
  layer: HTMLElement;
  /** The editor of the drawn piece under the point; null on a strip, seam, the roll end or beside the pages. */
  editorAt(at: Point): PieceEditor | null;
  view(): ZoomView;
  /** Marks may be selected and changed now (every page drawn, the check returned without a block, settings loaded). */
  editable(): boolean;
  selection(): { editor: PieceEditor; objects: fabric.FabricObject[] } | null;
  /** A short tap, or the release of a long press that selected nothing: turn, deselect or place. */
  onTap(at: Point, clientX: number): void;
  /** A long press on `editor`; true: something was selected (a drag moves it), false: a drag draws a rectangle. */
  onLongPress(editor: PieceEditor, at: Point): boolean;
  /** The finger moved on from `from` (the point reported last) in a drag: after a long press or on the selection. */
  onDragMove(at: Point, from: Point): void;
  onDragEnd(at: Point): void;
  /** The drag is over without its result (a second finger, `abort`): what it moved goes back. */
  onDragCancel(): void;
}

export interface SheetInput {
  /** Ends a running gesture (a drag goes back) and disconnects everything. */
  detach(): void;
  /** Ends a running gesture: a drag goes back (`onDragCancel`); the finger does nothing more until it lifts. */
  abort(): void;
}

/**
 * The point is on `object` as fabric hits it: its box plus its `padding` in screen px (a symbol's box around its
 * glyph, `tightenIconBounds`). `scene` is in the canvas's scene plane, `zoom` the canvas's view zoom.
 */
export function hitsObject(object: fabric.FabricObject, scene: Point, zoom: number): boolean {
  let coords = object.getCoords();
  const padding = object.padding / zoom;
  if (padding) {
    const [tl, tr, br, bl] = coords;
    const angle = Math.atan2(tr.y - tl.y, tr.x - tl.x);
    const cos = Math.cos(angle) * padding;
    const sin = Math.sin(angle) * padding;
    coords = [
      new fabric.Point(tl.x - (cos - sin), tl.y - (cos + sin)),
      new fabric.Point(tr.x + (cos + sin), tr.y - (cos - sin)),
      new fabric.Point(br.x + (cos - sin), br.y + (cos + sin)),
      new fabric.Point(bl.x - (cos + sin), bl.y + (cos - sin)),
    ];
  }
  return fabric.Intersection.isPointInPolygon(new fabric.Point(scene.x, scene.y), coords);
}

/** One pointer from down to up: classified by the tracker, or left to fabric (a control of the selection). */
interface Press {
  pointerId: number;
  pointerType: string;
  /** fabric handles it: the events reach the canvas untouched. */
  toFabric: boolean;
  /** The editor under the down point. */
  editor: PieceEditor | null;
  /** On the selection: a move drags it at once, a release is no tap. */
  onSelection: boolean;
  /** The long press selected something (a release does nothing). */
  selected: boolean;
  /** A drag of this press may do something (it started on the selection, or after a long press while editable). */
  mayDrag: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  downAt: number;
}

/**
 * Connects the sheet's input (spec „Grundzustand“, „Wann Bearbeiten gesperrt ist“): every pointer on an editor (finger,
 * mouse, stylus alike) goes to the press tracker, and its mouse and touch events are kept from fabric, so fabric
 * never selects, moves or draws on its own; only a pointer on a control of the selection goes to fabric untouched
 * (delete, clone, edit, scale), which then changes the object itself. A tap turns or deselects (`onTap`), a long press
 * selects (`onLongPress`), and a drag after it or on the selection moves it or draws a selection rectangle. A second
 * pointer ends the gesture (zooming comes later). Returns the functions that abort a gesture and disconnect.
 */
export function attachSheetInput(opts: SheetInputOptions): SheetInput {
  const { layer } = opts;
  const tracker = createPressTracker();
  let press: Press | null = null;
  const doc = layer.ownerDocument;
  const win = doc.defaultView as Window;
  /**
   * The browser's click after a press on the layer: the press was handled already (`onTap`), so the click never
   * reaches the sheet's own click handler, also when it lands beside the editor (the common ancestor of down and up).
   * Cleared by the next pointer down anywhere (a press without a click, e.g. a long touch).
   */
  let swallowClick = false;

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const rect = layer.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const clientXOf = (at: Point) => at.x + layer.getBoundingClientRect().left;

  function handle(event: PressEvent): void {
    const current = press;
    if (!current) return;
    switch (event.kind) {
      case "tap":
        opts.onTap(event.at, clientXOf(event.at));
        break;
      case "longPress":
        if (current.editor && opts.editable()) {
          current.selected = opts.onLongPress(current.editor, event.at);
          current.mayDrag = true;
        }
        break;
      case "release":
        // After a long press that selected nothing (also while editing is blocked) it is a slow tap; on the
        // selection it keeps it.
        if (!current.selected && !current.onSelection) opts.onTap(event.at, clientXOf(event.at));
        break;
      case "dragMove":
        if (current.mayDrag) opts.onDragMove(event.at, event.from);
        break;
      case "dragEnd":
        if (current.mayDrag) opts.onDragEnd(event.at);
        break;
      case "cancel":
        if (event.wasDragging && current.mayDrag) opts.onDragCancel();
        break;
      case "none":
        break;
    }
  }

  function stopTimer(): void {
    if (press?.timer) clearTimeout(press.timer);
    if (press) press.timer = null;
  }

  /** Ticks the tracker once the press is old enough; again if the timer came a little early. */
  function armTimer(current: Press): void {
    const wait = Math.max(0, LONG_PRESS_MS - (performance.now() - current.downAt));
    current.timer = setTimeout(() => {
      if (press !== current) return;
      current.timer = null;
      const event = tracker.tick(performance.now());
      if (event.kind === "none" && performance.now() - current.downAt < LONG_PRESS_MS) armTimer(current);
      else handle(event);
    }, wait);
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (press) {
      if (event.pointerId === press.pointerId || (event.isPrimary && event.pointerType === press.pointerType)) {
        // The up of the old press never reached the document (its editor left the page meanwhile): it is over.
        drop();
      } else {
        // A second pointer: the gesture of the first one ends (two fingers zoom, later).
        abort();
        return;
      }
    }
    const at = pointOf(event);
    const now = performance.now();
    const editor = opts.editorAt(at);
    const selection = opts.editable() ? opts.selection() : null;
    let onSelection = false;
    if (selection) {
      const { canvas } = selection.editor;
      const active = canvas.getActiveObject();
      if (active?.findControl(canvas.getViewportPoint(event), event.pointerType === "touch")) {
        press = { pointerId: event.pointerId, pointerType: event.pointerType, toFabric: true, editor, onSelection: true, selected: true, mayDrag: false, timer: null, downAt: now };
        return;
      }
      onSelection = editor === selection.editor && !!active && hitsObject(active, canvas.getScenePoint(event), canvas.getZoom());
    }
    press = { pointerId: event.pointerId, pointerType: event.pointerType, toFabric: false, editor, onSelection, selected: false, mayDrag: onSelection, timer: null, downAt: now };
    tracker.down(at, now, { dragAtOnce: onSelection });
    if (!onSelection) armTimer(press);
  }

  function onPointerMove(event: PointerEvent): void {
    if (!press || press.toFabric || event.pointerId !== press.pointerId) return;
    handle(tracker.move(pointOf(event), performance.now()));
  }

  function onPointerUp(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    if (!press.toFabric) {
      stopTimer();
      const now = performance.now();
      // The tracker needs the long press before the release (a late up alone is no tap).
      handle(tracker.tick(now));
      handle(tracker.up(now));
    }
    press = null;
    swallowClick = true;
  }

  function onPointerCancel(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    if (!press.toFabric) {
      stopTimer();
      handle(tracker.cancel());
    }
    press = null;
  }

  /**
   * fabric reads mouse and touch events (not pointer events): those of a press it does not handle stop at the layer.
   * A pointer's own down comes first, so `press` already says where it goes.
   */
  function keepFromFabric(event: Event): void {
    if (press?.toFabric) return;
    event.stopPropagation();
  }

  /** Ends the press without a result (a drag goes back), as if it had been cancelled. */
  function drop(): void {
    if (press && !press.toFabric) {
      stopTimer();
      handle(tracker.cancel());
    }
    press = null;
  }

  function onAnyPointerDown(): void {
    swallowClick = false;
  }

  function onClick(event: MouseEvent): void {
    if (!swallowClick) return;
    swallowClick = false;
    event.stopPropagation();
    event.preventDefault();
  }

  function abort(): void {
    if (!press || press.toFabric) return;
    stopTimer();
    handle(tracker.cancel());
    // The finger stays down: the tracker is idle, so its further moves and its release do nothing.
    press.mayDrag = false;
  }

  const capture = { capture: true };
  // Before the layer's own listener: a press on the layer sets `swallowClick` again on its up.
  doc.addEventListener("pointerdown", onAnyPointerDown, capture);
  layer.addEventListener("pointerdown", onPointerDown, capture);
  // On the document: a finger or the mouse may leave the editor during the press.
  doc.addEventListener("pointermove", onPointerMove, capture);
  doc.addEventListener("pointerup", onPointerUp, capture);
  doc.addEventListener("pointercancel", onPointerCancel, capture);
  layer.addEventListener("mousedown", keepFromFabric, capture);
  layer.addEventListener("touchstart", keepFromFabric, capture);
  win.addEventListener("click", onClick, capture);

  return {
    abort,
    detach() {
      abort();
      press = null;
      doc.removeEventListener("pointerdown", onAnyPointerDown, capture);
      layer.removeEventListener("pointerdown", onPointerDown, capture);
      doc.removeEventListener("pointermove", onPointerMove, capture);
      doc.removeEventListener("pointerup", onPointerUp, capture);
      doc.removeEventListener("pointercancel", onPointerCancel, capture);
      layer.removeEventListener("mousedown", keepFromFabric, capture);
      layer.removeEventListener("touchstart", keepFromFabric, capture);
      win.removeEventListener("click", onClick, capture);
    },
  };
}
