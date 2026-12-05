import { describe, expect, it } from "vitest";
import { z } from "zod";

import { RESERVED_PROMPT_NAMES } from "./constants";
import { withFolderPathValidation } from "../folders/validation";
import { PromptNameSchema } from "./validation";

describe("PromptNameSchema", () => {
  // The static /prompts/* pages (new, metrics, prompt-detail) beat the
  // [[...folder]] catch-all in Next.js routing, so a prompt with one of these
  // exact names would have every link to it resolve to the static page.
  it.each(RESERVED_PROMPT_NAMES)("rejects the reserved name '%s'", (name) => {
    const result = PromptNameSchema.safeParse(name);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      `Prompt name cannot be '${name}'`,
    );
  });

  it.each(RESERVED_PROMPT_NAMES)(
    "rejects '%s' with surrounding whitespace (compared after trim)",
    (name) => {
      expect(PromptNameSchema.safeParse(` ${name} `).success).toBe(false);
    },
  );

  // Only the exact single-segment name collides with the static routes:
  // "metrics/foo" (folder named metrics) and "foo/new" (leaf named new)
  // resolve through the catch-all. Deliberately not over-blocked.
  // Note: "folder/metrics" stays valid here; the catch-all's `/metrics`
  // URL-suffix handling is a separate, pre-existing quirk documented in
  // web/src/features/prompts/PromptsPage.tsx.
  it.each(RESERVED_PROMPT_NAMES)(
    "allows '%s' as a folder name or leaf segment",
    (name) => {
      expect(PromptNameSchema.safeParse(`${name}/foo`).success).toBe(true);
      expect(PromptNameSchema.safeParse(`folder/${name}`).success).toBe(true);
    },
  );

  it("accepts ordinary prompt names", () => {
    for (const name of [
      "my-prompt",
      "metrics-v2",
      "new-onboarding",
      "folder/sub-folder/prompt",
    ]) {
      const result = PromptNameSchema.safeParse(name);
      expect(result.success).toBe(true);
      expect(result.data).toBe(name);
    }
  });

  it("still enforces the existing rules (pipe, slashes, emptiness)", () => {
    expect(PromptNameSchema.safeParse("a|b").success).toBe(false);
    expect(PromptNameSchema.safeParse("/a").success).toBe(false);
    expect(PromptNameSchema.safeParse("a/").success).toBe(false);
    expect(PromptNameSchema.safeParse("a//b").success).toBe(false);
    expect(PromptNameSchema.safeParse("").success).toBe(false);
  });

  it("rejects slashes hidden by surrounding whitespace", () => {
    for (const name of [" /a", "a/ ", " / "]) {
      expect(PromptNameSchema.safeParse(name).success).toBe(false);
    }
  });

  it("reports only the empty-name error for whitespace-only names", () => {
    const result = withFolderPathValidation(z.string()).safeParse("   ");
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Name cannot be empty",
    ]);
  });

  it("rejects names with a line break inside, as before", () => {
    for (const name of ["a/\n/b", "a\nb"]) {
      expect(PromptNameSchema.safeParse(name).success).toBe(false);
    }
  });

  it("trims surrounding whitespace from valid names", () => {
    expect(PromptNameSchema.safeParse(" my-prompt ").data).toBe("my-prompt");
  });
});
