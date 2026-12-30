import { describe, expect, it } from "vitest";

import { withAppLockRef } from "@/src/features/plan-locks/fns/withAppLockRef";

describe("withAppLockRef", () => {
  it("adds the ref before the anchor, so the page still scrolls to its section", () => {
    expect(
      withAppLockRef(
        "https://langfuse.com/docs/administration/rbac#project-level-roles",
      ),
    ).toBe(
      "https://langfuse.com/docs/administration/rbac?ref=app-plan-lock#project-level-roles",
    );
  });

  it("joins an existing query", () => {
    expect(withAppLockRef("https://langfuse.com/talk-to-us?x=1")).toBe(
      "https://langfuse.com/talk-to-us?x=1&ref=app-plan-lock",
    );
  });
});
