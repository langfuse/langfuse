import Link from "next/link";

import { Form } from "@/src/components/design-system/Form/Form";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { createOrganizationRoute } from "@/src/features/setup/setupRoutes";

type Organization = { value: string; label: string };

/** OrganizationPicker chooses the organization the client acts in; with only one there is nothing to choose. */
export function OrganizationPicker({
  organizations,
  value,
  onValueChange,
  description,
  canCreateOrganizations,
}: {
  organizations: Organization[];
  value: string;
  onValueChange: (organizationId: string) => void;
  description: string | undefined;
  canCreateOrganizations: boolean;
}) {
  if (organizations.length > 1) {
    return (
      <Form.Field label="Organization" description={description}>
        {(field) => (
          <div className="ph-no-capture">
            <SelectInput
              id={field.id}
              aria-describedby={field.inputDescribedById}
              value={value}
              onValueChange={onValueChange}
              options={organizations}
              noCapture
              placeholder="Select an organization"
              search={{ placeholder: "Search organizations" }}
            />
          </div>
        )}
      </Form.Field>
    );
  }
  const [only] = organizations;
  if (!only) {
    return (
      <Form.CompositeField label="Organization" description={description}>
        <NoOrganization canCreateOrganizations={canCreateOrganizations} />
      </Form.CompositeField>
    );
  }
  return (
    <div role="group" aria-label="Organization" className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-bold">Organization</span>
        <span className="ph-no-capture truncate" title={only.label}>
          {only.label}
        </span>
      </div>
      {description ? (
        <p className="text-muted-foreground text-xs">{description}</p>
      ) : null}
    </div>
  );
}

function NoOrganization({
  canCreateOrganizations,
}: {
  canCreateOrganizations: boolean;
}) {
  if (!canCreateOrganizations) {
    return (
      <p className="text-muted-foreground text-sm">
        You are not in an organization yet. Ask an organization admin to invite
        you.
      </p>
    );
  }
  return (
    <p className="text-muted-foreground text-sm">
      You are not in an organization yet.{" "}
      <Link
        href={createOrganizationRoute}
        target="_blank"
        className="text-foreground underline"
      >
        Create an organization
      </Link>
      , then come back to this page.
    </p>
  );
}
