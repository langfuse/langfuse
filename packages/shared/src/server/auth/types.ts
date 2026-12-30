import z from "zod";
import { Plan } from "../../features/entitlements/plans";
import { CloudConfigRateLimit } from "../../interfaces/rate-limits";
import { MakeOptional } from "../../";
import type { ActiveIngestionLimit } from "../ingestionLimits/types";

export type AuthHeaderValidVerificationResult = {
  validKey: true;
  scope: ApiAccessScope;
};

export type AuthHeaderValidVerificationResultIngestion = {
  validKey: true;
  scope: ApiAccessScopeIngestion;
};

type BaseApiAccessScope = {
  projectId: string | null;
};

type ApiAccessScopeMetadata = {
  orgId: string;
  organizationCreatedAt?: string | null;
  plan: Plan;
  rateLimitOverrides: z.infer<typeof CloudConfigRateLimit>;
  apiKeyId: string;
  publicKey: string;
  isIngestionSuspended: boolean | null | undefined;
  isInAppAgentKey?: boolean;
  // The org's opt-in for read-access audit events, carried here so recording
  // a read needs no extra query. Null for credentials that carry no org, such
  // as the self-hosted admin key; read it from the org instead.
  accessAuditLogEnabled: boolean | null;
  ingestionLimits?: ActiveIngestionLimit[];
};

export type ApiAccessScopeIngestion = BaseApiAccessScope &
  MakeOptional<ApiAccessScopeMetadata>;

export type ApiAccessScope = BaseApiAccessScope & ApiAccessScopeMetadata;

// Gateway ingestion token don't specify the originating API key as they might be
// batched across users
export type ApiAccessScopeWithOptionalApiKeyId = Omit<
  ApiAccessScope,
  "apiKeyId"
> & {
  apiKeyId?: string;
};
