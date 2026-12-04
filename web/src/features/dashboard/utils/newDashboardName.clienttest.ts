import { getNewDashboardName } from "./newDashboardName";

describe("getNewDashboardName", () => {
  it("names a dashboard after the user's first name and the local time", () => {
    const now = new Date(2026, 11, 4, 15, 56);

    expect(getNewDashboardName("Trang Nguyen", now)).toBe(
      "Trang's dashboard, Dec 4, 15:56",
    );
    expect(getNewDashboardName(null, now)).toBe("New dashboard, Dec 4, 15:56");
  });
});
