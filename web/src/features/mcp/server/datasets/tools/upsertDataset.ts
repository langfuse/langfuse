import { z } from "zod";
import { createDatasetForApi } from "@/src/features/datasets/server/publicDatasetService";
import {
  PostDatasetsV2Body,
  PostDatasetsV2Response,
} from "@/src/features/public-api/types/datasets";
import {
  DatasetJSONSchema,
  buildDatasetUrl,
} from "@langfuse/shared/src/server";
import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";

const idField = z
  .string()
  .min(1)
  .optional()
  .describe(
    "ID of an existing dataset to update, from listDatasets. With id, name can rename the dataset. Omit to create a dataset, or to update the one that already has this name.",
  );

const UpsertDatasetBaseSchema = z.object({
  id: idField,
  name: z
    .string()
    .describe(
      "Dataset name, unique in the project. Without id, an existing dataset with this name is updated instead of a second one being created.",
    ),
  description: z.string().optional(),
  metadata: z.any().optional(),
  inputSchema: z
    .any()
    .optional()
    .describe(
      "JSON Schema that every dataset item input must satisfy, as an object or a JSON string. Existing items are validated too. Pass null to remove it.",
    ),
  expectedOutputSchema: z
    .any()
    .optional()
    .describe(
      "JSON Schema that every dataset item expected output must satisfy, as an object or a JSON string. Existing items are validated too. Pass null to remove it.",
    ),
});

const StringifiedDatasetJSONSchema = z
  .string()
  .transform((schema, ctx) => {
    try {
      return JSON.parse(schema) as unknown;
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Must be a valid JSON string containing a JSON Schema",
      });
      return z.NEVER;
    }
  })
  .pipe(DatasetJSONSchema);

const DatasetJSONSchemaInput = z
  .union([DatasetJSONSchema, StringifiedDatasetJSONSchema])
  .nullish();

const UpsertDatasetInputSchema = PostDatasetsV2Body.extend({
  inputSchema: DatasetJSONSchemaInput,
  expectedOutputSchema: DatasetJSONSchemaInput,
  id: idField,
});

export const [upsertDatasetTool, handleUpsertDataset] = defineTool({
  name: "upsertDataset",
  description:
    "Create a dataset, or update it when it already exists (matched by id when given, otherwise by name). A dataset is a named collection of input and optional expected-output examples for experiments and evaluations.",
  action: "datasets:CUD",
  baseSchema: UpsertDatasetBaseSchema,
  inputSchema: UpsertDatasetInputSchema,
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.datasets.upsert",
      context,
      attributes: { "mcp.dataset_name": input.name },
      fn: async () => {
        const dataset = await createDatasetForApi({
          input,
          projectId: context.projectId,
          auditScope: context,
        });

        const parsed = PostDatasetsV2Response.parse(dataset);

        return {
          ...parsed,
          url: buildDatasetUrl({
            projectId: context.projectId,
            datasetId: parsed.id,
          }),
        };
      },
    }),
  annotations: { destructiveHint: true },
});
