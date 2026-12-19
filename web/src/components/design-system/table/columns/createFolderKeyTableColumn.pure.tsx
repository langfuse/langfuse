import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText.pure";
import { type CellContext, type RowData } from "@tanstack/react-table";
import { Folder } from "@langfuse/icons";

import { TextLink } from "@/src/components/design-system/table/internal/TextLink/TextLink.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

type LinkProps = Pick<
  React.ComponentProps<typeof TextLink>,
  "path" | "value" | "title" | "onClick"
>;

export function createFolderKeyTableColumn<
  TData extends RowData,
  TValue = string,
>({
  getCell,
  ...options
}: TableColumnOptions<TData, TValue> & {
  getCell: (
    value: TValue | null | undefined,
    context: CellContext<TData, TValue | null | undefined>,
  ) =>
    | { type: "folder"; name: string; onClick: () => void }
    | { type: "link"; props: LinkProps }
    | undefined;
}) {
  return createTableColumn<TData, TValue>({
    ...options,
    loadingCell: <SkeletonText length={14} />,
    renderCell: (value, context) => {
      const cell = getCell(value, context);
      if (!cell) return null;

      if (cell.type === "folder") {
        return (
          <TextLink
            path=""
            value={cell.name}
            icon={Folder}
            onClick={cell.onClick}
            title={cell.name}
          />
        );
      }

      return (
        <TextLink
          path={cell.props.path}
          value={cell.props.value}
          title={cell.props.title ?? cell.props.value}
          onClick={cell.props.onClick}
        />
      );
    },
  });
}
