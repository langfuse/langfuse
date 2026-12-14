import { describe, expect, it } from "vitest";

import { toCustomerRoleAssumeError } from "./customerRoleCredentials";

describe("toCustomerRoleAssumeError", () => {
  const accessDenied = (message: string) =>
    Object.assign(new Error(message), { name: "AccessDenied" });
  const denial =
    "User: arn:aws:sts::111111111111:assumed-role/langfuse/s is not authorized to perform: sts:AssumeRole on resource: arn:aws:iam::222222222222:role/export";

  it("treats a denial by Langfuse's own policies as a Langfuse fault", () => {
    for (const reason of [
      "because no identity-based policy allows the sts:AssumeRole action",
      "with an explicit deny in a service control policy",
      "because no permissions boundary allows the sts:TagSession action",
    ]) {
      expect(
        toCustomerRoleAssumeError(accessDenied(`${denial} ${reason}`)),
      ).toMatchObject({ name: "CrossAccountRoleError" });
    }
  });

  it("keeps a denial by the customer's trust policy as is", () => {
    const error = accessDenied(denial);
    expect(toCustomerRoleAssumeError(error)).toBe(error);
  });
});
