import * as fabric from "fabric";
import { createGestureTracker, type PointerKind } from "./editGestures";
import { isZoomed, type Point, type Size, viewForWheel, type ZoomView } from "./editZoom";
import type { PieceEditor } from "./pieceEditors";
import { createPressTracker, LONG_PRESS_MS, type PressEvent } from "./pressGestures";

/**
 * Input on the marks of the sheet without a pen mode (spec 2026-12-28-always-on-editing, „Grundzustand“). Points are
 * screen coordinates: CSS px relative to the layer (it covers `#sheetViewerWrapper`).
 */
export interface SheetInputOptions {
  /** `.pieceEditors`: the editors' elements are in it; it covers the sheet. */
  layer: HTMLElement;
  /** `#sheetViewerWrapper`: two fingers and the wheel zoom anywhere on it, also beside the pages. */
  surface: HTMLElement;
  /** The editor of the drawn piece under the point; null on a strip, seam, the roll end or beside the pages. */
  editorAt(at: Point): PieceEditor | null;
  /** The sheet's view (spec „Zoom“); its points are those of the screen band (`bandLeft`), its size `screen`. */
  view(): ZoomView;
  screen(): Size;
  /** Where the screen band (the widest page on screen) begins, CSS px from the layer's left edge. */
  bandLeft(): number;
  /** Zooming works now (not in the overview of the play order). */
  zoomable(): boolean;
  /** Shows the sheet at `view` (the viewer clamps it, and zooms only once the pieces can be shown sharply). */
  applyView(view: ZoomView): void;
  /** Marks may be selected and changed now (every page drawn, the check returned without a block, settings loaded). */
  editable(): boolean;
  /**
   * The pen is on (spec „Stift“) and may draw now: one finger, the mouse or a stylus on an editor goes to fabric, which
   * draws there (`isDrawingMode`); the stroke belongs to the piece where it began. No long press, no selection.
   */
  drawing(): boolean;
  /**
   * While the pen is on: a stroke on `editor` would be kept and saved (its marks were loaded and no load of them is
   * running). Otherwise a press there draws nothing (a load would drop the stroke, or it would never be saved) and does
   * not turn either.
   */
  mayDraw(editor: PieceEditor): boolean;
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
  /** Ends a running gesture (a drag goes back, a stroke is kept) and disconnects everything. */
  detach(): void;
  /**
   * Ends a running gesture: a drag goes back (`onDragCancel`), a stroke is ended and kept, a pinch stops; the fingers do
   * nothing more until they lift.
   */
  abort(): void;
}

/**
 * How far (CSS px) and how late (ms) a touchstart may come after a pointer's pointerdown to be that pointer's touch.
 * Chromium dispatches both for the same contact, right after each other and at the same point; on Windows a pen on the
 * page also arrives as pen pointer events plus touch events (its touches carry no `touchType`), and fabric draws from
 * those touch events.
 */
const POINTER_TOUCH_DISTANCE = 2;
const POINTER_TOUCH_DELAY_MS = 100;

let endingFabricInput = false;

/**
 * True while fabric handles the touchend (or mouseup) of our own that ends its input for a gesture, a cancelled finger
 * or `abort`. It is no tap: fabric would call the mouse-up action of a control under the finger (delete, clone, edit
 * text), so those actions check this and do nothing.
 */
export const isEndingFabricTouch = (): boolean => endingFabricInput;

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

/**
 * One pointer from down to up: classified by the tracker (`tracked`), or left to fabric: a control of the selection
 * (`control`) or, while the pen is on, a stroke (`draw`).
 */
interface Press {
  pointerId: number;
  pointerType: string;
  kind: "tracked" | "control" | "draw";
  /** The editor under the down point. */
  editor: PieceEditor | null;
  /** On the selection: a move drags it at once, a quick release deselects it. */
  onSelection: boolean;
  /** Something was selected at the down: a slow tap whose long press took the selection away does nothing more. */
  hadSelection: boolean;
  /** The long press selected something (a release does nothing). */
  selected: boolean;
  /** A drag of this press may do something (it started on the selection, or after a long press while editable). */
  mayDrag: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  downAt: number;
  /** Where (client px) and when (event time) it went down, and where it is now. */
  downClient: Point;
  downStamp: number;
  client: Point;
  /** The touch of this pointer that reached fabric (its touchstart was let through); null: none. */
  touchId: number | null;
  /** fabric got this pointer's mousedown. */
  mouseSeen: boolean;
  /** A stroke ended by us (a gesture, `abort`, a cancelled pointer): fabric follows this pointer no more. */
  ended: boolean;
}

/**
 * Connects the sheet's input (spec „Grundzustand“, „Wann Bearbeiten gesperrt ist“): every pointer on an editor (finger,
 * mouse, stylus alike) goes to the press tracker, and its mouse and touch events are kept from fabric, so fabric
 * never selects, moves or draws on its own; only a pointer on a control of the selection goes to fabric untouched
 * (delete, clone, edit, scale), which then changes the object itself. A tap turns or deselects (`onTap`), a long press
 * selects (`onLongPress`), and a drag after it or on the selection moves it or draws a selection rectangle. A second
 * pointer ends the gesture. While the pen is on (`drawing`), a pointer on an editor goes to fabric instead, which draws
 * (spec „Stift“); fabric gets only that pointer's own mouse and touch events. Two fingers anywhere on the sheet zoom and
 * pan it (`createGestureTracker`, spec „Zoom“: the first finger's drag goes back, its stroke is ended and, if younger
 * than `DISCARD_WINDOW_MS`, undone; the pen never starts a gesture, fingers landing while it is down do nothing);
 * Ctrl + wheel zooms, the wheel alone and Shift + wheel pan only while zoomed. Returns the functions that abort a
 * gesture and disconnect.
 */
export function attachSheetInput(opts: SheetInputOptions): SheetInput {
  const { layer, surface } = opts;
  const tracker = createPressTracker();
  let press: Press | null = null;
  const gestures = createGestureTracker(opts.view, opts.screen);
  /** Touches and pens down that the gesture tracker follows, with their kind. */
  const tracked = new Map<number, PointerKind>();
  /**
   * Pointers the gesture tracker took (the second finger of a pinch, fingers it blocks, a finger that resumes one, and
   * every pointer down when a gesture was aborted), with their kind: they are no press and no tap, until they lift.
   */
  const gestureOwned = new Map<number, PointerKind>();
  const doc = layer.ownerDocument;
  const win = doc.defaultView as Window & typeof globalThis;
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
  /** The point in the screen band, as the sheet's view takes it. */
  const bandPointOf = (event: { clientX: number; clientY: number }): Point => {
    const at = pointOf(event);
    return { x: at.x - opts.bandLeft(), y: at.y };
  };
  const kindOf = (pointerType: string): PointerKind =>
    pointerType === "touch" ? "touch" : pointerType === "pen" ? "pen" : "mouse";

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
        // After a long press that selected nothing (also while editing is blocked) it is a slow tap; with a selection
        // it only deselects: the long press beside it deselected already, so nothing more happens. A quick release on
        // the selection is a tap there (it deselects), a long one keeps it.
        if (current.selected || (current.hadSelection && !opts.selection())) break;
        if (current.onSelection && performance.now() - current.downAt >= LONG_PRESS_MS) break;
        opts.onTap(event.at, clientXOf(event.at));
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

  function newPress(event: PointerEvent, kind: Press["kind"], editor: PieceEditor | null, onSelection: boolean): Press {
    const client = { x: event.clientX, y: event.clientY };
    return {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      kind,
      editor,
      onSelection,
      hadSelection: false,
      selected: kind === "control",
      mayDrag: kind === "tracked" && onSelection,
      timer: null,
      downAt: performance.now(),
      downClient: client,
      downStamp: event.timeStamp,
      client,
      touchId: null,
      mouseSeen: false,
      ended: false,
    };
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // A finger of a pinch (or one the pinch blocks, e.g. while the pen is down) presses nothing.
    if (gestureOwned.has(event.pointerId)) return;
    if (press) {
      if (event.pointerId === press.pointerId || (event.isPrimary && event.pointerType === press.pointerType)) {
        // The up of the old press never reached the document (its editor left the page meanwhile): it is over.
        drop();
      } else if (event.pointerType === "pen" && press.kind === "draw" && press.pointerType !== "pen") {
        // The pen lands while a finger draws: the finger's stroke ends and stays, the pen draws.
        endDraw(press, false);
        press = null;
      } else {
        // A second pointer: the gesture of the first one ends (two fingers zoom, later).
        abort();
        return;
      }
    }
    const at = pointOf(event);
    const editor = opts.editorAt(at);
    if (editor && opts.drawing()) {
      press = newPress(event, "draw", editor, false);
      // fabric gets none of its events: no stroke, and no turn either.
      if (!opts.mayDraw(editor)) press.ended = true;
      return;
    }
    const selection = opts.editable() ? opts.selection() : null;
    let onSelection = false;
    // Only on the selection's own piece: a control there that its piece cuts away (beside a seam or the strip) is none.
    if (selection && editor === selection.editor) {
      const { canvas } = selection.editor;
      const active = canvas.getActiveObject();
      if (active?.findControl(canvas.getViewportPoint(event), event.pointerType === "touch")) {
        press = newPress(event, "control", editor, true);
        return;
      }
      onSelection = !!active && hitsObject(active, canvas.getScenePoint(event), canvas.getZoom());
    }
    press = newPress(event, "tracked", editor, onSelection);
    press.hadSelection = selection !== null;
    tracker.down(at, press.downAt, { dragAtOnce: onSelection });
    if (!onSelection) armTimer(press);
  }

  function onPointerMove(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    if (event.pointerType === "pen" && event.buttons === 0) {
      // A hovering pen is up, even if its pointerup never arrived (e.g. its editor left the page): the press is over.
      drop();
      return;
    }
    press.client = { x: event.clientX, y: event.clientY };
    if (press.kind !== "tracked") return;
    handle(tracker.move(pointOf(event), performance.now()));
  }

  function onPointerUp(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return;
    // A stroke or a control ends in fabric by the pointer's own touchend or mouseup.
    if (press.kind === "tracked") {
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
    if (press.kind === "tracked") {
      stopTimer();
      handle(tracker.cancel());
    } else if (press.kind === "draw") {
      // fabric listens to no touchcancel: a cancelled finger would leave it in the middle of its stroke.
      endDraw(press, false);
    }
    press = null;
  }

  /**
   * fabric reads mouse and touch events (not pointer events): only those of the press it handles reach it, the rest
   * stop at the layer. A pointer's own down comes first, so `press` already says where it goes; its mousedown is the
   * first after it, its touchstart the one at its point right after it (`POINTER_TOUCH_DISTANCE`, a pen's on Windows
   * too), and only on the press's own editor (no other piece's fabric takes it over). Another finger's touchstart never
   * reaches fabric, so it can neither draw nor end a stroke there.
   */
  function keepFromFabric(event: Event): void {
    if (press && press.kind !== "tracked" && !press.ended && onOwnEditor(press, event) && ownEvent(press, event)) return;
    event.stopPropagation();
  }

  function onOwnEditor(current: Press, event: Event): boolean {
    return event.target instanceof win.Node && !!current.editor?.element.contains(event.target);
  }

  function ownEvent(current: Press, event: Event): boolean {
    if (event.type === "mousedown") {
      if (current.pointerType === "touch" || current.mouseSeen) return false;
      current.mouseSeen = true;
      return true;
    }
    if (current.touchId !== null || !("changedTouches" in event)) return false;
    const touch = Array.from((event as TouchEvent).changedTouches).find(
      (t) =>
        Math.abs(t.clientX - current.downClient.x) <= POINTER_TOUCH_DISTANCE &&
        Math.abs(t.clientY - current.downClient.y) <= POINTER_TOUCH_DISTANCE &&
        event.timeStamp - current.downStamp <= POINTER_TOUCH_DELAY_MS,
    );
    if (!touch) return false;
    current.touchId = touch.identifier;
    return true;
  }

  /**
   * Ends fabric's stroke of `current` as if its pointer lifted where it is now (a touchend or a mouseup of our own, for
   * fabric's listener on the document); `discard` takes the stroke away again (a young first finger of a pinch).
   */
  function endDraw(current: Press, discard: boolean): void {
    if (current.kind !== "draw" || current.ended || !current.editor) return;
    current.ended = true;
    const { canvas } = current.editor;
    const upper = canvas.upperCanvasEl;
    let path: fabric.FabricObject | undefined;
    const off = canvas.on("path:created", (event) => {
      path = event.path;
    });
    endingFabricInput = true;
    try {
      const { x: clientX, y: clientY } = current.client;
      if (current.touchId !== null && typeof win.TouchEvent === "function") {
        const init = { identifier: current.touchId, target: upper, clientX, clientY };
        // Chromium takes only Touch objects; jsdom has none and takes plain ones.
        const touch = typeof win.Touch === "function" ? new win.Touch(init) : (init as unknown as Touch);
        upper.dispatchEvent(
          new win.TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [touch] }),
        );
      } else if (current.mouseSeen) {
        upper.dispatchEvent(new win.MouseEvent("mouseup", { bubbles: true, cancelable: true, clientX, clientY, button: 0 }));
      }
    } finally {
      endingFabricInput = false;
      off();
    }
    if (discard && path) {
      canvas.remove(path);
      canvas.requestRenderAll();
    }
  }

  /** Ends the press without a result (a drag goes back, a stroke stays), as if it had been cancelled. */
  function drop(): void {
    if (press?.kind === "tracked") {
      stopTimer();
      handle(tracker.cancel());
    } else if (press?.kind === "draw") {
      endDraw(press, false);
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

  /**
   * Ends the press running: a drag goes back (also a control's), a stroke is ended and kept; the finger stays down but
   * its moves and release do nothing.
   */
  function abortPress(): void {
    if (press?.kind === "draw") {
      endDraw(press, false);
      return;
    }
    if (press?.kind === "control") {
      returnControlDrag(press);
      return;
    }
    if (!press) return;
    stopTimer();
    handle(tracker.cancel());
    // The finger stays down: the tracker is idle, so its further moves and its release do nothing.
    press.mayDrag = false;
  }

  /**
   * A drag of a control of the selection (the move handle, a corner) ends as if it never began: the object goes back to
   * where it was at the down, and fabric announces no change (so nothing is committed when the selection goes).
   */
  function returnControlDrag(current: Press): void {
    const canvas = current.editor?.canvas;
    const transform = canvas?._currentTransform;
    if (!canvas || !transform) return;
    // Its position, size and angle at the down; `originX` / `originY` there are the transform's anchor, not the object's.
    const { originX: _anchorX, originY: _anchorY, ...original } = transform.original;
    transform.target.set(original);
    transform.target.setCoords();
    transform.actionPerformed = false;
    canvas.endCurrentTransform();
    canvas.requestRenderAll();
  }

  /** Ends a pinch running: the gesture tracker forgets the pointers down, they stay owned until they lift. */
  function abortGesture(): void {
    for (const [id, kind] of tracked) {
      gestures.up(id, performance.now());
      gestureOwned.set(id, kind);
    }
    tracked.clear();
  }

  function abort(): void {
    abortPress();
    abortGesture();
  }

  /** Every touch and pen on the sheet goes to the gesture tracker first (before the layer's own listener). */
  function onSurfaceDown(event: PointerEvent): void {
    const kind = kindOf(event.pointerType);
    if (kind === "mouse") return;
    // A pointer going down is a new one, also if its id repeats (a pen).
    gestureOwned.delete(event.pointerId);
    if (event.isPrimary) {
      // No other pointer of this kind is down: those still followed lost their up (e.g. their element left the page).
      for (const [id, other] of tracked) {
        if (other !== kind) continue;
        gestures.up(id, event.timeStamp);
        tracked.delete(id);
      }
      for (const [id, other] of gestureOwned) if (other === kind) gestureOwned.delete(id);
    }
    if (press?.kind === "control" && event.pointerId !== press.pointerId && !event.isPrimary) {
      // fabric drags a control of the selection: a second pointer starts no pinch until that finger lifts (fabric follows
      // only its first touch, so the drag goes on undisturbed); the pointer presses nothing until it lifts. A primary
      // one means the drag's up got lost: it goes on as usual and the layer drops the old press.
      gestureOwned.set(event.pointerId, kind);
      return;
    }
    tracked.set(event.pointerId, kind);
    const action = gestures.down(event.pointerId, kind, bandPointOf(event), event.timeStamp);
    if (action.kind === "pass") return;
    gestureOwned.set(event.pointerId, kind);
    if (action.kind !== "start") return;
    // The first finger's press ends: its stroke in fabric is ended and, young, undone (spec „Zoom“); a drag goes back.
    if (press?.kind === "draw") endDraw(press, action.discardFirst);
    else abortPress();
  }

  function onSurfaceMove(event: PointerEvent): void {
    if (!tracked.has(event.pointerId)) return;
    if (event.pointerType === "pen" && event.buttons === 0) {
      // A hovering pen is up, even if its pointerup never arrived.
      onSurfaceUp(event);
      return;
    }
    const action = gestures.move(event.pointerId, bandPointOf(event), event.timeStamp);
    if (action.kind === "view" && opts.zoomable()) opts.applyView(action.view);
  }

  function onSurfaceUp(event: PointerEvent): void {
    if (tracked.delete(event.pointerId)) gestures.up(event.pointerId, event.timeStamp);
    // The browser's click after a finger of a pinch is no tap either.
    if (gestureOwned.delete(event.pointerId)) swallowClick = true;
  }

  /**
   * Ctrl + wheel (also a trackpad pinch) zooms at the pointer, the wheel alone and Shift + wheel pan, only while zoomed;
   * otherwise the event is left alone.
   */
  function onWheel(event: WheelEvent): void {
    if (!opts.zoomable() || !Number.isFinite(event.deltaX) || !Number.isFinite(event.deltaY)) return;
    const view = opts.view();
    if (!event.ctrlKey && !isZoomed(view)) return;
    event.preventDefault();
    opts.applyView(viewForWheel(view, event, bandPointOf(event), opts.screen()));
  }

  const capture = { capture: true };
  // Before the layer's own listener: a press on the layer sets `swallowClick` again on its up.
  doc.addEventListener("pointerdown", onAnyPointerDown, capture);
  // Before the layer's own listener as well: a finger of a pinch presses nothing.
  surface.addEventListener("pointerdown", onSurfaceDown, capture);
  doc.addEventListener("pointermove", onSurfaceMove, capture);
  doc.addEventListener("pointerup", onSurfaceUp, capture);
  doc.addEventListener("pointercancel", onSurfaceUp, capture);
  surface.addEventListener("wheel", onWheel, { passive: false });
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
      surface.removeEventListener("pointerdown", onSurfaceDown, capture);
      doc.removeEventListener("pointermove", onSurfaceMove, capture);
      doc.removeEventListener("pointerup", onSurfaceUp, capture);
      doc.removeEventListener("pointercancel", onSurfaceUp, capture);
      surface.removeEventListener("wheel", onWheel);
      gestureOwned.clear();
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
