import Link from "next/link";
import { Button } from "@/src/components/design-system/Button/Button";

export function NotebookPublishControls({
  notebookPath,
  revision,
  publication,
  approval,
  isPending,
  error,
  onValidate,
  onPublish,
}: {
  notebookPath: string;
  revision: number;
  publication?: { url: string; revision: number };
  approval: "required" | "ready" | "stale";
  isPending: boolean;
  error?: string;
  onValidate: () => void;
  onPublish: () => void;
}) {
  if (publication) {
    return (
      <Link href={publication.url}>
        Open publication {publication.revision}
      </Link>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="outline"
        type="button"
        disabled={isPending}
        onClick={onValidate}
        text="Validate draft"
      />
      {approval === "ready" && (
        <Button
          type="button"
          disabled={isPending}
          onClick={onPublish}
          text={`Approve and publish revision ${revision}`}
        />
      )}
      {approval === "stale" && (
        <Link href={notebookPath}>Open the latest draft to review it</Link>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
