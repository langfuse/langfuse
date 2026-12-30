import { renderHook } from "@testing-library/react";

import {
  buildDefaultGatewayMcpServerFormValues,
  useGatewayMcpServerForm,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

it("applies the name rules to new servers only, so existing servers stay editable", () => {
  const params = {
    initialValues: {
      ...buildDefaultGatewayMcpServerFormValues(),
      name: "github_",
      url: "https://example.com/mcp",
    },
    gatewayBaseUrl: "https://gateway.example.com",
  };

  const created = renderHook(() => useGatewayMcpServerForm(params));
  expect(created.result.current.submitDisabledReason).toMatch(/underscore/);

  const edited = renderHook(() =>
    useGatewayMcpServerForm({
      ...params,
      existingServer: {
        url: params.initialValues.url,
        authType: "NONE",
        hasSharedCredential: false,
      },
    }),
  );
  expect(edited.result.current.submitDisabledReason).toBeUndefined();
});
