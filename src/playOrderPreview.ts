/**
 * The preview of every press in the play-order overview (spec 2026-12-28-play-order-overview-layout, „Vorschau der
 * Blätterschritte“): what the viewer's screen shows at each reachable mark, from the same `screenLayout`.
 */
import { ring, rollEndBlanks, screenLayout, type Roll } from "./playOrder";

export interface PreviewPiece {
  page: number;
  srcTop: number;
  srcBottom: number;
  screenTop: number;
  /** Left edge on the screen (px), the page centred in the band. */
  left: number;
  width: number;
}

export interface Band {
  top: number;
  height: number;
}

export interface PreviewFrame {
  markIndex: number;
  pieces: PreviewPiece[];
  stripAt: number | null;
  seams: number[];
  nextMarkAt: number | null;
  /** White past the roll end. */
  blanks: Band[];
  /** Where the part new with this press lies (none at the start). */
  fresh: Band[];
  /** The band of the widest page on this screen, centred in the screen width: strip, seams and the mark span it. */
  bandLeft: number;
  bandWidth: number;
}

/** The screen places of roll range [from, to) on the ring of height H (two bands when it wraps round). */
function ringBands(from: number, to: number, H: number): Band[] {
  const height = to - from;
  if (!(height > 0.5)) return [];
  const top = ring(from, H);
  return top + height > H ? [{ top, height: H - top }, { top: 0, height: top + height - H }] : [{ top, height }];
}

/** One frame per press: marks 0..lastIndex; `pageWidth` is a page's displayed width, `screenWidth` the viewer's. */
export function previewFrames(roll: Roll, pageWidth: (page: number) => number, screenWidth: number): PreviewFrame[] {
  const H = roll.screenHeight;
  if (!(H > 0)) return [];
  const frames: PreviewFrame[] = [];
  for (let k = 0; k <= roll.lastIndex; k++) {
    const layout = screenLayout(roll, k);
    const bandWidth = Math.max(0, ...layout.pieces.map((piece) => pageWidth(piece.page)));
    const bandLeft = (screenWidth - bandWidth) / 2;
    const a = roll.marks[k] ?? 0;
    const before = roll.marks[k - 1];
    frames.push({
      markIndex: k,
      pieces: layout.pieces.map((piece) => {
        const width = pageWidth(piece.page);
        return { page: piece.page, srcTop: piece.srcTop, srcBottom: piece.srcBottom, screenTop: piece.screenTop,
          left: bandLeft + (bandWidth - width) / 2, width };
      }),
      stripAt: layout.stripAt,
      seams: layout.seams,
      nextMarkAt: layout.nextMarkAt,
      blanks: rollEndBlanks(roll, k),
      fresh: before === undefined ? [] : ringBands(before + H, Math.min(a + H, roll.length), H),
      bandLeft,
      bandWidth,
    });
  }
  return frames;
}
