import { format } from "date-fns";
import { reportDocumentHref } from "../../fns/reportDocumentHref";
import Link from "next/link";
import {
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/src/components/ui/sheet";

export function ReportRevisionHistorySheet({
  reportPath,
  revision,
  history,
  documentId,
  search,
}: {
  reportPath: string;
  revision?: number;
  history: {
    number: number;
    editedAt: Date | null;
    publishedAt: Date | null;
    documentIds?: string[];
  }[];
  documentId?: string;
  search?: string;
}) {
  return (
    <SheetContent
      className="ph-no-capture flex w-full max-w-80 flex-col gap-0 overflow-hidden p-0 sm:max-w-80"
      aria-describedby={undefined}
    >
      <SheetHeader className="h-12 shrink-0 justify-center border-b pr-12 pl-4 text-left">
        <SheetTitle className="text-base">Revision history</SheetTitle>
      </SheetHeader>
      <ul className="min-h-0 space-y-0.5 overflow-y-auto p-2">
        <li>
          <SheetClose asChild>
            <Link
              href={reportDocumentHref(
                reportPath,
                documentId && history[0]?.documentIds?.includes(documentId)
                  ? documentId
                  : undefined,
                undefined,
                search,
              )}
              aria-current={revision === undefined ? "page" : undefined}
              className="hover:bg-accent aria-[current=page]:bg-accent flex min-h-11 items-center rounded-md px-3 py-2 text-sm font-bold"
            >
              Latest
            </Link>
          </SheetClose>
        </li>
        {history.map(({ number, editedAt, publishedAt, documentIds }) => (
          <li key={number}>
            <SheetClose asChild>
              <Link
                href={reportDocumentHref(
                  reportPath,
                  documentId && documentIds?.includes(documentId)
                    ? documentId
                    : undefined,
                  number,
                  search,
                )}
                aria-current={number === revision ? "page" : undefined}
                className="hover:bg-accent aria-[current=page]:bg-accent flex min-h-11 items-center justify-between gap-2 rounded-md px-3 py-2 text-sm"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-bold">
                    {publishedAt
                      ? `Published revision ${number}`
                      : `Draft revision ${number}`}
                  </span>
                  {publishedAt ? (
                    <time
                      dateTime={publishedAt.toISOString()}
                      className="text-muted-foreground text-xs"
                    >
                      {format(publishedAt, "PPp")}
                    </time>
                  ) : (
                    editedAt && (
                      <time
                        dateTime={editedAt.toISOString()}
                        className="text-muted-foreground text-xs"
                      >
                        Edited {format(editedAt, "PPp")}
                      </time>
                    )
                  )}
                </span>
              </Link>
            </SheetClose>
          </li>
        ))}
      </ul>
    </SheetContent>
  );
}
