import { Button } from "@/src/components/design-system/Button/Button";

type ConfirmationCardProps = { name: string } & (
  | { status: "loading" }
  | { status: "error"; retry: () => void }
  | { status: "limited" }
  | { status: "empty" }
  | { status: "unsupported" }
);

/** A capped facet is explanatory text until its full stored value is known. */
export function AgentNameConfirmationCard(props: ConfirmationCardProps) {
  return (
    <article className="ph-no-capture flex min-w-0 flex-col gap-2 px-4 py-3">
      <h3 className="truncate text-sm font-bold" title={props.name}>
        {props.name}
      </h3>
      {props.status === "loading" && (
        <p className="text-muted-foreground text-xs" role="status">
          Confirming full agent name…
        </p>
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
    </article>
  );
}
