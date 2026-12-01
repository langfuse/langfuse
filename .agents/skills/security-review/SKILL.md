---
name: security-review
description: Use when a change or design accepts URLs, makes outbound requests, adds an integration, handles secrets or tenant data, widens permissions, follows redirects, or sends customer UI data to analytics or session replay.
---

# Security review

Recurring findings from Langfuse security reports, to catch at design and
review time. Use it in plan mode too: validation designed into a new
integration costs less than a follow-up CVE.

## How to use

1. Run [references/checklist.md](references/checklist.md) against the change.
2. For each bullet that fires, open its topic file:
   - [outbound-url-validation.md](references/outbound-url-validation.md):
     the change accepts or fetches a user-supplied URL, host, or endpoint.
   - [secret-read-paths.md](references/secret-read-paths.md): a read route
     returns an entity or config blob that also stores a credential.
   - [client-telemetry-privacy.md](references/client-telemetry-privacy.md):
     DOM, browser state, events, logs, or network data reach a third party.

## Review mode

Root `REVIEW.md` owns the finding format. In addition:

- Name the canonical helper or known-good call site the author should copy;
  for SSRF, point at the outbound URL reference instead of re-deriving the fix.
- Missing negative tests (private IP, cross-tenant, missing scope) are
  findings, not nice-to-haves.

## Plan mode

- List the surfaces the feature exposes: forms, public API routes, worker
  entrypoints.
- For each surface that hits the checklist, name the validator or helper and
  the layer it runs at (save, use, connection, redirect).
- "We will validate later" is a design defect; validation ships with the
  surface.

## Extending

Add `references/<topic>.md` only when a finding class recurs across features or
reviews: threat, canonical helpers with paths, known-good call sites, required
defenses, review anti-patterns. Then add a one-line trigger to the checklist
and a bullet above.

`code-review` and `backend-dev-guidelines` defer here for these surfaces.
