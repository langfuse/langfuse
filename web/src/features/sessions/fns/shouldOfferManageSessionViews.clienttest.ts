import { describe, expect, it } from "vitest";
import { shouldOfferManageSessionViews } from "./shouldOfferManageSessionViews";

describe("shouldOfferManageSessionViews", () => {
  it("hides manage views only when Messages is pinned and no custom views exist", () => {
    expect(
      shouldOfferManageSessionViews({
        customViewCount: 0,
        isMessagesPinned: true,
      }),
    ).toBe(false);
    expect(
      shouldOfferManageSessionViews({
        customViewCount: 0,
        isMessagesPinned: false,
      }),
    ).toBe(true);
    expect(
      shouldOfferManageSessionViews({
        customViewCount: 2,
        isMessagesPinned: true,
      }),
    ).toBe(true);
    expect(
      shouldOfferManageSessionViews({
        customViewCount: undefined,
        isMessagesPinned: true,
      }),
    ).toBe(true);
  });
});
