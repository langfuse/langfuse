import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { RadioCardGroup } from "@/src/components/design-system/RadioCardGroup/RadioCardGroup";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";

import { OAuthPageShell } from "./OAuthPageShell";

export type OAuthConsentAccess = "read" | "write";

export type OAuthConsentOrganization = { id: string; name: string };

const ACCESS_OPTIONS = [
  { value: "read", label: "Read only" },
  { value: "write", label: "Read and write" },
] as const satisfies readonly { value: OAuthConsentAccess; label: string }[];

/** OAuthConsentCard asks the signed-in user which organization an OAuth client may use, and how. */
export function OAuthConsentCard(props: {
  clientName: string;
  redirectTarget: string;
  organizations: OAuthConsentOrganization[];
  orgId: string | null;
  onOrgChange: (orgId: string) => void;
  access: OAuthConsentAccess;
  onAccessChange: (access: OAuthConsentAccess) => void;
  pendingDecision: "approve" | "deny" | null;
  onApprove: () => void;
  onDeny: () => void;
}) {
  const hasOrganizations = props.organizations.length > 0;
  const isDeciding = props.pendingDecision !== null;

  return (
    <OAuthPageShell>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold break-all">{props.clientName}</h1>
          <Badge
            color="warning"
            text="Unverified"
            title="Langfuse has not verified this application. Only continue if you started this connection."
          />
        </div>
        <p className="text-muted-foreground text-sm">
          wants to access your Langfuse data through the MCP server. Langfuse
          will send you back to{" "}
          <span className="text-foreground font-bold break-all">
            {props.redirectTarget}
          </span>
          .
        </p>
      </div>

      {hasOrganizations ? (
        <>
          <FormField
            label="Organization"
            description="The application can use the projects you can access in this organization."
            required
          >
            {(field) => (
              <SelectInput<string>
                id={field.id}
                aria-describedby={field.inputDescribedById}
                value={props.orgId ?? ""}
                onValueChange={props.onOrgChange}
                placeholder="Select an organization"
                search={{ placeholder: "Search organizations" }}
                options={props.organizations.map((organization) => ({
                  value: organization.id,
                  label: organization.name,
                }))}
              />
            )}
          </FormField>

          <FormField
            label="Access"
            description="Access never exceeds your own role in each project, and ends if you lose access."
          >
            {(field) => (
              <RadioCardGroup<OAuthConsentAccess>
                id={field.id}
                aria-label="Access"
                aria-describedby={field.inputDescribedById}
                options={ACCESS_OPTIONS}
                value={props.access}
                onValueChange={props.onAccessChange}
              />
            )}
          </FormField>
        </>
      ) : (
        <p className="text-sm">
          You aren&apos;t a member of any organization yet. Create or join one,
          then connect again.
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <Button
          text="Allow access"
          shouldFill
          onClick={props.onApprove}
          disabled={!hasOrganizations || props.orgId === null || isDeciding}
          loading={props.pendingDecision === "approve"}
        />
        <Button
          text="Deny"
          variant="outline"
          shouldFill
          onClick={props.onDeny}
          disabled={isDeciding}
          loading={props.pendingDecision === "deny"}
        />
      </div>
    </OAuthPageShell>
  );
}
