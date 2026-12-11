import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import {
  GatewayMcpCapabilitySchema,
  GatewayMcpServerNameSchema,
  GatewayMcpServerStatusSchema,
  GatewayMcpServerUrlSchema,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const gatewayMcpServerFormSchema = z.object({
  name: GatewayMcpServerNameSchema,
  url: GatewayMcpServerUrlSchema.superRefine((rawUrl, ctx) => {
    const trimmed = rawUrl.trim();
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Enter a valid http:// or https:// server URL.",
      });
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      ctx.addIssue({
        code: "custom",
        message: "Server URL must start with https:// or http://.",
      });
    }
    if (parsed.username || parsed.password) {
      ctx.addIssue({
        code: "custom",
        message: "Server URL cannot include embedded credentials.",
      });
    }
    if (parsed.hash || trimmed.includes("#")) {
      ctx.addIssue({
        code: "custom",
        message: "Server URL cannot include a # fragment.",
      });
    }
  }),
  status: GatewayMcpServerStatusSchema,
  disabledCapabilities: z.array(GatewayMcpCapabilitySchema),
});

export type GatewayMcpServerFormValues = z.infer<
  typeof gatewayMcpServerFormSchema
>;

export function useGatewayMcpServerForm({
  initialValues,
  gatewayBaseUrl,
}: {
  initialValues: GatewayMcpServerFormValues;
  gatewayBaseUrl: string;
}) {
  const form = useForm<GatewayMcpServerFormValues>({
    resolver: zodResolver(gatewayMcpServerFormSchema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const watchedName = form.watch("name");
  const watchedUrl = form.watch("url");
  const endpointUrl = buildGatewayMcpEndpointUrl(gatewayBaseUrl, watchedName);
  const submitDisabledReason = getSubmitDisabledReason({
    name: watchedName.trim(),
    url: watchedUrl.trim(),
    isFormValid: form.formState.isValid,
  });

  return {
    form,
    endpointUrl,
    submitDisabledReason,
    isDirty: form.formState.isDirty,
  };
}

function getSubmitDisabledReason({
  name,
  url,
  isFormValid,
}: {
  name: string;
  url: string;
  isFormValid: boolean;
}): string | undefined {
  const nameError = getGatewayMcpServerNameError(name);
  if (nameError) return nameError;
  if (!url) return "Enter a server URL.";
  if (!isFormValid) return "Fix the highlighted fields to continue.";
  return undefined;
}
