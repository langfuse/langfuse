import Link from "next/link";
import { type Status } from "@/src/components/ui/StatusBadge/StatusBadge";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { LockedActionButton } from "@/src/features/plan-locks/components/LockedActionButton/LockedActionButton";
import { IntegrationCardHeader } from "@/src/features/projects/components/IntegrationCardHeader/IntegrationCardHeader";

/** The settings card that links to a blob storage export's settings page. */
export function BlobStorageIntegrationCard(props: {
  /** What the export sends, e.g. "your trace data". */
  exportedData: string;
  status: Status | undefined;
  isLoading: boolean;
  hasAccess: boolean;
  /**
   * Whether an export is stored. It stays reachable after a downgrade, so its
   * status is visible and it can be deleted.
   */
  isConfigured: boolean;
  configureHref: string;
  docsHref: string;
  /** Link text for `docsHref`, without the arrow. */
  docsLabel: string;
}) {
  return (
    <Card className="p-3">
      <IntegrationCardHeader
        status={props.status}
        isLoading={props.isLoading}
        hasAccess={props.hasAccess}
      >
        <span className="font-bold">Blob Storage</span>
      </IntegrationCardHeader>
      <p className="text-primary mb-4 text-sm">
        Configure scheduled exports of {props.exportedData} to S3 compatible
        storages, Azure Blob Storage, or Google Cloud Storage. Set up a
        scheduled export to your own storage for data analysis or backup
        purposes.
      </p>
      <div className="flex items-center gap-2">
        <LockedActionButton
          lock="blob-exports"
          variant="secondary"
          hasAccess={props.hasAccess}
          isAlwaysOpen={props.isConfigured}
          href={props.configureHref}
        >
          Configure
        </LockedActionButton>
        <Button asChild variant="ghost">
          <Link href={props.docsHref} target="_blank">
            {props.docsLabel} ↗
          </Link>
        </Button>
      </div>
    </Card>
  );
}
