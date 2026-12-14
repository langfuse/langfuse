import type { AsyncTableData } from "@/src/components/design-system/table/Table";

export function toAsyncTableData<TData, TRow>(
  query: {
    isError: boolean;
    error: { message: string } | null;
    isPending: boolean;
    data?: TData;
  },
  selectRows: (data: TData) => TRow[],
  fallbackErrorMessage: string,
): AsyncTableData<TRow[]> {
  if (query.isError) {
    return {
      status: "error",
      error: query.error?.message ?? fallbackErrorMessage,
    };
  }
  if (query.isPending || query.data === undefined) {
    return { status: "loading" };
  }
  return { status: "success", data: selectRows(query.data) };
}
