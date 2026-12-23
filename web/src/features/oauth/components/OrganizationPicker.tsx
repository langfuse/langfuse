import { Form } from "@/src/components/design-system/Form/Form";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";

/** OrganizationPicker chooses the organization the client acts in. */
export function OrganizationPicker({
  organizations,
  value,
  onValueChange,
  description,
}: {
  organizations: { value: string; label: string }[];
  value: string;
  onValueChange: (organizationId: string) => void;
  description: string | undefined;
}) {
  return (
    <Form.Field label="Organization" description={description}>
      {(field) => (
        // The closed select shows the picked organization's name.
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
            emptyMessage="You have no organizations"
          />
        </div>
      )}
    </Form.Field>
  );
}
