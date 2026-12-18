import { useRouter } from "next/router";
import { useState } from "react";

import type { GatewayMcpDetailTab } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { startGatewayMcpOAuth } from "@/src/features/ai-gateway/fns/gatewayUrls/startGatewayMcpOAuth";
import { stripBasePath } from "@/src/utils/redirect";

export function useGatewayMcpOAuthStart(organizationId: string) {
  const router = useRouter();
  const [authorizingServerId, setAuthorizingServerId] = useState<string | null>(
    null,
  );
  const [errorByServerId, setErrorByServerId] = useState<
    Record<string, string | null>
  >({});

  const clearServerError = (serverId: string) => {
    setErrorByServerId((current) =>
      current[serverId] ? { ...current, [serverId]: null } : current,
    );
  };

  const startOAuth = async (params: {
    serverId: string;
    tab?: Extract<GatewayMcpDetailTab, "connect" | "settings">;
    returnPath?: string;
    onBeforeRedirect?: () => void;
  }) => {
    setAuthorizingServerId(params.serverId);
    setErrorByServerId((current) => ({ ...current, [params.serverId]: null }));
    params.onBeforeRedirect?.();
    try {
      const destination = await startGatewayMcpOAuth({
        organizationId,
        serverId: params.serverId,
        tab: params.tab,
        returnPath: params.returnPath,
      });
      const isRelative = destination.startsWith("/");
      await router.push(isRelative ? stripBasePath(destination) : destination);
      if (isRelative) {
        setAuthorizingServerId(null);
      }
    } catch (error) {
      setAuthorizingServerId(null);
      setErrorByServerId((current) => ({
        ...current,
        [params.serverId]:
          error instanceof Error
            ? error.message
            : "Could not start OAuth sign-in.",
      }));
      throw error;
    }
  };

  return {
    authorizingServerId,
    errorByServerId,
    clearServerError,
    startOAuth,
  };
}
