import {
  experimentTargetEvalVariableColumns,
  findUnreadableVariables,
  TRANSCRIPT_TARGET_OBJECTS,
} from "@langfuse/shared";
import { describe, expect, it } from "vitest";
import { ruleVariableSourceColumns } from "./ruleVariableSourceColumns";

describe("ruleVariableSourceColumns", () => {
  it.each(TRANSCRIPT_TARGET_OBJECTS)(
    "offers %s rules only columns the target reads",
    (targetObject) => {
      const mapping = ruleVariableSourceColumns(
        targetObject,
        experimentTargetEvalVariableColumns,
      ).map(({ id }) => ({ templateVariable: id, selectedColumnId: id }));

      expect(findUnreadableVariables(mapping, targetObject)).toEqual([]);
    },
  );
});
