import { parseScimListPagination } from "@/src/ee/features/scim/server/parseScimListPagination";

describe("parseScimListPagination", () => {
  it("follows RFC 7644 for out-of-range values", () => {
    // startIndex below 1 is treated as 1, so Prisma never gets a negative skip
    expect(parseScimListPagination({ startIndex: "-1" }, 100).startIndex).toBe(
      1,
    );
    expect(parseScimListPagination({ startIndex: "0" }, 100).startIndex).toBe(
      1,
    );
    // count=0 asks for totalResults only; a negative count is treated as 0
    expect(parseScimListPagination({ count: "0" }, 100).count).toBe(0);
    expect(parseScimListPagination({ count: "-5" }, 100).count).toBe(0);
  });
});
