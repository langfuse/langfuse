import { ActionButton } from "@/src/components/ActionButton";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/ui/button";
import { SplashScreen } from "@/src/components/ui/SplashScreen";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import {
  onboardingApiKeyCreateInput,
  onboardingApiKeyHint,
} from "@/src/features/apiKey/fns/onboardingApiKey";
import { ApiKeyDetailContent } from "@/src/features/public-api/components/ApiKeyDetailContent";
import { useLangfuseBaseUrl } from "@/src/features/public-api/hooks/useLangfuseEnvCode";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api, reportNonTrpcError } from "@/src/utils/api";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { OpenInAgentButton } from "@/src/features/open-in-agent/components/OpenInAgentButton/OpenInAgentButton";
import { tracingSetupPrompt } from "@/src/features/open-in-agent/constants/promptTemplates";
import { useOpenInAgent } from "@/src/features/open-in-agent/hooks/useOpenInAgent";
import { getSystemRoles } from "@langfuse/shared/rbac";
import { Check, Copy, LockIcon, Sparkles } from "@langfuse/icons";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { useState } from "react";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";

const MANUAL_TRACING_DOCS_URL =
  "https://langfuse.com/docs/observability/get-started";
const CREATE_API_KEYS_DESCRIPTION =
  "Your application needs API keys to send traces to Langfuse.";

function CopyableSnippet({
  projectId,
  value,
  onCopy,
}: {
  projectId: string;
  value: string;
  onCopy?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [isOpenedInTool, setIsOpenedInTool] = useState(false);
  const { rememberedTool, openInTool } = useOpenInAgent(
    projectId,
    tracingSetupPrompt.id,
  );

  const handleCopy = async () => {
    try {
      await copyTextToClipboard(value);
      onCopy?.();
      setCopied(true);
      setTimeout(() => setCopied(false), 1000);
    } catch {
      showToast({
        type: "ERROR",
        title: "Failed to copy to clipboard",
        analytics: {
          operation: "onboarding_prompt.copy",
          errorOrigin: "frontend",
          errorCategory: "internal",
        },
      });
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="bg-muted/50 flex items-center gap-4 rounded-2xl border p-5 shadow-xs">
        <code className="min-w-0 flex-1 font-mono text-xs leading-6 break-words whitespace-pre-wrap sm:text-sm">
          {value}
        </code>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 gap-2"
          onClick={() => handleCopy()}
        >
          {copied ? (
            <Check size="base" color="default" />
          ) : (
            <Copy size="base" color="default" />
          )}
          {copied ? "Copied" : "Copy prompt"}
        </Button>
        <OpenInAgentButton
          prompt={value}
          rememberedTool={rememberedTool}
          onOpenIn={(tool, href) => {
            setIsOpenedInTool(true);
            openInTool(tool, href);
          }}
        />
      </div>
      {isOpenedInTool ? (
        <p className="text-muted-foreground text-xs">
          Nothing happened? Copy the prompt instead.
        </p>
      ) : null}
    </div>
  );
}

export function TracesSetupOnboardingCard({
  projectId,
}: {
  projectId: string;
}) {
  const capture = usePostHogClientCapture();
  const baseUrl = useLangfuseBaseUrl();
  const hasApiKeyCreateAccess = useHasProjectAccess({
    projectId,
    scope: "apiKeys:CUD",
  });
  const { data: session } = useSession();
  const roleSelectionEnabled =
    session?.environment?.apiKeyProjectRoleSelectionEnabled ?? false;
  const keyHint = onboardingApiKeyHint(roleSelectionEnabled);
  // The secret only works with the project it was created in, so a key
  // created before switching projects must not show under the new one.
  const [createdKey, setCreatedKey] = useState<{
    projectId: string;
    secretKey: string;
  } | null>(null);
  const apiKeys = createdKey?.projectId === projectId ? createdKey : null;
  const utils = api.useUtils();
  const mutCreateApiKey = api.projectApiKeys.create.useMutation({
    onSuccess: (data, variables) => {
      utils.projectApiKeys.invalidate();
      setCreatedKey({
        projectId: variables.projectId,
        secretKey: data.secretKey,
      });
    },
  });

  const createApiKey = async () => {
    const input = onboardingApiKeyCreateInput(projectId, roleSelectionEnabled);
    capture("onboarding:tracing_api_key_create_clicked", {
      role: input.role ?? getSystemRoles({ owner: "project", legacy: true })[0],
    });

    try {
      await mutCreateApiKey.mutateAsync(input);
    } catch (error) {
      reportNonTrpcError(error, "setup");
      showToast({
        type: "ERROR",
        title: "Failed to create API key",
        analytics: classifyTrpcToastError(error, "project_api_key.create"),
      });
    }
  };

  return (
    <SplashScreen
      waitingFor="Waiting for first trace"
      title="Time to log your first trace, it only takes a minute"
      description="Get your API keys first, then ask your coding agent to add observability with Langfuse to your application."
      steps={[
        {
          title: "Create API keys",
          description: hasApiKeyCreateAccess
            ? `${CREATE_API_KEYS_DESCRIPTION} ${keyHint.sentence}`
            : CREATE_API_KEYS_DESCRIPTION,
          descriptionInfo: hasApiKeyCreateAccess ? keyHint.tooltip : undefined,
          content: apiKeys ? (
            <ApiKeyDetailContent
              scope="project"
              secretKey={apiKeys.secretKey}
              projectId={projectId}
              baseUrl={baseUrl}
              className="mt-1"
              showSetupTabs={false}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              {hasApiKeyCreateAccess ? (
                <Button
                  onClick={createApiKey}
                  loading={mutCreateApiKey.isPending}
                  className="self-start"
                >
                  Create new API key
                </Button>
              ) : (
                <Button disabled className="self-start">
                  <LockIcon
                    size="base"
                    __rawClassName="mr-2 -ml-0.5"
                    aria-hidden="true"
                  />
                  Create new API key
                </Button>
              )}
              <ActionButton
                href={`/project/${projectId}/settings/api-keys`}
                variant="secondary"
              >
                Manage API keys
              </ActionButton>
            </div>
          ),
        },
        {
          title: "Add tracing with your coding agent",
          badge: (
            <Badge color="filled" leadingIcon={Sparkles} text="Recommended" />
          ),
          description:
            "Paste this prompt into Claude, Cursor, Copilot, or another coding agent.",
          content: (
            <>
              <CopyableSnippet
                projectId={projectId}
                value={tracingSetupPrompt.build({})}
                onCopy={() =>
                  capture("onboarding:tracing_agent_prompt_copy_clicked", {
                    projectId,
                  })
                }
              />
              <div className="mt-3">
                <Link
                  href={MANUAL_TRACING_DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary inline-flex text-sm underline underline-offset-4 hover:no-underline"
                  onClick={() =>
                    capture("onboarding:tracing_manual_docs_link_clicked", {
                      href: MANUAL_TRACING_DOCS_URL,
                      projectId,
                    })
                  }
                >
                  or follow our docs to set up tracing manually
                </Link>
              </div>
            </>
          ),
        },
        {
          title: "Run your app — traces will appear here",
          description:
            "Once your app makes an LLM call, traces show up within seconds.",
        },
      ]}
    />
  );
}
