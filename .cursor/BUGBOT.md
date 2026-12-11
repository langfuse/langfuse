# Bugbot review rules

## Risk rating

A High or Critical risk rating blocks automatic approval and requires a human reviewer. Rate a PR at least **High risk** when it matches a rule below, even if the code looks correct. These rules raise a PR for human review. They are not bugs: do not report a match as a finding unless you also verified a defect.

### Tenant scope

Every ClickHouse query is filtered by `project_id`, but the caller chooses the value. Rate High when a change:

- passes a `projectId` or project scope to a repository function, query-AST entry point, or ClickHouse, Postgres, or S3 read, and the value does not come from the authenticated context (tRPC `ctx` of `protectedProjectProcedure` and similar, the API key's auth scope) or from a queue job payload;
- adds a read across projects, or a loop over projects or organizations;
- adds or widens an opt-out from tenancy enforcement, such as a query-AST tenancy bypass or a raw query without a project filter;
- adds an endpoint, tRPC procedure, or job that reads customer data on a base procedure (`publicProcedure`, `authenticatedProcedure`) or route without project authorization.

### Egress

Rate High when a change adds a new outbound destination or path for data:

- a new `fetch`, HTTP client, or SDK call to a host the code does not already use;
- a new dependency that does network I/O;
- new code that writes customer data to an external store or URL;
- weaker SSRF or URL validation, such as changes to `validateWebhookURL`, `validateOutboundUrlHost`, or `validateWebCalloutUrl`, or a new outbound call that skips them.

Customer-configured egress (webhooks, blob storage export, LLM connections, PostHog, Mixpanel) is fine when it reuses the existing validated paths.

### Not High risk by these rules alone

Tests, seeders, fixtures, type-only changes, and refactors that keep the same project source and the same destinations.
