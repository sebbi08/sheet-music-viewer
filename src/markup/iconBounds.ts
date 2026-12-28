import * as fabric from "fabric";

/**
 * Tight selection boxes for the music symbols on the piece editors.
 *
 * A symbol is a `FabricText` with font size 1, scaled up (×50 when added). fabric's box around it is far
 * larger than the glyph: it is as tall as the font's line, a combining mark (accent „>“, staccato, tenuto)
 * has no advance and gets fabric's minimum text width of 2 units, and the default `strokeWidth` of 1 is
 * added to both sides although a symbol has no stroke. At ×50 the accent's box is about 150×106 px around a
 * glyph of about 21×13 px, so it catches taps far away from it.
 *
 * On a piece editor each symbol therefore gets a box around its ink (plus `ICON_HIT_PADDING` screen pixels)
 * and draws its glyph at the same place on the page as before, on exactly the same pixels (it is drawn with fabric's
 * box, also from fabric's object cache). The box is used for hitting, the selection border, the controls and a
 * multi-selection. Serializing restores fabric's own box, so the saved markup is
 * exactly what it was without this (older app versions, the PNG in the PDF and the read-only overlay are
 * unaffected), and symbols saved before get the tight box whenever their page is edited.
 */

/** Screen pixels around a symbol's ink that still count as the symbol (fabric `padding`). */
export const ICON_HIT_PADDING = 8;
/** Pixels of the scratch picture along the longer side of fabric's box: 1 px is under 0.5 % of it. */
const INK_RESOLUTION = 256;

/** The ink of a text in its own units, relative to the top left corner of fabric's box. */
export interface InkRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Pixel bounds (right/bottom exclusive) of the pixels with any alpha in RGBA data; null if there are none. */
export function alphaBounds(
  data: ArrayLike<number>,
  width: number,
  height: number,
): { left: number; top: number; right: number; bottom: number } | null {
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      if (x < left) left = x;
      if (x >= right) right = x + 1;
      if (y < top) top = y;
      bottom = y + 1;
    }
  }
  return right > left ? { left, top, right, bottom } : null;
}

/**
 * Where `text` puts ink, by drawing it on a scratch canvas (whatever font the system falls back to, with
 * shaping, also outside fabric's box). One pixel of slack on each side for antialiasing. Null if it draws
 * nothing.
 */
export function measureInk(text: fabric.FabricText): InkRect | null {
  const { width, height } = text;
  const size = Math.max(width, height);
  if (!(size > 0)) return null;
  const unit = INK_RESOLUTION / size; // pixels per unit
  const margin = size; // units around the box: glyphs may reach outside it
  const canvas = fabric.util.createCanvasElement();
  canvas.width = Math.ceil((width + 2 * margin) * unit);
  canvas.height = Math.ceil((height + 2 * margin) * unit);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.translate((margin + width / 2) * unit, (margin + height / 2) * unit);
  ctx.scale(unit, unit);
  text._render(ctx); // draws around the box's centre
  const bounds = alphaBounds(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  if (!bounds) return null;
  const x = (bounds.left - 1) / unit - margin;
  const y = (bounds.top - 1) / unit - margin;
  return {
    x,
    y,
    width: (bounds.right + 1) / unit - margin - x,
    height: (bounds.bottom + 1) / unit - margin - y,
  };
}

/** A symbol: a plain text object that is not a user's text (those can be edited and change their size). */
export function isMarkupIcon(object: fabric.FabricObject): object is fabric.FabricText {
  return object instanceof fabric.FabricText && !(object instanceof fabric.IText) && !object.get("__isText");
}

const tightened = new WeakSet<fabric.FabricObject>();

/**
 * Gives a symbol on a piece editor a box around its ink (see the file comment); does nothing for other
 * objects, for a symbol that draws nothing or is laid out in a way this does not handle (aligned, right to
 * left, on a path, skewed), and for one already done. The glyph stays where it is on the page.
 */
export function tightenIconBounds(object: fabric.FabricObject): void {
  if (!isMarkupIcon(object) || tightened.has(object)) return;
  const text = object;
  if (text.textAlign !== "left" || text.direction !== "ltr" || text.path || text.skewX || text.skewY) return;
  const ink = measureInk(text);
  if (!ink) return;

  const box = {
    width: text.width,
    height: text.height,
    strokeWidth: text.strokeWidth,
    leftOffset: text._getLeftOffset(),
    topOffset: text._getTopOffset(),
  };
  // A text without stroke draws none, whatever its strokeWidth; fabric adds it to the box all the same.
  const strokeWidth = text.stroke ? box.strokeWidth : 0;
  // From the centre of fabric's box to the centre of the ink, in the text's units.
  const shift = new fabric.Point(ink.x + ink.width / 2 - box.width / 2, ink.y + ink.height / 2 - box.height / 2);
  const inkCenter = shift.transform(text.calcOwnMatrix());

  const setTight = () => {
    text.width = ink.width;
    text.height = ink.height;
  };
  const initDimensions = text.initDimensions;
  // fabric lays the text out again when a layout property changes; it keeps the ink box.
  text.initDimensions = function () {
    initDimensions.call(this);
    setTight();
  };
  /** True while the text has fabric's own box (`withFabricBox`). */
  let ownBox = false;
  // The glyph is drawn relative to the box's centre: keep it where it was relative to the ink.
  text._getLeftOffset = () => (ownBox ? box.leftOffset : box.leftOffset - shift.x);
  text._getTopOffset = () => (ownBox ? box.topOffset : box.topOffset - shift.y);

  /** Runs `action` with fabric's own box (its centre lies `shift` before the ink's centre), then the ink box again. */
  function withFabricBox<T>(self: fabric.FabricText, action: () => T): T {
    if (ownBox) return action();
    const tight = { left: self.left, top: self.top, width: self.width, height: self.height, strokeWidth: self.strokeWidth };
    const boxCenter = new fabric.Point(-shift.x, -shift.y).transform(self.calcOwnMatrix());
    Object.assign(self, { width: box.width, height: box.height, strokeWidth: box.strokeWidth });
    const origin = self.translateToOriginPoint(boxCenter, self.originX, self.originY);
    self.left = origin.x;
    self.top = origin.y;
    ownBox = true;
    try {
      return action();
    } finally {
      ownBox = false;
      Object.assign(self, tight);
    }
  }

  const toObject = text.toObject as (this: fabric.FabricText, ...args: unknown[]) => ReturnType<typeof text.toObject>;
  // Serialize fabric's own box.
  text.toObject = function (this: fabric.FabricText, ...args: unknown[]) {
    return withFabricBox(this, () => toObject.apply(this, args));
  } as typeof text.toObject;

  // Drawn with fabric's own box as well: fabric's object cache is sized and placed from the box, so a cached symbol
  // would land on other pixels with the ink box (the marks must look exactly as before).
  const render = text.render;
  text.render = function (this: fabric.FabricText, ctx: CanvasRenderingContext2D) {
    // A pending new layout first, with the ink box (it keeps that box), not halfway into fabric's.
    // (`_forceClearCache` is fabric's protected flag for it.)
    if ((this as unknown as { _forceClearCache: boolean })._forceClearCache) this.initDimensions();
    withFabricBox(this, () => render.call(this, ctx));
  };

  setTight();
  text.strokeWidth = strokeWidth;
  text.padding = ICON_HIT_PADDING;
  text.setPositionByOrigin(inkCenter, "center", "center");
  text.dirty = true;
  text.setCoords();
  tightened.add(text);
}
