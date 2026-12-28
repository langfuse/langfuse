import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText.pure";
import { type CellContext, type RowData } from "@tanstack/react-table";

import { TextLink } from "@/src/components/design-system/table/internal/TextLink/TextLink.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

type LinkProps = Pick<
  React.ComponentProps<typeof TextLink>,
  "path" | "value" | "title" | "onClick"
>;

export function createLinkListTableColumn<TData extends RowData>({
  getCell,
  ...options
}: TableColumnOptions<TData, string[]> & {
  getCell: (
    value: string[] | null | undefined,
    context: CellContext<TData, string[] | null | undefined>,
  ) => { type: "loading" } | LinkProps[] | undefined;
}) {
  return createTableColumn<TData, string[]>({
    ...options,
    loadingCell: <SkeletonText length={14} />,
    renderCell: (value, context) => {
      const cell = getCell(value, context);
      if (!cell) return null;
      if (!Array.isArray(cell)) return <SkeletonText length={14} />;

      return (
        <div className="flex gap-1">
          {cell.map((linkProps) => (
            <TextLink
              key={linkProps.path}
              path={linkProps.path}
              value={linkProps.value}
              title={linkProps.title ?? linkProps.value}
              onClick={linkProps.onClick}
            />
          ))}
        </div>
      );
    },
  });
}
