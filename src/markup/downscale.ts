/**
 * Sharper small pictures of a page (spec 2026-12-28-play-order-overview-layout, „Bildqualität“): a single big
 * downscale drops 1 px staff lines, halving step by step with high smoothing keeps them as fine grey lines.
 */
export interface Size {
  width: number;
  height: number;
}

/** The sizes to draw through: halves (rounded up) while the next half stays larger than `dst`, then `dst`. */
export function downscaleSteps(src: Size, dst: Size): Size[] {
  const steps: Size[] = [];
  let current = src;
  for (;;) {
    const half = { width: Math.ceil(current.width / 2), height: Math.ceil(current.height / 2) };
    if (!(half.width > dst.width && half.height > dst.height)) break;
    steps.push(half);
    current = half;
  }
  steps.push({ width: dst.width, height: dst.height });
  return steps;
}

function scratch(size: Size): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  return canvas;
}

function smooth(context: CanvasRenderingContext2D): CanvasRenderingContext2D {
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  return context;
}

/**
 * Draws the layers (the page canvas, then its overlays) onto `target`, which gets `width` × `height` px: composed at
 * the first layer's size on white, then halved step by step. Layers without a size are skipped.
 */
export function drawDownscaled(target: HTMLCanvasElement, layers: HTMLCanvasElement[], width: number, height: number): void {
  target.width = width;
  target.height = height;
  const context = target.getContext("2d");
  if (!context) return;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  const drawn = layers.filter((layer) => layer.width > 0 && layer.height > 0);
  if (drawn.length === 0 || !(width > 0) || !(height > 0)) return;
  const source: Size = { width: drawn[0].width, height: drawn[0].height };
  let current = scratch(source);
  const base = smooth(current.getContext("2d") as CanvasRenderingContext2D);
  base.fillStyle = "#ffffff";
  base.fillRect(0, 0, source.width, source.height);
  for (const layer of drawn) base.drawImage(layer, 0, 0, source.width, source.height);
  const steps = downscaleSteps(source, { width, height });
  for (let i = 0; i < steps.length - 1; i++) {
    const next = scratch(steps[i]);
    smooth(next.getContext("2d") as CanvasRenderingContext2D).drawImage(current, 0, 0, steps[i].width, steps[i].height);
    current = next;
  }
  smooth(context).drawImage(current, 0, 0, width, height);
}
