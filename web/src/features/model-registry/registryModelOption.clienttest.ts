import { describe, expect, it } from "vitest";

import { getRegistryModelOptionLabel } from "@/src/features/model-registry/registryModelOption";

const model = {
  displayName: "GPT-4o",
  provider: "openai",
  connection: "available" as const,
  capabilities: { jsonMode: true },
};

describe("getRegistryModelOptionLabel", () => {
  it("names the provider, and the connection when it is missing", () => {
    expect(getRegistryModelOptionLabel(model)).toBe("GPT-4o (openai)");
    expect(
      getRegistryModelOptionLabel({ ...model, connection: "no_connection" }),
    ).toBe("GPT-4o (openai, no connection)");
    expect(
      getRegistryModelOptionLabel({ ...model, connection: "model_not_listed" }),
    ).toBe("GPT-4o (openai, model not listed)");
  });

  it("notes a capability marked as unsupported instead of hiding the entry", () => {
    expect(getRegistryModelOptionLabel(model, "jsonMode")).toBe(
      "GPT-4o (openai)",
    );
    expect(
      getRegistryModelOptionLabel(
        { ...model, capabilities: { jsonMode: false } },
        "jsonMode",
      ),
    ).toBe("GPT-4o (openai, JSON mode not supported)");
  });

  it("says nothing about a capability nobody filled in", () => {
    expect(
      getRegistryModelOptionLabel({ ...model, capabilities: {} }, "jsonMode"),
    ).toBe("GPT-4o (openai)");
  });
});
