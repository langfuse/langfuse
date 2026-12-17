const BLOCK = "bg-muted-foreground/15 rounded-xs";
const BLOCK_STRONG = "bg-muted-foreground/30 rounded-xs";

/** A topic map in miniature: blocks sized like its areas. */
function TopicsGlyph() {
  return (
    <span aria-hidden className="flex h-10 shrink-0 gap-0.5">
      <span className={BLOCK_STRONG + " w-7"} />
      <span className="flex w-10 flex-col gap-0.5">
        <span className="flex flex-1 gap-0.5">
          <span className={BLOCK + " flex-1"} />
          <span className={BLOCK_STRONG + " w-3.5"} />
        </span>
        <span className="flex flex-1 gap-0.5">
          <span className={BLOCK_STRONG + " w-3.5"} />
          <span className={BLOCK + " flex-1"} />
        </span>
      </span>
    </span>
  );
}

/** The dashed box that invites setting up topics. Its wrapper decides what a click does. */
export const AGENT_TOPICS_BOX =
  "hover:bg-muted/50 focus-visible:ring-foreground/40 flex items-center gap-3 rounded-md border border-dashed p-4 focus-visible:ring-2 focus-visible:outline-hidden";

export function AgentTopicsInvite() {
  return (
    <>
      <TopicsGlyph />
      <span className="flex min-w-0 flex-col text-sm">
        <span className="font-bold">Set up topics</span>
        <span className="text-muted-foreground">
          Cluster traces into patterns
        </span>
      </span>
    </>
  );
}
