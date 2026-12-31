import { render, screen } from "@testing-library/react";

import { RolePermissionPopup } from "@/src/features/rbac/components/RolePermissionPopup";
import { rolePermissionCount } from "@/src/features/rbac/components/RolePermissionList";

describe("RolePermissionPopup", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  it("counts all permissions without a limit", () => {
    render(<RolePermissionPopup open onOpenChange={() => {}} role="VIEWER" />);

    expect(
      screen.getByText(`${rolePermissionCount("VIEWER")}`),
    ).toBeInTheDocument();
    expect(screen.queryByText(/ of \d+ permissions/)).not.toBeInTheDocument();
  });

  it("shows N of M and marks withheld permissions missing", () => {
    render(
      <RolePermissionPopup
        open
        onOpenChange={() => {}}
        role="VIEWER"
        resourceKinds={["project"]}
        limit={{
          label: "Limited by your permissions",
          isHeld: (permission) => permission.action !== "prompts:read",
        }}
      />,
    );

    const total = rolePermissionCount("VIEWER", ["project"]);
    expect(
      screen.getByText(`of ${total} permissions`, { exact: false }),
    ).toHaveTextContent(`${total - 1} of ${total} permissions`);
    const missing = screen
      .getAllByText("read")
      .filter((badge) => badge.closest("[aria-disabled]"));
    expect(missing).toHaveLength(1);
  });
});
