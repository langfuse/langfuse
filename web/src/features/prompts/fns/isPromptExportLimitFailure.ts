const PROMPT_EXPORT_PROCEDURE_PATH = "prompts.exportAll";

/** True for the version-limit rejection, which the export dialog shows inline. */
export function isPromptExportLimitFailure(error: {
  code: string | undefined;
  path: string | undefined;
}): boolean {
  return (
    error.code === "BAD_REQUEST" && error.path === PROMPT_EXPORT_PROCEDURE_PATH
  );
}
