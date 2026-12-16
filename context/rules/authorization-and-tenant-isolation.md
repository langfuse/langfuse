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

Every protected read and write requires authentication and role-based authorization for the requested action, resource and tenant. Caller-supplied roles, resource IDs or tenant identifiers must never expand access.

## Guidance

A user can edit project A but submits the ID of a trace in project B. An update by trace ID alone would cross the project boundary. The update must match both the authorized project and the trace ID, so the trace in B remains unchanged regardless of which entry point receives the request.

## When this does not apply

Individual handlers need no duplicate checks when a shared guard enforces the same permissions for every entry point.
