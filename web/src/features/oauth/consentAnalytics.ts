import type { ClientTrust } from "@/src/features/oauth/server/consent";

// OAuth consent funnel: shown, then approved or declined. Metadata only: how
// far Langfuse trusts the client and counts, never the client's name or host,
// the scopes it asked for, or the organization picked.

type OAuthConsentProperties = {
  clientTrust: ClientTrust;
  /** Scopes the client asked for. */
  requestedScopeCount: number;
  /** Organizations the user could authorize for. */
  organizationCount: number;
};

export type OAuthConsentEventMap = {
  "oauth_consent:view": OAuthConsentProperties;
  "oauth_consent:approve": OAuthConsentProperties & {
    grantedScopeCount: number;
  };
  "oauth_consent:deny": OAuthConsentProperties;
};
