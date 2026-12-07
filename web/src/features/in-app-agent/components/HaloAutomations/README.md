# Halo automations frontend

## Owner map

- `ConnectedHaloAutomations` chooses overview or detail from the URL; project
  settings owns internal-feature, assistant-enabled, and `haloAutomations:read` gates.
- `ConnectedHaloAutomationOverview` owns list queries, lifecycle mutations, and
  the `haloAutomations:CUD` gate for create and owner-only row actions. `HaloAutomationTable`
  owns local search and renders the supplied actions and detail links.
- `ConnectedHaloAutomationDetail` owns the detail query, edit and manual-run
  controls, and their owner and `haloAutomations:CUD` gates. History and
  transcript are available to the owner without mutation access.
- `ConnectedHaloAutomationDialog` connects create/save mutations to the
  prop-driven form, which owns its draft and trigger fields.
- `ConnectedHaloRunHistory` owns history pagination and transcript selection;
  its hooks and transcript component fetch persisted data.

The server remains authoritative for authorization. UI permission checks are
only presentation gates and must not replace server checks.
