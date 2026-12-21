# Halo automations frontend

## Owner map

- `ConnectedHaloAutomationsShell` owns the shared Halo automations `<Page>` shell, breadcrumbs, and internal-feature, assistant-enabled, and `haloAutomations:read` gates.
- `ConnectedHaloAutomationsPage` owns `/project/[projectId]/halo/automations` (and redirects legacy `?automationId=` links to the nested detail route).
- `ConnectedHaloAutomationCreatePage` owns `/project/[projectId]/halo/automations/new`, prefilling `HaloAutomationForm` from an optional `?template=` selection.
- `ConnectedHaloAutomationDetailPage` owns `/project/[projectId]/halo/automations/[automationId]`.
- `ConnectedHaloAutomationOverview` owns list queries, lifecycle mutations, the `haloAutomations:CUD` gate, `HaloAutomationsEmptyState`, `HaloAutomationTemplateDialog`, and `HaloAutomationTable`.
- `ConnectedHaloAutomationDetail` owns detail/history queries, inline save, pause/resume, manual run, and transcript modal wiring. `HaloAutomationDetail` renders pause/resume and run-now actions, inline `HaloAutomationForm`, and run history.
- `HaloAutomationForm` owns the prop-driven automation configuration form using design-system `TimeInput` and `CronInput` fields.

The server remains authoritative for authorization. UI permission checks are
only presentation gates and must not replace server checks.
