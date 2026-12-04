import { useState } from "react";
import Link from "next/link";
import { ArrowUpDown } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/src/components/ui/dropdown-menu";
import { type RouterOutputs } from "@/src/utils/api";
import { NotebookProperties } from "../NotebookProperties/NotebookProperties";
import { getNotebookProperties } from "../../fns/getNotebookProperties";

type Notebook = RouterOutputs["notebooks"]["view"];
type InboxLayout = Extract<Notebook["layout"], { kind: "inbox" }>;

export function NotebookInbox({
  layout,
  documents,
  documentId,
  notebookPath,
  revision,
}: {
  layout: InboxLayout;
  documents: Notebook["documents"];
  documentId?: string;
  notebookPath: string;
  revision?: number;
}) {
  const [sort, setSort] = useState("");
  const propertyDisplay = layout.propertyDisplay;
  const sortFields =
    propertyDisplay ??
    Array.from(
      new Set(
        documents.flatMap(({ properties }) =>
          isPropertyRecord(properties) ? Object.keys(properties) : [],
        ),
      ),
      (key) => ({ key, label: key }),
    );
  const sortField = sortFields.find(({ key }) => key === sort.slice(1));
  const sortedDocuments = sortField
    ? [...documents].sort((left, right) =>
        compareProperty(
          sortableProperty(left.properties, sortField.key),
          sortableProperty(right.properties, sortField.key),
          sort.startsWith("-"),
        ),
      )
    : documents;
  return (
    <nav
      aria-label="Notebook documents"
      className="bg-surface max-h-44 shrink-0 overflow-y-auto border-b md:max-h-none md:w-64 md:border-r md:border-b-0"
    >
      <div className="bg-surface sticky top-0 z-10 flex items-center justify-between border-b px-3 py-2">
        <h2 className="text-muted-foreground text-xs font-bold">Documents</h2>
        {sortFields.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton icon={ArrowUpDown} label="Sort documents" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="ph-no-capture">
              <DropdownMenuRadioGroup
                value={sortField ? sort : ""}
                onValueChange={setSort}
              >
                <DropdownMenuRadioItem value="">
                  Notebook order
                </DropdownMenuRadioItem>
                {sortFields.flatMap(({ key, label }) => [
                  <DropdownMenuRadioItem key={`+${key}`} value={`+${key}`}>
                    {label} ascending
                  </DropdownMenuRadioItem>,
                  <DropdownMenuRadioItem key={`-${key}`} value={`-${key}`}>
                    {label} descending
                  </DropdownMenuRadioItem>,
                ])}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <ul className="space-y-0.5 p-1.5">
        {sortedDocuments.map(({ documentId: id, title, properties }) => {
          const entries = getNotebookProperties(properties, propertyDisplay);
          return (
            <li key={id}>
              <Link
                href={`${notebookPath}/${encodeURIComponent(id)}${revision ? `?revision=${revision}` : ""}`}
                aria-current={id === documentId ? "page" : undefined}
                className="hover:bg-accent/60 focus-visible:ring-ring aria-[current=page]:bg-accent block w-full rounded-md px-2.5 py-2 text-sm focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
              >
                <span className="block truncate font-bold" title={title}>
                  {title}
                </span>
                {entries.length > 0 && (
                  <div className="mt-1">
                    <NotebookProperties entries={entries} placement="inbox" />
                  </div>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function isPropertyRecord(
  properties: unknown,
): properties is Record<string, unknown> {
  return (
    !!properties && typeof properties === "object" && !Array.isArray(properties)
  );
}

function sortableProperty(
  properties: Notebook["documents"][number]["properties"],
  key: string,
) {
  if (!isPropertyRecord(properties)) return undefined;

  const value = Object.prototype.propertyIsEnumerable.call(properties, key)
    ? properties[key]
    : undefined;
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return value;
}

const propertyCollator = new Intl.Collator(undefined, { numeric: true });

function compareProperty(
  left: ReturnType<typeof sortableProperty>,
  right: ReturnType<typeof sortableProperty>,
  descending: boolean,
) {
  if (left === undefined) return right === undefined ? 0 : 1;
  if (right === undefined) return -1;
  if (typeof left !== typeof right) {
    const order = propertyCollator.compare(typeof left, typeof right);
    return descending ? -order : order;
  }
  const order =
    typeof left === "number" && typeof right === "number"
      ? left - right
      : propertyCollator.compare(String(left), String(right));
  return descending ? -order : order;
}
