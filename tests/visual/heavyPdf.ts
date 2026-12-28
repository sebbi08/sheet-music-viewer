import { PDFDocument, rgb } from "pdf-lib";
import { makePdf } from "../pdfMarkup/fixtures";

/** Pages of the heavy sheet. */
export const HEAVY_PAGES = 40;
/** Circles on each page of the heavy sheet. */
export const HEAVY_SHAPES_PER_PAGE = 4000;

/**
 * `HEAVY_PAGES` pages, each with `HEAVY_SHAPES_PER_PAGE` filled and stroked circles: heavy enough that drawing the
 * sheet takes seconds, so a check can see it half done (a light page takes a few milliseconds). The same bytes on
 * every call.
 */
export async function heavyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makePdf({ pages: HEAVY_PAGES, xref: "table" }));
  let seed = 1;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    for (let i = 0; i < HEAVY_SHAPES_PER_PAGE; i++) {
      page.drawCircle({
        x: next() * width,
        y: next() * (height - 200),
        size: 2 + next() * 20,
        color: rgb(next(), next(), next()),
        borderColor: rgb(next(), next(), next()),
        borderWidth: 0.5,
        opacity: 0.5,
      });
    }
  }
  return doc.save({ useObjectStreams: false });
}
