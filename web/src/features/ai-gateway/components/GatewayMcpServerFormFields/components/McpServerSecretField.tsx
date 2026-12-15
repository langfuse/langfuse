import type { UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Form } from "@/src/components/design-system/Form/Form";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

export function McpServerSecretField({
  form,
  name,
  label,
  readOnly,
  required,
  hasExisting,
  description,
  placeholder,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  name: "authHeaderValue" | "oauthClientSecret";
  label: string;
  readOnly: boolean;
  required: boolean;
  hasExisting: boolean;
  description: string;
  placeholder: string;
}) {
  if (readOnly) {
    return (
      <div className="flex items-center gap-2 text-xs">
        <span className="text-foreground font-bold">{label}</span>
        <Badge
          color={hasExisting ? "success" : "filled"}
          size="sm"
          text={hasExisting ? "Configured" : "Not configured"}
        />
      </div>
    );
  }
  return (
    <div className="ph-no-capture">
      <Form.PasswordInputField
        control={form.control}
        name={name}
        label={label}
        required={required}
        description={description}
        autoComplete="new-password"
        placeholder={placeholder}
      />
    </div>
  );
}
