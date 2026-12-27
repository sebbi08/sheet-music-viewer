// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { PDFPageProxy } from "pdfjs-dist";
import { createZoomPageRenderer, SHARP_RENDER_DELAY_MS } from "../../src/markup/zoomPageRenderer";

/** A page of 595 × 842 points whose renders are recorded (and finish at once). */
function fakePage() {
  const renders: { viewport: { scale: number }; transform: number[] }[] = [];
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale, scale }),
    render: (params: { viewport: { scale: number }; transform: number[] }) => {
      renders.push(params);
      return { promise: Promise.resolve(), cancel: () => undefined };
    },
  };
  return { page: page as unknown as PDFPageProxy, renders };
}

/** A page canvas of `width` × `height` px, all black. */
function blackCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  context.fillStyle = "#000000";
  context.fillRect(0, 0, width, height);
  return canvas;
}

function setup() {
  const element = document.createElement("div");
  const container = document.createElement("div");
  element.appendChild(container);
  document.body.appendChild(element);
  return { element, container };
}

const dark = (picture: HTMLCanvasElement, x: number, y: number) => {
  const [r, g, b] = picture.getContext("2d")?.getImageData(x, y, 1, 1).data ?? [];
  return r + g + b < 3 * 128;
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("createZoomPageRenderer", () => {
  test("without a place the page spans the canvas (the pen mode's edit canvas)", () => {
    const { container } = setup();
    const { page, renders } = fakePage();
    const renderer = createZoomPageRenderer({
      editContainer: container,
      pageCanvas: blackCanvas(100, 200),
      canvasSize: { width: 595, height: 842 },
      page,
      devicePixelRatio: 2,
    });
    renderer.show({ zoom: 2, x: -100, y: -50 });
    vi.advanceTimersByTime(SHARP_RENDER_DELAY_MS);
    expect(renders).toHaveLength(1);
    const [render] = renders;
    expect(render.viewport.scale).toBeCloseTo(2 * 2, 9);
    expect(render.transform).toEqual([1, 0, 0, 1, -200, -100]);
    renderer.dispose();
  });

  test("with a place the picture covers the screen and the page lies at its offset", () => {
    const { container } = setup();
    const { page, renders } = fakePage();
    const displayed = { width: 50, height: 100 };
    const renderer = createZoomPageRenderer({
      editContainer: container,
      pageCanvas: blackCanvas(100, 200),
      canvasSize: { width: 80, height: 300 },
      page,
      devicePixelRatio: 1,
      place: { offsetX: 10, offsetY: 120, displayed },
    });
    const view = { zoom: 2, x: -30, y: -100 };
    renderer.show(view);
    const picture = container.previousElementSibling as HTMLCanvasElement;
    expect([picture.width, picture.height], "the screen's size").toEqual([80, 300]);
    // The page's top edge: frame y 120 -> screen 2 * 120 - 100 = 140; its left edge: 2 * 10 - 30 = -10.
    expect(dark(picture, 5, 135), "above the page").toBe(false);
    expect(dark(picture, 5, 145), "on the page").toBe(true);
    // Its right edge: 2 * (10 + 50) - 30 = 90, beyond the screen.
    expect(dark(picture, 79, 145), "on the page at the screen's right edge").toBe(true);

    vi.advanceTimersByTime(SHARP_RENDER_DELAY_MS);
    expect(renders).toHaveLength(1);
    const [render] = renders;
    const scaleX = (displayed.width / 595) * view.zoom;
    const scaleY = (displayed.height / 842) * view.zoom;
    expect(render.viewport.scale).toBeCloseTo(scaleY, 9);
    expect(render.transform[0]).toBeCloseTo(scaleX / scaleY, 9);
    expect(render.transform.slice(1, 4)).toEqual([0, 0, 1]);
    expect(render.transform[4]).toBeCloseTo(view.x + view.zoom * 10, 9);
    expect(render.transform[5]).toBeCloseTo(view.y + view.zoom * 120, 9);
    renderer.dispose();
    expect(container.previousElementSibling, "disposed with its piece").toBeNull();
  });
});
