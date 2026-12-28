import { Card } from "@/src/components/design-system/Card/Card";
import { Button } from "@/src/components/design-system/Button/Button";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";

type ConfirmationCardProps = { name: string; layout?: "card" | "row" } & (
  | { status: "loading" }
  | { status: "error"; retry: () => void }
  | { status: "limited" }
  | { status: "empty" }
  | { status: "unsupported" }
);

/** A capped facet is explanatory text until its full stored value is known. */
export function AgentNameConfirmationCard(props: ConfirmationCardProps) {
  const row = props.layout === "row";
  const Heading = row ? "h3" : "h2";
  const body = (
    <>
      <Heading className="truncate text-sm font-bold" title={props.name}>
        {props.name}
      </Heading>
      {props.status === "loading" && (
        <>
          <p className="text-muted-foreground text-xs" role="status">
            Confirming full agent name…
          </p>
          {!row && (
            <SkeletonGroup>
              <div className="bg-skeleton h-7 w-1/3 rounded" />
              <div className="bg-skeleton mt-4 h-9 rounded" />
            </SkeletonGroup>
          )}
        </>
      )}
      {props.status === "error" && (
        <>
          <p className="text-muted-foreground text-sm" role="status">
            Full agent names could not load.
          </p>
          <div>
            <Button
              text="Retry name lookup"
              variant="outline"
              size="sm"
              onClick={props.retry}
            />
          </div>
        </>
      )}
      {props.status === "limited" && (
        <p className="text-muted-foreground text-sm" role="status">
          Full-name lookup reached its limit. Narrow the period to resolve more
          names.
        </p>
      )}
      {props.status === "empty" && (
        <p className="text-muted-foreground text-sm" role="status">
          No full stored name was found in this period. Refresh discovery to try
          again.
        </p>
      )}
      {props.status === "unsupported" && (
        <p className="text-muted-foreground text-sm" role="status">
          This agent name is too long to open. Record a shorter name to use this
          view.
        </p>
      )}
    </>
  );
  if (row)
    return (
      <article className="ph-no-capture flex min-w-0 flex-col gap-2 px-4 py-3">
        {body}
      </article>
    );
  return (
    <Card>
      <article className="ph-no-capture flex min-h-52 flex-col gap-4 p-4">
        {body}
      </article>
    </Card>
  );
}
