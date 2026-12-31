import {
  API_SCOPE_NAMES,
  GATEWAY_SCOPE,
  grantedScopes,
  groupSections,
  type PermissionLevel,
} from "@/src/features/oauth/scopes";

describe("OAuth scopes", () => {
  it("grants a section's reads at Read, its writes too at Write, and the gateway at every level", () => {
    const granted = (level: PermissionLevel) =>
      groupSections(API_SCOPE_NAMES)
        .flatMap((section) => grantedScopes(section, level))
        .toSorted();

    expect(granted("write")).toEqual(API_SCOPE_NAMES.toSorted());
    expect(granted("read")).toEqual(
      API_SCOPE_NAMES.filter((scope) => !scope.endsWith(":write")).toSorted(),
    );
    expect(granted("none")).toEqual([GATEWAY_SCOPE]);
  });
});
