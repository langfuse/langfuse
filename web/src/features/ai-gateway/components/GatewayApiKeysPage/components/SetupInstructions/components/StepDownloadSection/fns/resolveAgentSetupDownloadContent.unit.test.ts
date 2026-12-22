import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import { resolveAgentSetupDownloadContent } from "./resolveAgentSetupDownloadContent";

describe("resolveAgentSetupDownloadContent", () => {
  const template = JSON.stringify(
    {
      inferenceGatewayApiKey: GATEWAY_KEY_PLACEHOLDER,
      managedMcpServers: [
        {
          name: "github",
          headers: { Authorization: `Bearer ${GATEWAY_KEY_PLACEHOLDER}` },
        },
      ],
    },
    null,
    2,
  );

  it("keeps the placeholder when no secret key is available", () => {
    expect(
      resolveAgentSetupDownloadContent(template, "application/json", undefined),
    ).toBe(template);
  });

  it("prefills and JSON-escapes the secret key in JSON files", () => {
    const secretKey = 'sk-lf-test-"quoted"\\key';
    const resolved = resolveAgentSetupDownloadContent(
      template,
      "application/json",
      secretKey,
    );

    expect(JSON.parse(resolved)).toEqual({
      inferenceGatewayApiKey: secretKey,
      managedMcpServers: [
        {
          name: "github",
          headers: { Authorization: `Bearer ${secretKey}` },
        },
      ],
    });
  });
});
