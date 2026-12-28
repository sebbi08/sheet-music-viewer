import { describe, expect, test } from "vitest";
import { clampDivider, dividerFor } from "../src/pageDivider";

describe("page divider model", () => {
  test("clampDivider keeps the ratio within the limits", () => {
    expect(clampDivider(0)).toBe(0.05);
    expect(clampDivider(1.7)).toBe(0.95);
    expect(clampDivider(0.4)).toBe(0.4);
  });

  test("dividerFor clamps and ignores pages that do not exist", () => {
    const dividers = { 1: 0.3, 3: 1.7, 4: 0.2 };
    expect(dividerFor(dividers, 1, 4)).toBe(0.3);
    expect(dividerFor(dividers, 2, 4)).toBe(0.5);
    expect(dividerFor(dividers, 3, 4)).toBe(0.95);
    expect(dividerFor(dividers, 4, 4)).toBe(0.5);
    expect(dividerFor(dividers, 0, 4)).toBe(0.5);
  });
});
