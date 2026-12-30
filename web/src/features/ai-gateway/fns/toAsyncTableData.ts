import type { AsyncTableData } from "@/src/components/design-system/table/Table";

/** Adapts a tRPC table list query result into the design system's `AsyncTableData` union. */
export function toAsyncTableData<TRow>(
  query: {
    isPending: boolean;
    isError: boolean;
    error?: { message: string } | null;
  },
  rows: TRow[] | undefined,
  fallbackErrorMessage?: string,
): AsyncTableData<TRow[]> {
  if (query.isPending) return { status: "loading" };
  if (query.isError) {
    return {
      status: "error",
      error: fallbackErrorMessage ?? query.error?.message ?? "Failed to load",
    };
  }
  return { status: "success", data: rows ?? [] };
}
