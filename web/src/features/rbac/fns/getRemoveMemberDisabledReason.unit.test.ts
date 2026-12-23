import { describe, expect, it } from "vitest";

import { getRemoveMemberDisabledReason } from "./getRemoveMemberDisabledReason";

describe("getRemoveMemberDisabledReason", () => {
  it("disables removing another member without organizationMembers:CUD", () => {
    expect(
      getRemoveMemberDisabledReason({
        memberOrgRole: "MEMBER",
        isCurrentUser: false,
        hasOrgCudAccess: false,
        canManageOrgOwnership: false,
        orgOwnerCount: 2,
      }),
    ).toBe("You don't have permission to remove organization members.");
  });

  it("allows leaving the organization as a non-owner without organizationMembers:CUD", () => {
    expect(
      getRemoveMemberDisabledReason({
        memberOrgRole: "MEMBER",
        isCurrentUser: true,
        hasOrgCudAccess: false,
        canManageOrgOwnership: false,
        orgOwnerCount: 1,
      }),
    ).toBeUndefined();
  });

  it("disables an ADMIN from removing an organization OWNER", () => {
    expect(
      getRemoveMemberDisabledReason({
        memberOrgRole: "OWNER",
        isCurrentUser: false,
        hasOrgCudAccess: true,
        canManageOrgOwnership: false,
        orgOwnerCount: 2,
      }),
    ).toBe("Only organization owners can remove an owner.");
  });

  it("disables removing or leaving as the last organization OWNER", () => {
    expect(
      getRemoveMemberDisabledReason({
        memberOrgRole: "OWNER",
        isCurrentUser: true,
        hasOrgCudAccess: true,
        canManageOrgOwnership: true,
        orgOwnerCount: 1,
      }),
    ).toBe("Assign another owner before leaving the organization.");

    expect(
      getRemoveMemberDisabledReason({
        memberOrgRole: "OWNER",
        isCurrentUser: false,
        hasOrgCudAccess: true,
        canManageOrgOwnership: true,
        orgOwnerCount: 1,
      }),
    ).toBe("Assign another owner before removing the last organization owner.");
  });

  it("allows an OWNER to remove another OWNER when multiple owners exist", () => {
    expect(
      getRemoveMemberDisabledReason({
        memberOrgRole: "OWNER",
        isCurrentUser: false,
        hasOrgCudAccess: true,
        canManageOrgOwnership: true,
        orgOwnerCount: 2,
      }),
    ).toBeUndefined();
  });
});
