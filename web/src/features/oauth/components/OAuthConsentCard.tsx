import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { RadioCardGroup } from "@/src/components/design-system/RadioCardGroup/RadioCardGroup";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";

import { OAuthPageShell } from "./OAuthPageShell";

export type OAuthConsentAccess = "read" | "write";

export type OAuthConsentProjectGroup = {
  id: string;
  name: string;
  projects: { id: string; name: string }[];
};

const ACCESS_OPTIONS = [
  { value: "read", label: "Read only" },
  { value: "write", label: "Read and write" },
] as const satisfies readonly { value: OAuthConsentAccess; label: string }[];

/** OAuthConsentCard asks the signed-in user which project an OAuth client may use, and how. */
export function OAuthConsentCard(props: {
  clientName: string;
  redirectTarget: string;
  organizations: OAuthConsentProjectGroup[];
  projectId: string | null;
  onProjectChange: (projectId: string) => void;
  maxAccess: OAuthConsentAccess;
  access: OAuthConsentAccess;
  onAccessChange: (access: OAuthConsentAccess) => void;
  pendingDecision: "approve" | "deny" | null;
  onApprove: () => void;
  onDeny: () => void;
}) {
  const hasProjects = props.organizations.some(
    (organization) => organization.projects.length > 0,
  );
  const isDeciding = props.pendingDecision !== null;
  const accessOptions =
    props.maxAccess === "read"
      ? ACCESS_OPTIONS.filter((option) => option.value === "read")
      : ACCESS_OPTIONS;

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

      {hasProjects ? (
        <>
          <FormField
            label="Project"
            description="The application can only use this project."
            required
          >
            {(field) => (
              <SelectInput<string>
                id={field.id}
                aria-describedby={field.inputDescribedById}
                value={props.projectId ?? ""}
                onValueChange={props.onProjectChange}
                placeholder="Select a project"
                search={{ placeholder: "Search projects" }}
                options={props.organizations
                  .filter((organization) => organization.projects.length > 0)
                  .map((organization) => ({
                    type: "group" as const,
                    id: organization.id,
                    label: organization.name,
                    options: organization.projects.map((project) => ({
                      value: project.id,
                      label: project.name,
                    })),
                  }))}
              />
            )}
          </FormField>

          <FormField
            label="Access"
            description={
              props.maxAccess === "read"
                ? "The application asked for read access only. Access never exceeds your own role in the project, and ends if you lose access."
                : "Access never exceeds your own role in the project, and ends if you lose access."
            }
          >
            {(field) => (
              <RadioCardGroup<OAuthConsentAccess>
                id={field.id}
                aria-label="Access"
                aria-describedby={field.inputDescribedById}
                options={accessOptions}
                value={props.access}
                onValueChange={props.onAccessChange}
              />
            )}
          </FormField>
        </>
      ) : (
        <p className="text-sm">
          You don&apos;t have access to any project yet. Create or join a
          project, then connect again.
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <Button
          text="Allow access"
          shouldFill
          onClick={props.onApprove}
          disabled={!hasProjects || props.projectId === null || isDeciding}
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
