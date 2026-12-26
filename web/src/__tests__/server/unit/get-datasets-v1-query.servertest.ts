import { GetDatasetsV1Query } from "@/src/features/public-api/types/datasets";

describe("GetDatasetsV1Query", () => {
  it("rejects a page that is not a positive integer", () => {
    // A page of 0 or 1.5 makes the list service compute a negative or
    // fractional Prisma `skip`, which fails as a 500 instead of a 400.
    for (const page of ["0", "1.5"]) {
      expect(GetDatasetsV1Query.safeParse({ page }).success).toBe(false);
    }
  });
});
