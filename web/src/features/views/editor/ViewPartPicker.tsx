import { useRef, useState, type ComponentProps } from "react";
import {
  Activity,
  BookOpen,
  Bot,
  Braces,
  ChartNoAxesCombined,
  ClipboardCheck,
  Database,
  FileText,
  FlaskConical,
  Grid2X2,
  History,
  Layers,
  LayoutDashboard,
  ListFilter,
  Merge,
  MessagesSquare,
  Network,
  Sigma,
  Table,
  Users,
  type IconComponent,
} from "@langfuse/icons";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { WidgetTypeIllustration } from "@/src/features/dashboard-blocks/WidgetTypeIllustration";
import { chartOptions } from "@/src/features/dashboard-blocks/multi-query/ChartTypePicker";
import {
  BLOCK_CATALOG,
  REQUEST_CATALOG,
  TRANSFORM_CATALOG,
} from "@/src/features/views/catalog";
import {
  RESOURCE_CATALOG,
  RESOURCE_IDS,
  type ResourceId,
} from "@/src/features/views/data/resources";
import {
  type BlockKind,
  type ViewBlock,
  type ViewRequest,
  type ViewTransform,
} from "@/src/features/views/definition/schema";

export type RequestSelection =
  | { kind: "resource"; resource: ResourceId }
  | { kind: Exclude<ViewRequest["kind"], "resource"> };

export type BlockSelection =
  | {
      kind: "chart";
      chartType: Extract<ViewBlock, { kind: "chart" }>["chartType"];
    }
  | { kind: Exclude<BlockKind, "chart"> };

type PickerSelection =
  | { kind: "block"; onSelect: (selection: BlockSelection) => void }
  | { kind: "request"; onSelect: (selection: RequestSelection) => void }
  | { kind: "transform"; onSelect: (kind: ViewTransform["kind"]) => void };

type Choice = {
  id: string;
  label: string;
  description: string;
  icon: IconComponent;
  illustration?: string;
  onSelect: () => void;
};

const blockIcons: Record<Exclude<BlockKind, "chart">, IconComponent> = {
  filter: ListFilter,
  markdown: FileText,
  cards: Grid2X2,
  table: Table,
  eventsTable: Activity,
  trace: Network,
};

const resourceIcons: Record<ResourceId, IconComponent> = {
  datasets: Database,
  datasetItems: Table,
  datasetRuns: FlaskConical,
  experiments: FlaskConical,
  prompts: MessagesSquare,
  prompt: FileText,
  promptVersions: History,
  skills: BookOpen,
  skillVersions: History,
  sessions: Layers,
  scores: ClipboardCheck,
  users: Users,
  models: Bot,
  scoreConfigs: ListFilter,
  annotationQueues: ClipboardCheck,
  dashboards: LayoutDashboard,
  widgets: ChartNoAxesCombined,
  evaluators: FlaskConical,
};

const requestIcons: Record<
  Exclude<ViewRequest["kind"], "resource">,
  IconComponent
> = {
  metrics: ChartNoAxesCombined,
  observations: Activity,
  trace: Network,
  sample: Braces,
};

function groupsFor(
  selection: PickerSelection,
): { label: string; tiles: boolean; choices: Choice[] }[] {
  if (selection.kind === "block") {
    return [
      {
        label: "Charts",
        tiles: true,
        choices: chartOptions.map((option) => ({
          id: option.value,
          label: option.value === "PIVOT_TABLE" ? "Pivot table" : option.label,
          description: "",
          icon: ChartNoAxesCombined,
          illustration: option.value,
          onSelect: () =>
            selection.onSelect({ kind: "chart", chartType: option.value }),
        })),
      },
      {
        label: "Content and controls",
        tiles: false,
        choices: (
          [
            "cards",
            "table",
            "markdown",
            "filter",
            "eventsTable",
            "trace",
          ] as const
        ).map((kind) => ({
          id: kind,
          label: BLOCK_CATALOG[kind].label,
          description: BLOCK_CATALOG[kind].description,
          icon: blockIcons[kind],
          ...(kind === "markdown" ? { illustration: "MARKDOWN" } : {}),
          onSelect: () => selection.onSelect({ kind }),
        })),
      },
    ];
  }
  if (selection.kind === "request") {
    return [
      {
        label: "Query APIs",
        tiles: false,
        choices: (["metrics", "observations", "trace"] as const).map(
          (kind) => ({
            id: kind,
            label: REQUEST_CATALOG[kind].label,
            description: REQUEST_CATALOG[kind].description,
            icon: requestIcons[kind],
            onSelect: () => selection.onSelect({ kind }),
          }),
        ),
      },
      {
        label: "Project APIs",
        tiles: false,
        choices: RESOURCE_IDS.map((resource) => ({
          id: resource,
          label: RESOURCE_CATALOG[resource].label,
          description: RESOURCE_CATALOG[resource].description,
          icon: resourceIcons[resource],
          onSelect: () => selection.onSelect({ kind: "resource", resource }),
        })),
      },
      {
        label: "Demo data",
        tiles: false,
        choices: [
          {
            id: "sample",
            label: REQUEST_CATALOG.sample.label,
            description: REQUEST_CATALOG.sample.description,
            icon: requestIcons.sample,
            onSelect: () => selection.onSelect({ kind: "sample" }),
          },
        ],
      },
    ];
  }
  return [
    {
      label: "Transform rows",
      tiles: false,
      choices: (["join", "compute"] as const).map((kind) => ({
        id: kind,
        label: TRANSFORM_CATALOG[kind].label,
        description: TRANSFORM_CATALOG[kind].description,
        icon: kind === "join" ? Merge : Sigma,
        onSelect: () => selection.onSelect(kind),
      })),
    },
  ];
}

const titles = {
  block: "Add widget",
  request: "Add API request",
  transform: "Add transform",
};
const buttonClassName =
  "hover:bg-accent focus-visible:ring-ring flex focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset";

function PickerDialog({
  selection,
  closeDialog,
}: {
  selection: PickerSelection;
  closeDialog: () => void;
}) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const needle = query.trim().toLowerCase();
  const groups = groupsFor(selection)
    .map((group) => ({
      ...group,
      choices: group.choices.filter((choice) =>
        `${choice.label} ${choice.description}`.toLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.choices.length > 0);
  const choose = (choice: Choice) => {
    closeDialog();
    choice.onSelect();
  };
  return (
    <Dialog
      title={titles[selection.kind]}
      size="lg"
      closeLabel="Cancel"
      initialFocusRef={searchRef}
      noCapture
    >
      <Dialog.Body separators="both">
        <div className="flex min-w-0 flex-col gap-5">
          <SearchInput
            ref={searchRef}
            value={query}
            onChange={setQuery}
            onSubmit={setQuery}
            placeholder={
              selection.kind === "request" ? "Search APIs" : "Search choices"
            }
          />
          <div className="flex max-h-[60vh] min-w-0 flex-col gap-5 overflow-y-auto">
            {groups.map((group) => (
              <section
                key={group.label}
                aria-label={group.label}
                className="flex min-w-0 flex-col gap-2"
              >
                <h3 className="text-muted-foreground text-xs font-bold">
                  {group.label}
                </h3>
                {group.tiles ? (
                  <div className="grid grid-cols-3 gap-2 md:auto-cols-fr md:grid-flow-col md:grid-cols-none">
                    {group.choices.map((choice) => (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={() => choose(choice)}
                        className={`${buttonClassName} min-w-0 flex-col items-center gap-1.5 rounded-lg p-2 text-center`}
                      >
                        <WidgetTypeIllustration type={choice.illustration!} />
                        <span className="text-xs">{choice.label}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="grid min-w-0 content-start divide-y">
                    {group.choices.map((choice) => (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={() => choose(choice)}
                        className={`${buttonClassName} min-w-0 items-center gap-3 rounded-sm py-2 pr-3 pl-1.5 text-left`}
                      >
                        <span className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-md">
                          <choice.icon
                            size="base"
                            color="default"
                            aria-hidden
                          />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col md:flex-row md:items-baseline md:gap-3">
                          <span className="md:w-44 md:shrink-0">
                            {choice.label}
                          </span>
                          <span
                            className="text-muted-foreground text-xs md:truncate"
                            title={choice.description}
                          >
                            {choice.description}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ))}
            {groups.length === 0 && (
              <p
                className="text-muted-foreground py-8 text-center text-sm"
                role="status"
              >
                No matching choices
              </p>
            )}
          </div>
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

/** Uses the dashboard picker presentation and owns its selection and dialog lifecycle. */
export function ViewPartPicker(
  props: PickerSelection & {
    children: ComponentProps<typeof DialogController<void>>["children"];
  },
) {
  return (
    <DialogController
      renderDialog={({ closeDialog }) => (
        <PickerDialog selection={props} closeDialog={closeDialog} />
      )}
    >
      {props.children}
    </DialogController>
  );
}
