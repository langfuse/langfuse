import z from "zod";
import {
  METADATA_COLUMN_ID_PREFIX,
  orderBy,
  singleFilterList,
  SystemTableViewPresetCategory,
  TableViewPresetTableName,
} from "../../..";

const TableViewPresetsConfigInput = z.object({
  projectId: z.string(),
  name: z.string().min(1, "View name is required"),
  tableName: z.enum(TableViewPresetTableName),
  filters: singleFilterList,
  columnOrder: z.array(z.string()),
  columnVisibility: z.record(z.string(), z.boolean()),
  searchQuery: z.string().optional(),
  orderBy: orderBy,
});

/**
 * Most metadata columns a saved events-table view may show. The table itself
 * shows any number; the cap keeps stored views bounded.
 */
const MAX_SAVED_VIEW_METADATA_COLUMNS = 50;

const checkMetadataColumnLimit = (
  input: {
    tableName: TableViewPresetTableName;
    columnVisibility: Record<string, boolean>;
  },
  ctx: z.RefinementCtx,
) => {
  if (
    input.tableName === TableViewPresetTableName.ObservationsEvents &&
    Object.entries(input.columnVisibility).filter(
      ([id, shown]) => shown && id.startsWith(METADATA_COLUMN_ID_PREFIX),
    ).length > MAX_SAVED_VIEW_METADATA_COLUMNS
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["columnVisibility"],
      message: `A saved view can show up to ${MAX_SAVED_VIEW_METADATA_COLUMNS} metadata columns.`,
    });
  }
};

export const CreateTableViewPresetsInput =
  TableViewPresetsConfigInput.superRefine(checkMetadataColumnLimit);

export const UpdateTableViewPresetsInput = TableViewPresetsConfigInput.extend({
  id: z.string(),
}).superRefine(checkMetadataColumnLimit);

export const UpdateTableViewPresetsNameInput = z.object({
  id: z.string(),
  name: z.string(),
  tableName: z.enum(TableViewPresetTableName),
  projectId: z.string(),
});

export type CreateTableViewPresetsInput = z.infer<
  typeof CreateTableViewPresetsInput
>;
export type UpdateTableViewPresetsInput = z.infer<
  typeof UpdateTableViewPresetsInput
>;
export type UpdateTableViewPresetsNameInput = z.infer<
  typeof UpdateTableViewPresetsNameInput
>;

export const TableViewPresetsNamesCreatorListSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    tableName: z.enum(TableViewPresetTableName),
    description: z.string().optional(),
    isSystem: z.boolean().optional(),
    // Present on categorized system presets that surface as quick-access chips
    // beneath the search bar; undefined for user views and uncategorized presets.
    category: z.enum(SystemTableViewPresetCategory).optional(),
    createdBy: z.string().nullable(),
    createdByUser: z
      .object({
        image: z.string().nullish(),
        name: z.string().nullish(),
        email: z.string().nullish(),
      })
      .nullish(),
    filters: singleFilterList,
    columnOrder: z.array(z.string()),
    columnVisibility: z.record(z.string(), z.boolean()),
    searchQuery: z.string().nullish(),
    orderBy: orderBy,
  }),
);

export type TableViewPresetsNamesCreatorList = z.infer<
  typeof TableViewPresetsNamesCreatorListSchema
>;
