import { describe, expect, it } from "vitest";

import {
  initialWidthMemory,
  reduceWidthSample,
  reduceWidthSettle,
} from "./dashboardGridWidth";

const LARGE_WIDTH_JUMP_PX = 24;
const WIDTH_HYSTERESIS_MS = 1000;

describe("reduceWidthSample", () => {
  it("publishes the first width and a sidebar-sized jump immediately", () => {
    const opened = reduceWidthSample(initialWidthMemory(), 800, 0);
    expect(opened.publish).toBe(800);
    expect(opened.sync).toBe(true);
    expect(opened.armTimer).toBe(true);

    const toggled = reduceWidthSample(
      opened.memory,
      800 + LARGE_WIDTH_JUMP_PX,
      50,
    );
    expect(toggled.publish).toBe(800 + LARGE_WIDTH_JUMP_PX);
    expect(toggled.sync).toBe(true);
    expect(toggled.armTimer).toBe(true);

    const returned = reduceWidthSample(toggled.memory, 800, 80);
    expect(returned.publish).toBe(800);
    expect(returned.sync).toBe(true);
  });

  it("holds a scrollbar-sized change for the trailing settle", () => {
    const opened = reduceWidthSample(initialWidthMemory(), 1000, 0);
    const narrowed = reduceWidthSample(
      opened.memory,
      1000 - (LARGE_WIDTH_JUMP_PX - 1),
      20,
    );
    expect(narrowed.publish).toBeNull();
    expect(narrowed.armTimer).toBe(true);
    expect(narrowed.memory.committed).toBe(1000);

    const settled = reduceWidthSettle(
      narrowed.memory,
      1000 - (LARGE_WIDTH_JUMP_PX - 1),
      20 + 200,
    );
    expect(settled.publish).toBe(1000 - (LARGE_WIDTH_JUMP_PX - 1));
    expect(settled.sync).toBe(false);
    expect(settled.armTimer).toBe(false);
  });

  it("settles an A-B-A flip on the narrower width and does not keep publishing", () => {
    const wide = 1000;
    const narrow = wide - (LARGE_WIDTH_JUMP_PX - 1);
    const opened = reduceWidthSample(initialWidthMemory(), wide, 0);
    const held = reduceWidthSample(opened.memory, narrow, 30);
    const settled = reduceWidthSettle(held.memory, narrow, 230);
    expect(settled.publish).toBe(narrow);

    const back = reduceWidthSample(settled.memory, wide, 240);
    expect(back.publish).toBeNull();
    expect(back.armTimer).toBe(false);
    expect(back.memory.committed).toBe(narrow);

    const again = reduceWidthSample(back.memory, narrow, 250);
    expect(again.publish).toBeNull();
    expect(again.armTimer).toBe(false);

    const stillWide = reduceWidthSample(
      again.memory,
      wide,
      240 + WIDTH_HYSTERESIS_MS,
    );
    expect(stillWide.publish).toBeNull();
    expect(stillWide.memory.committed).toBe(narrow);
  });
});
