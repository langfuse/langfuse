import { describe, expect, it } from "vitest";
import { utils } from "react-grid-layout";

type Box = { left: number; top: number; width: number; height: number };

const { resizeItemInDirection } = utils as unknown as {
  resizeItemInDirection(
    handle: "sw",
    current: Box,
    next: Box,
    containerWidth: number,
  ): Box;
};

describe("dashboard card resize from the bottom-left corner", () => {
  it("widens a card that touches the right edge and keeps that edge in place", () => {
    const card = { left: 492, top: 0, width: 480, height: 198 };
    const dragged = resizeItemInDirection(
      "sw",
      card,
      { ...card, width: 540 },
      972,
    );
    expect(dragged).toMatchObject({ left: 432, width: 540 });
  });
});
