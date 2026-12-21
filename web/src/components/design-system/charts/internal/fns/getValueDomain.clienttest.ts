import { getValueDomain } from "./getValueDomain.pure";

describe("getValueDomain", () => {
  it("keeps the padding around a flat series inside the bounds", () => {
    expect(
      getValueDomain([0, 0, 0], {
        includeZero: false,
        bounds: { min: 0, max: 1 },
      }),
    ).toEqual([0, 1]);
  });
});
