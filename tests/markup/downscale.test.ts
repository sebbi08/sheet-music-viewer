import { expect, test } from "vitest";
import { downscaleSteps } from "../../src/markup/downscale";

test("downscaleHalvesThenTarget", () => {
  expect(downscaleSteps({ width: 1200, height: 1700 }, { width: 150, height: 212 })).toEqual([
    { width: 600, height: 850 }, { width: 300, height: 425 }, { width: 150, height: 212 } ]);
});
test("downscaleSmallSourceIsOneStep", () => {
  expect(downscaleSteps({ width: 300, height: 400 }, { width: 200, height: 260 })).toEqual([{ width: 200, height: 260 }]);
});
test("downscaleNeverBelowTarget", () => {
  for (const [w, h, tw, th] of [[1000, 1414, 123, 174], [2480, 3508, 97, 137], [801, 1133, 400, 566], [50, 70, 100, 140]]) {
    const steps = downscaleSteps({ width: w, height: h }, { width: tw, height: th });
    expect(steps[steps.length - 1]).toEqual({ width: tw, height: th });
    for (const step of steps) {
      expect(step.width).toBeGreaterThanOrEqual(tw);
      expect(step.height).toBeGreaterThanOrEqual(th);
    }
    for (let i = 1; i < steps.length; i++) expect(steps[i].width).toBeLessThan(steps[i - 1].width);
  }
});
