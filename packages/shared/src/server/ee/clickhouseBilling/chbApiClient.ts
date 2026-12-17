import { randomUUID } from "crypto";

import { SpanKind, type Span } from "@opentelemetry/api";
import { z } from "zod";

import { instrumentAsync } from "../../instrumentation";
import { logger } from "../../logger";

import {
  ChbAccessTokenProvider,
  type ChbAccessTokenConfig,
} from "./chbAccessToken";

/**
 * Thin fetch wrapper for the ClickHouse Billing (CHB) REST API.
 */

export class ChbApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = "ChbApiError";
  }
}

/**
 * CHB returns 409 Conflict on attached-plan mutations when the organization has no
 * active payment method. Callers translate this into the same "needs checkout"
 * UX path the billing dialog already handles.
 */
export class ChbPaymentRequiredError extends ChbApiError {
  constructor(body?: unknown) {
    super(
      "CHB rejected the mutation: no active payment method on the organization",
      409,
      body,
    );
    this.name = "ChbPaymentRequiredError";
  }
}

// A pending change on the attached plan, as GET /attachedplan reports it.
// Kept permissive (no discriminated union) because this is a read path that
// renders the billing page: an unknown type must degrade, not throw.
const ChbAttachedPlanScheduledSchema = z.object({
  type: z.string(), // "upgrade" | "downgrade" | "cancel"
  planCode: z.string().nullish(), // upgrade / downgrade target
  startDate: z.string().nullish(), // upgrade / downgrade effective date
  endDate: z.string().nullish(), // cancel: when the plan ends
});

const ChbAttachedPlanSchema = z.object({
  id: z.string(),
  // When the plan starts. m3ter keeps plan dates without a time, so this is
  // midnight UTC of the start day.
  startDate: z.string().nullish(),
  plan: z
    .object({
      code: z.string().nullish(),
    })
    .nullish(),
  period: z
    .object({
      startDate: z.string().nullish(),
      // CHB's period end is exclusive (`endDateExclusive` on its side).
      endDate: z.string().nullish(),
    })
    .nullish(),
  payment: z
    .object({
      status: z.string().nullish(), // "active" | "past-due" | "failed"
      provider: z
        .object({
          name: z.string().nullish(),
          customerId: z.string().nullish(),
        })
        .nullish(),
    })
    .nullish(),
  scheduled: ChbAttachedPlanScheduledSchema.nullish(),
});
export type ChbAttachedPlan = z.infer<typeof ChbAttachedPlanSchema>;

const ChbCheckoutSessionSchema = z.object({
  checkoutUrl: z.url(),
  // ClickHouse Organization ID — persisted on the Langfuse org right away so a
  // checkout retry recovers the same CH org instead of orphaning one.
  organizationId: z.uuid(),
});
export type ChbCheckoutSession = z.infer<typeof ChbCheckoutSessionSchema>;

// An organization's open bill, as POST /bills/query reports it. Permissive for
// the same reason as the attached plan: a field CHB leaves out must surface as
// "no reading" to the caller, not fail the whole batch it arrived in.
const ChbBillSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  startDate: z.string().nullish(),
  // Exclusive, like the attached plan's period end.
  endDate: z.string().nullish(),
  // Accrued metered usage of the open bill: CHB counts only its USAGE line
  // items, so the plan's fixed fee (STANDING_CHARGE, reported as `plan`) and
  // prorated upgrade deltas (DEBIT_MEMO, invoiced on their own) are not in it.
  // `amount` is a **major-unit** USD figure (1250.68 means $1,250.68) --
  // unlike `ChbInvoice.amount`, which is minor units. Read it through
  // `chbBillUsageAmountUSD`, which is the one place that encodes this. `asOf`
  // is when CHB last exported the bill.
  usage: z
    .object({
      amount: z.number().nullish(),
      currency: z.string().nullish(),
      asOf: z.string().nullish(),
    })
    .nullish(),
  // The plan's fixed fee on the open bill: the total of its STANDING_CHARGE
  // line items, in the same major-unit USD as `usage`. The fee is billed in
  // advance, so `startDate`/`endDate` are the period it covers, which can be
  // the one after the bill's own. Absent when the bill has no standing charge.
  // Read it through `chbBillPlanAmountUSD`.
  plan: z
    .object({
      amount: z.number().nullish(),
      currency: z.string().nullish(),
      startDate: z.string().nullish(),
      endDate: z.string().nullish(),
    })
    .nullish(),
});
export type ChbBill = z.infer<typeof ChbBillSchema>;

const ChbBillListSchema = z.array(ChbBillSchema);

const ChbInvoiceSchema = z.object({
  id: z.string().nullish(),
  number: z.string().nullish(),
  status: z.string().nullish(), // "draft" | "open" | "paid" | "void" | "uncollectible"
  currency: z.string().nullish(),
  createdAt: z.string().nullish(),
  // Minor units (cents for USD)
  amount: z.number().nullish(),
  hostedUrl: z.string().nullish(),
  pdfUrl: z.string().nullish(),
});
export type ChbInvoice = z.infer<typeof ChbInvoiceSchema>;

const ChbInvoiceListSchema = z.object({
  invoices: z.array(ChbInvoiceSchema).default([]),
});

const ChbPortalSessionSchema = z.object({
  portalUrl: z.string(),
});

const ChbMigrationSchema = z.object({
  // The CHB organization the plans are attached to, the same one on every
  // call for a Stripe customer.
  organizationId: z.uuid(),
});

const REQUEST_TIMEOUT_MS = 25_000;
// `/migrate` provisions the organization and attaches the plans before it
// answers, polling m3ter along the way, so a call can take over a minute. The
// cap stays below the load balancer's idle timeout, so whoever asked for the
// migration still gets the answer.
const MIGRATE_TIMEOUT_MS = 90_000;

type ChbRequestOptions = {
  /**
   * APM span name for the CHB operation, e.g. `chb.checkout_session.create`.
   * Named after the operation rather than the route so a path carrying an id
   * does not fan one operation out into unrelated APM resources.
   */
  operation: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  /** CH-Organization-Id header — required for org-scoped endpoints */
  chOrganizationId?: string;
  body?: unknown;
  idempotencyKey?: string;
  searchParams?: Record<string, string>;
  timeoutMs?: number;
};

export class ChbApiClient {
  private readonly tokenProvider: ChbAccessTokenProvider;

  constructor(
    private readonly config: {
      baseUrl: string;
      auth: ChbAccessTokenConfig;
    },
  ) {
    this.tokenProvider = new ChbAccessTokenProvider(config.auth);
  }

  private requestUrl(opts: ChbRequestOptions): URL {
    // Relative join against a trailing slash, so a base url carrying a path
    // prefix keeps it instead of having it replaced.
    const url = new URL(
      opts.path.replace(/^\//, ""),
      `${this.config.baseUrl.replace(/\/$/, "")}/`,
    );
    for (const [key, value] of Object.entries(opts.searchParams ?? {})) {
      url.searchParams.set(key, value);
    }
    return url;
  }

  /**
   * One span per HTTP attempt, so a token replay shows as two attempt spans —
   * each with the token mint it triggered nested underneath — rather than as
   * one opaque slow call.
   */
  private async send(
    url: URL,
    opts: ChbRequestOptions,
    attempt: number,
  ): Promise<Response> {
    return await instrumentAsync(
      { name: "chb.api.request", spanKind: SpanKind.CLIENT },
      async (span) => {
        span.setAttributes({
          "http.method": opts.method,
          "http.route": opts.path,
          "peer.hostname": url.hostname,
          "chb.operation": opts.operation,
          "chb.attempt": attempt,
        });

        const response = await fetch(url, {
          method: opts.method,
          headers: {
            authorization: `Bearer ${await this.tokenProvider.getToken()}`,
            ...(opts.chOrganizationId
              ? { "CH-Organization-Id": opts.chOrganizationId }
              : {}),
            ...(opts.body !== undefined
              ? { "content-type": "application/json" }
              : {}),
            ...(opts.idempotencyKey
              ? { "Idempotency-Key": opts.idempotencyKey }
              : {}),
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          // The base URL is operator-configured; an unexpected redirect is an
          // error, not something to follow with a bearer token attached.
          redirect: "error",
          signal: AbortSignal.timeout(opts.timeoutMs ?? REQUEST_TIMEOUT_MS),
        });

        span.setAttribute("http.status_code", response.status);
        return response;
      },
    );
  }

  private async request(opts: ChbRequestOptions): Promise<unknown> {
    const outcome = await instrumentAsync(
      { name: opts.operation, spanKind: SpanKind.CLIENT },
      async (span) => {
        span.setAttributes({
          "http.method": opts.method,
          "http.route": opts.path,
          ...(opts.chOrganizationId
            ? { "chb.ch_organization_id": opts.chOrganizationId }
            : {}),
          ...(opts.idempotencyKey
            ? { "chb.idempotency_key": opts.idempotencyKey }
            : {}),
        });

        try {
          return {
            thrown: undefined,
            body: await this.sendWithReplay(opts, span),
          };
        } catch (error) {
          // A 409 is the "organization needs a payment method" UX branch, not
          // an incident — which is why it is deliberately not logged as an
          // error either. Carrying it out of the span instead of throwing
          // through it keeps instrumentAsync from marking the operation as an
          // APM error, so a routine checkout prompt cannot inflate the error
          // rate this instrumentation exists to make readable.
          if (error instanceof ChbPaymentRequiredError) {
            span.setAttribute("chb.payment_required", true);
            return { thrown: error, body: undefined };
          }
          throw error;
        }
      },
    );

    // Rethrown outside the span so the caller contract is unchanged.
    if (outcome.thrown) throw outcome.thrown;
    return outcome.body;
  }

  private async sendWithReplay(
    opts: ChbRequestOptions,
    span: Span,
  ): Promise<unknown> {
    const url = this.requestUrl(opts);

    let response = await this.send(url, opts, 1);
    if (response.status === 401) {
      // CHB rejected a token we still considered fresh — revoked, or the Auth0
      // signing key rotated. A 401 means CHB did no work, and the retry carries
      // the same idempotency key, so replaying once with a new token is safe.
      logger.warn("[CHB API] Token rejected, retrying with a fresh one", {
        method: opts.method,
        path: opts.path,
      });
      span.setAttribute("chb.token_replayed", true);
      this.tokenProvider.invalidate();
      response = await this.send(url, opts, 2);
    }

    span.setAttribute("http.status_code", response.status);

    const responseBody = await response
      .json()
      .catch(() => undefined as unknown);

    if (response.status === 409) {
      throw new ChbPaymentRequiredError(responseBody);
    }
    if (!response.ok) {
      logger.error("[CHB API] Request failed", {
        method: opts.method,
        path: opts.path,
        status: response.status,
        body: responseBody,
      });
      throw new ChbApiError(
        `CHB API ${opts.method} ${opts.path} failed with status ${response.status}`,
        response.status,
        responseBody,
      );
    }

    return responseBody;
  }

  async createCheckoutSession(params: {
    organizationId?: string;
    /** Names the CH organization when checkout creates it. */
    name?: string;
    email: string;
    planCode: string;
    returnUrl: string;
    idempotencyKey?: string;
  }): Promise<ChbCheckoutSession> {
    // CHB rejects a blank name (400) but defaults one when the field is
    // absent, so a whitespace-only name is dropped rather than sent.
    const name = params.name?.trim();
    const body = await this.request({
      operation: "chb.checkout_session.create",
      method: "POST",
      path: "checkout-sessions",
      body: {
        ...(params.organizationId
          ? { organizationId: params.organizationId }
          : {}),
        ...(name ? { name } : {}),
        email: params.email,
        planCode: params.planCode,
        returnUrl: params.returnUrl,
        // Required by CHB. Without an opId there is nothing to dedupe against,
        // so a fresh key makes the call unique rather than rejected.
        idempotencyKey: params.idempotencyKey ?? randomUUID(),
      },
      idempotencyKey: params.idempotencyKey,
    });
    return ChbCheckoutSessionSchema.parse(body);
  }

  /**
   * The organization's current attached plan. CHB scopes the attached-plan
   * routes by the CH-Organization-Id header, there is no id in the path; a 404
   * means the organization has none.
   */
  async getAttachedPlan(params: {
    chOrganizationId: string;
    /**
     * Billing-page reads only. An incomplete `scheduled` object becomes null
     * so the page still renders. The webhook omits this so a bad payload
     * stays a 500 and CHB retries it.
     */
    degradeIncompleteScheduled?: boolean;
  }): Promise<ChbAttachedPlan> {
    const body = await this.request({
      operation: "chb.attachedplan.get",
      method: "GET",
      path: "attachedplan",
      chOrganizationId: params.chOrganizationId,
      searchParams: { fields: "plan,period,payment,scheduled" },
    });
    const parsed = ChbAttachedPlanSchema.safeParse(body);
    if (parsed.success) return parsed.data;
    if (!params.degradeIncompleteScheduled) {
      throw parsed.error;
    }
    const scheduledFailed = parsed.error.issues.some(
      (issue) => issue.path[0] === "scheduled",
    );
    if (!scheduledFailed) {
      throw parsed.error;
    }
    const record =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const stripped = ChbAttachedPlanSchema.safeParse({
      ...record,
      scheduled: null,
    });
    if (!stripped.success) {
      throw parsed.error;
    }
    logger.warn(
      "[CHB API] Dropped incomplete attached-plan scheduled payload",
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path,
          code: issue.code,
        })),
      },
    );
    return stripped.data;
  }

  /** Upgrade now, schedule a downgrade for the cycle end, or cancel the plan. */
  async setScheduledChange(params: {
    chOrganizationId: string;
    change: {
      type: "upgrade" | "downgrade" | "cancel";
      when: "immediate" | "billing_cycle_end";
      planCode?: string;
    };
    idempotencyKey?: string;
  }): Promise<void> {
    await this.request({
      operation: "chb.attachedplan.scheduled.set",
      method: "PUT",
      path: "attachedplan/scheduled",
      chOrganizationId: params.chOrganizationId,
      body: params.change,
      idempotencyKey: params.idempotencyKey,
    });
  }

  /** Clear a pending scheduled change — reactivate / undo plan switch. */
  async clearScheduledChange(params: {
    chOrganizationId: string;
    idempotencyKey?: string;
  }): Promise<void> {
    await this.request({
      operation: "chb.attachedplan.scheduled.clear",
      method: "DELETE",
      path: "attachedplan/scheduled",
      chOrganizationId: params.chOrganizationId,
      idempotencyKey: params.idempotencyKey,
    });
  }

  /**
   * The open bill of each organization, with its accrued usage and plan fee.
   * CHB serves this from its billing warehouse rather than from m3ter, so it
   * can be polled without spending m3ter's rate limit, at the cost of lagging
   * by up to one warehouse export (`usage.asOf`). Not scoped by header: the
   * organizations are the request body, 1 to 100 of them. An organization
   * without an open bill is absent from the result rather than an error.
   */
  async queryBills(params: {
    chOrganizationIds: string[];
  }): Promise<ChbBill[]> {
    const body = await this.request({
      operation: "chb.bills.query",
      // POST because CHB's API toolkit has no QUERY method yet.
      method: "POST",
      path: "bills/query",
      body: { organizationIds: params.chOrganizationIds },
      searchParams: { fields: "usage,plan" },
    });
    return ChbBillListSchema.parse(body);
  }

  /**
   * Issued invoices, most recent first. Unlike the attached-plan routes this
   * one is scoped by an `organizationId` query parameter.
   */
  async listInvoices(params: {
    chOrganizationId: string;
  }): Promise<ChbInvoice[]> {
    const body = await this.request({
      operation: "chb.invoices.list",
      method: "GET",
      path: "invoices",
      chOrganizationId: params.chOrganizationId,
      searchParams: { organizationId: params.chOrganizationId },
    });
    return ChbInvoiceListSchema.parse(body).invoices;
  }

  /**
   * Moves a Langfuse Stripe customer to CHB: creates or recovers its
   * organization and attaches the plan from `startDate`. CHB keys the call on
   * the Stripe customer, so a repeat finishes an earlier call and answers with
   * the same organization; once a migration completed, a repeat changes
   * nothing, whatever plan or start it names.
   */
  async migrate(params: {
    stripeCustomerId: string;
    planCode: string;
    startDate: string;
    /** Used only when CHB creates the organization. */
    email: string;
    /** Names the organization when CHB creates it. */
    name?: string;
  }): Promise<{ organizationId: string }> {
    // CHB rejects a blank name (400), as it does on checkout.
    const name = params.name?.trim();
    const body = await this.request({
      operation: "chb.migrate",
      method: "POST",
      path: "migrate",
      body: {
        stripeCustomerId: params.stripeCustomerId,
        planCode: params.planCode,
        startDate: params.startDate,
        email: params.email,
        ...(name ? { name } : {}),
      },
      timeoutMs: MIGRATE_TIMEOUT_MS,
    });
    return ChbMigrationSchema.parse(body);
  }

  async createPortalSession(params: {
    chOrganizationId: string;
    returnUrl: string;
  }): Promise<string> {
    const body = await this.request({
      operation: "chb.portal_session.create",
      method: "POST",
      path: "portal-sessions",
      chOrganizationId: params.chOrganizationId,
      body: { returnUrl: params.returnUrl },
    });
    return ChbPortalSessionSchema.parse(body).portalUrl;
  }
}

/** The currency CHB reports bill amounts in; it rejects every other one. */
export const CHB_USAGE_CURRENCY = "USD";

/**
 * A bill amount in USD, or null when it is not a usable figure. A currency
 * other than USD is treated as no reading: CHB asserts USD when it computes
 * the amount, so anything else means the contract moved and the number can no
 * longer be compared against a USD threshold.
 */
const chbAmountUSD = (
  money:
    | { amount?: number | null; currency?: string | null }
    | null
    | undefined,
): number | null => {
  if (money?.amount == null || !Number.isFinite(money.amount)) return null;
  if (
    money.currency != null &&
    money.currency.toUpperCase() !== CHB_USAGE_CURRENCY
  ) {
    return null;
  }
  return money.amount;
};

/**
 * The open bill's accrued usage in USD, or null when CHB did not report a
 * usable figure. Returning null rather than 0 keeps "no reading" distinct from
 * "nothing spent yet" -- a caller comparing against a spend threshold must skip
 * the former and evaluate the latter.
 */
export const chbBillUsageAmountUSD = (bill: ChbBill): number | null =>
  chbAmountUSD(bill.usage);

/**
 * The open bill's plan fee in USD: 0 when the bill has no standing charge
 * (CHB then leaves `plan` out), null when CHB reported one without a usable
 * figure. Like `chbBillUsageAmountUSD`, null is "no reading", which a caller
 * must not fold into the total as 0.
 */
export const chbBillPlanAmountUSD = (bill: ChbBill): number | null =>
  bill.plan == null ? 0 : chbAmountUSD(bill.plan);

/**
 * The CHB REST configuration an app reads from its own environment. Optional
 * everywhere except the audience, which is defaulted in both env schemas.
 */
export type ChbApiClientEnv = {
  CLICKHOUSE_BILLING_BASE_URL?: string;
  CLICKHOUSE_BILLING_AUTH0_DOMAIN?: string;
  CLICKHOUSE_BILLING_AUTH0_CLIENT_ID?: string;
  CLICKHOUSE_BILLING_AUTH0_CLIENT_SECRET?: string;
  CLICKHOUSE_BILLING_AUTH0_AUDIENCE: string;
};

/**
 * Build a client from an app's env, or null when the CHB REST surface is not
 * fully configured. Callers treat null as "CHB unavailable" and fail closed — a
 * partially configured deployment must not reach CHB unauthenticated.
 *
 * The env is passed in rather than read here: web and worker each validate
 * their own environment, and this module is the transport both of them share.
 */
export const buildChbApiClient = (
  env: ChbApiClientEnv,
): ChbApiClient | null => {
  if (
    !env.CLICKHOUSE_BILLING_BASE_URL ||
    !env.CLICKHOUSE_BILLING_AUTH0_DOMAIN ||
    !env.CLICKHOUSE_BILLING_AUTH0_CLIENT_ID ||
    !env.CLICKHOUSE_BILLING_AUTH0_CLIENT_SECRET
  ) {
    return null;
  }
  return new ChbApiClient({
    baseUrl: env.CLICKHOUSE_BILLING_BASE_URL,
    auth: {
      auth0Domain: env.CLICKHOUSE_BILLING_AUTH0_DOMAIN,
      clientId: env.CLICKHOUSE_BILLING_AUTH0_CLIENT_ID,
      clientSecret: env.CLICKHOUSE_BILLING_AUTH0_CLIENT_SECRET,
      audience: env.CLICKHOUSE_BILLING_AUTH0_AUDIENCE,
    },
  });
};
