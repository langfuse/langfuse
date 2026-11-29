import { describe, expect, it } from "vitest";
import { ExperimentMetadataSchema } from "./types";

describe("ExperimentMetadataSchema", () => {
  const run = {
    prompt_id: "prompt-1",
    provider: "openai",
    model: "gpt-4o",
    model_params: {},
  };

  it("ignores keys it does not know and still requires what a run needs", () => {
    // A newer web writes keys an older worker has never heard of; the worker must still run it.
    const parsed = ExperimentMetadataSchema.safeParse({
      ...run,
      registry_model_id: "registry-1",
      key_from_a_newer_web: "ignored",
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ ...run, registry_model_id: "registry-1" });

    const { prompt_id: _omitted, ...withoutPrompt } = run;
    expect(ExperimentMetadataSchema.safeParse(withoutPrompt).success).toBe(
      false,
    );
  });
});
