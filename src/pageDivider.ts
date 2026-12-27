/** Model of the movable page divider (spec 2026-11-23). No `node:` and no Electron imports: the renderer uses it. */

export const DEFAULT_DIVIDER = 0.5;
export const MIN_DIVIDER = 0.05;
export const MAX_DIVIDER = 0.95;

/** Page left of a turn -> divider ratio, as stored (unclamped). */
export type PageDividers = Record<number, number>;

export function clampDivider(ratio: number): number {
  return Math.min(MAX_DIVIDER, Math.max(MIN_DIVIDER, ratio));
}

/** Ratio for the turn `page` -> `page + 1`; DEFAULT_DIVIDER unless 1 <= page < pageCount and set. */
export function dividerFor(dividers: PageDividers, page: number, pageCount: number): number {
  if (!(page >= 1 && page < pageCount)) return DEFAULT_DIVIDER;
  const ratio = dividers[page];
  return typeof ratio === "number" && Number.isFinite(ratio) ? clampDivider(ratio) : DEFAULT_DIVIDER;
}
