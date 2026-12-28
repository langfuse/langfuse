# Halo automations frontend

## Owner map

- `ConnectedHaloAutomationsPage` owns the `/project/[projectId]/halo/automations` page shell and enforces internal-feature, assistant-enabled, and `haloAutomations:read` gates.
- `ConnectedHaloAutomations` chooses overview or detail from the URL.
- `ConnectedHaloAutomationOverview` owns list queries, lifecycle mutations, and
  the `haloAutomations:CUD` gate for create and owner-only row actions. `HaloAutomationTable`
  owns local search and renders the supplied actions and detail links.
- `ConnectedHaloAutomationDetail` owns the detail and history queries,
  pagination, and dialog controllers. `HaloAutomationDetail` renders the
  edit and manual-run controls for owners with `haloAutomations:CUD` and
  history for owners regardless of mutation access.
- `ConnectedHaloAutomationDialog` connects create/save mutations to the
  prop-driven form, which owns its draft and trigger fields.

The server remains authoritative for authorization. UI permission checks are
only presentation gates and must not replace server checks.
