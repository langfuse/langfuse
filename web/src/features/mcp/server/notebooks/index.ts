import type { McpFeatureModule } from "../tools";
import { haloUser } from "../../core/define-halo-only-tool";
import { getNotebookTool, handleGetNotebook } from "./tools/getNotebook";
import {
  getNotebookDocumentTool,
  handleGetNotebookDocument,
} from "./tools/getNotebookDocument";
import {
  handlePublishNotebook,
  publishNotebookTool,
} from "./tools/publishNotebook";
import {
  handlePatchNotebookDraft,
  patchNotebookDraftTool,
} from "./tools/patchNotebookDraft";
import {
  handleValidateNotebook,
  validateNotebookTool,
} from "./tools/validateNotebook";

export const notebooksFeature = {
  name: "notebooks",
  description: "Author and publish Halo notebooks.",
  isEnabled: (context) => Boolean(haloUser(context)),
  tools: [
    { definition: getNotebookTool, handler: handleGetNotebook },
    { definition: getNotebookDocumentTool, handler: handleGetNotebookDocument },
    { definition: patchNotebookDraftTool, handler: handlePatchNotebookDraft },
    { definition: validateNotebookTool, handler: handleValidateNotebook },
    { definition: publishNotebookTool, handler: handlePublishNotebook },
  ],
} as const satisfies McpFeatureModule;
