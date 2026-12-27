import { isIP } from "node:net";
import { type Provider } from "next-auth/providers/index";

import {
  getSecureOutboundHttpAgents,
  validateOutboundResolvedIp,
} from "@langfuse/shared/src/server";
import { discoveryWhitelistFromEnv } from "@/src/ee/features/multi-tenant-sso/validateSsoConfig";

const logContext = "Multi-tenant SSO sign-in";

/** withSignInSsrfGuard blocks internal addresses on every openid-client request the provider makes at sign-in. */
export function withSignInSsrfGuard<T extends Provider>(provider: T): T {
  return { ...provider, httpOptionsHook: signInHttpOptions };
}

/** signInHttpOptions rejects internal IP literals and returns an agent that validates resolved IPs at connect time. */
function signInHttpOptions(
  url: URL,
  options: OpenidClientHttpOptions,
): OpenidClientHttpOptions {
  rejectInternalIpLiteral(url);
  // AUTH_HTTPS_PROXY's agent resolves target hosts at the proxy
  if (options.agent) return {};
  return { agent: secureAgentFor(url) };
}

/** rejectInternalIpLiteral throws for internal IP-literal hosts, which Node connects to without a DNS lookup. */
function rejectInternalIpLiteral(url: URL): void {
  const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
  if (!isIP(hostname)) return;
  validateOutboundResolvedIp({
    hostname,
    ip: hostname,
    whitelist: discoveryWhitelistFromEnv(),
    logContext,
  });
}

/** secureAgentFor returns the pooled connect-time-validating agent for the URL's protocol. */
function secureAgentFor(url: URL): unknown {
  const { httpAgent, httpsAgent } = getSecureOutboundHttpAgents({
    whitelist: discoveryWhitelistFromEnv(),
    logContext,
  });
  if (url.protocol === "https:") return httpsAgent;
  return httpAgent;
}

/** OpenidClientHttpOptions is the subset of openid-client request options the guard reads or sets. */
type OpenidClientHttpOptions = { agent?: unknown };
