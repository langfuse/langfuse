import Link from "next/link";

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

const BOX =
  "hover:bg-muted/50 focus-visible:ring-foreground/40 flex items-center gap-3 rounded-md border border-dashed p-4 focus-visible:ring-2 focus-visible:outline-hidden";

/** What a press on the box does: open the setup, go to a page, or nothing in a preview. */
export type AgentTopicsInviteAction =
  | { kind: "setup"; onSetup: () => void }
  | { kind: "link"; href: string }
  | { kind: "preview" };

/** The dashed box that invites setting up topics. */
export function AgentTopicsInvite({
  action,
}: {
  action: AgentTopicsInviteAction;
}) {
  const content = (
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
  if (action.kind === "setup")
    return (
      <button
        type="button"
        onClick={action.onSetup}
        className={BOX + " w-full cursor-pointer text-left"}
      >
        {content}
      </button>
    );
  if (action.kind === "link")
    return (
      <Link href={action.href} className={BOX}>
        {content}
      </Link>
    );
  return <div className={BOX}>{content}</div>;
}
