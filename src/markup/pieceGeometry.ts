import type { Point, Size, ZoomView } from "./editZoom";
import { isZoomed } from "./editZoom";
import type { ScreenLayout } from "../playOrder";

/**
 * Where one piece of the roll lies on the screen. Screen coordinates are CSS px in the screen band: the strip of the
 * widest page on screen (centred in the sheet), from the sheet's top; a view zooms the band (`ZoomView`).
 */
export interface PieceBox {
  index: number;
  page: number;
  screenTop: number;
  srcTop: number;
  srcBottom: number;
  /** CSS size of the page. */
  displayed: Size;
  /**
   * Where the page's left edge lies in the screen band at zoom 1 (CSS px): the pages are centred, so a page narrower
   * than the widest on screen begins right of the band's left edge.
   */
  left: number;
  /** Page canvas points: `sceneSize(displayed)`. */
  scene: Size;
}

/** A screen band that is no piece (strip, seam, white past the roll end). */
export interface Band {
  top: number;
  height: number;
}

export type Transform = [number, number, number, number, number, number];

export interface EditorGeometry {
  canvas: Size;
  cssSize: Size;
  left: number;
  top: number;
  viewportTransform: Transform;
  clip: string;
}

const STRIP_HEIGHT = 5;
const SEAM_HALF = 2;

/** Page canvas points of a page displayed at `displayed` CSS px: what a canvas of that CSS size gets. */
export const sceneSize = (displayed: Size): Size => ({
  width: Math.trunc(displayed.width),
  height: Math.trunc(displayed.height),
});

/** The boxes of the layout's pieces; `bandWidth` is the screen band's width (the widest page), pages centred in it. */
export function pieceBoxes(layout: ScreenLayout, displayed: (page: number) => Size, bandWidth?: number): PieceBox[] {
  return layout.pieces.map((piece, index) => {
    const size = displayed(piece.page);
    return {
      index,
      page: piece.page,
      screenTop: piece.screenTop,
      srcTop: piece.srcTop,
      srcBottom: piece.srcBottom,
      displayed: size,
      left: bandWidth === undefined ? 0 : (bandWidth - size.width) / 2,
      scene: sceneSize(size),
    };
  });
}

/** The strip, the seams (±2 px) and the given white bands past the roll end. */
export function blankBands(layout: ScreenLayout, rollEnd: Band[]): Band[] {
  const bands: Band[] = [];
  if (layout.stripAt !== null) bands.push({ top: layout.stripAt, height: STRIP_HEIGHT });
  for (const seam of layout.seams) bands.push({ top: seam - SEAM_HALF, height: 2 * SEAM_HALF });
  return [...bands, ...rollEnd];
}

/** The screen point as it would lie without zoom. */
const unzoomed = (at: Point, view: ZoomView): Point => ({
  x: (at.x - view.x) / view.zoom,
  y: (at.y - view.y) / view.zoom,
});

/** The piece under the screen point, or null on a band, beside a page or outside every piece. */
export function pieceAt(boxes: PieceBox[], blanks: Band[], at: Point, view: ZoomView): PieceBox | null {
  const p = unzoomed(at, view);
  if (blanks.some((band) => p.y >= band.top && p.y < band.top + band.height)) return null;
  for (const box of boxes) {
    const height = box.srcBottom - box.srcTop;
    if (p.x < box.left || p.x >= box.left + box.displayed.width) continue;
    if (p.y >= box.screenTop && p.y < box.screenTop + height) return box;
  }
  return null;
}

export function screenToScene(box: PieceBox, at: Point, view: ZoomView): Point {
  const p = unzoomed(at, view);
  return {
    x: (p.x - box.left) * (box.scene.width / box.displayed.width),
    y: (p.y - box.screenTop + box.srcTop) * (box.scene.height / box.displayed.height),
  };
}

export function sceneToScreen(box: PieceBox, p: Point, view: ZoomView): Point {
  return {
    x: view.zoom * (p.x * (box.displayed.width / box.scene.width) + box.left) + view.x,
    y:
      view.zoom * (p.y * (box.displayed.height / box.scene.height) + box.screenTop - box.srcTop) +
      view.y,
  };
}

/**
 * Size, place, view transform and clip of the editor canvas of a piece: at zoom 1 the page's size (the element is
 * centred like the page), zoomed the size of the screen band `screen` (centred like the band) with the view in the
 * transform.
 */
export function editorGeometry(box: PieceBox, view: ZoomView, screen: Size): EditorGeometry {
  if (!isZoomed(view)) {
    return {
      canvas: box.scene,
      cssSize: box.displayed,
      left: 0,
      top: box.screenTop - box.srcTop,
      viewportTransform: [1, 0, 0, 1, 0, 0],
      clip: `inset(${box.srcTop}px 0px ${box.displayed.height - box.srcBottom}px 0px)`,
    };
  }
  const size = { width: Math.trunc(screen.width), height: Math.trunc(screen.height) };
  const top = view.y + view.zoom * box.screenTop;
  const bottom = screen.height - (view.y + view.zoom * (box.screenTop + box.srcBottom - box.srcTop));
  // Cut to the page sideways too: beside a page narrower than the band the sheet stays black (as at 1x), and marks
  // reaching past the page's edge stay cut like on the page-size canvas.
  const left = view.x + view.zoom * box.left;
  const right = screen.width - (view.x + view.zoom * (box.left + box.displayed.width));
  return {
    canvas: size,
    cssSize: size,
    left: 0,
    top: 0,
    viewportTransform: [
      view.zoom * (box.displayed.width / box.scene.width),
      0,
      0,
      view.zoom * (box.displayed.height / box.scene.height),
      view.zoom * box.left + view.x,
      view.zoom * (box.screenTop - box.srcTop) + view.y,
    ],
    clip: `inset(${top}px ${right}px ${bottom}px ${left}px)`,
  };
}

/** Factor for an object moved from one piece's scene to another's, so it keeps its size on the screen. */
export function moveScale(from: PieceBox, to: PieceBox): { sx: number; sy: number } {
  return {
    sx: from.displayed.width / from.scene.width / (to.displayed.width / to.scene.width),
    sy: from.displayed.height / from.scene.height / (to.displayed.height / to.scene.height),
  };
}
