---
area: Security and performance
globs: ["**/*.ts", "**/*.rs", "**/*.sql"]
applies_when: An entry point reads or writes resources under a user, role or tenant context.
keywords:
  - "RBAC"
  - "tenant isolation"
  - "projectId"
  - "organizationId"
  - "permission check"
---

## Rule

Verify auth and RBAC on every changed read/write path. Check for bypasses and privilege escalation through roles, resource IDs, and tenant context. Upstream checks must cover every entry point.

## Guidance

A user can edit project A but submits the ID of a trace in project B. Checking edit rights on A and then updating by trace ID alone crosses the project boundary. Scope the update to both the authorized project and trace ID. Verify the trace in B is unchanged through every entry point that calls the update.

## When this does not apply

A shared guard suffices if every entry point passes through it.
