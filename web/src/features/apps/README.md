# Apps internal preview

Project admins save an app as one prebuilt HTML document or an external HTTPS
URL. Saving creates an immutable version. Placements pin a version and reject
concurrent updates using their expected revision. Creating an app also creates
its standalone placement. The working example fills the source editor and uses
the same save and validation path as uploaded or pasted HTML.

![Saved project explorer example reading its authorized project](docs/project-explorer.png)

Access requires a Cloud deployment, an explicitly allowlisted employee user,
and the current project permissions. Internal view controls navigation and
embedded app visibility; it does not grant access. The allowlist defaults empty.

## Owners

- `contracts.ts` owns source, placement, context and backend call schemas.
- `server/` owns access, persistence, placement/resource authorization and
  validation/packaging of hosted HTML.
- `components/AppsPage.tsx` and `AppDetailsPage.tsx` own create, version and
  placement workflows. Drafts are local state; saved state stays in tRPC.
- `components/AppSourceEditor.tsx` owns paste/upload and the copyable authoring
  contract in `authoring.ts`.
- `components/AppViewPage.tsx` owns standalone mounting.
- `components/AppPlacements.tsx` resolves enabled placements for native surfaces.
- `components/AppFrame.tsx` and `runtime.ts` own one mounted frame/channel and
  host-local query navigation. Browser integration effects clean up listeners,
  requests and frames when the mount changes.
- `pages/api/apps/` owns the authenticated call route and external frame relay.

## Placement adapters

- Standalone: `/project/<projectId>/apps/<appId>/view?placementId=<placementId>`.
- Annotation queues: apps appear with the evidence for trace, observation and
  session items. Native scoring, comments, locking and navigation remain owned
  by annotation queues.
- Dashboards: apps appear as cards beside the existing dashboard grid. Native
  drag-and-drop app placement and grid geometry are deferred.
- Tool calls: an exact tool name matches TOOL observation details. Calls nested
  inside ChatML messages are deferred; provider call IDs are not observation IDs.

## Runtime and data limits

Hosted HTML is capped at 1 MB and accepts one bundled classic inline script,
inline CSS and inert document content. It cannot depend on remote assets or
runtime imports. Use system fonts; the host page's font policy can block embedded
fonts. The controlled loader owns bootstrap, nested opaque frames,
script hashes and browser capability restrictions. Browser DNS-prefetch and
preconnect behavior needs explicit security review; this preview does not claim
absolute zero network egress.

The host sends project/app/version/placement identity, viewer ID and name, and
the placement target (`queueId`, `dashboardId` or `toolName`, when applicable), and
an authorized selected resource's type and identifiers. Resource input/output
and metadata are not supplied by this first version. Hosted apps can request
`project.get` with empty params. Trace lists, generation metrics, raw SQL,
arbitrary endpoint access and write actions are not supported.

External apps receive the disclosed context at the configured destination and
may use their own backend. They cannot use the Langfuse data-read bridge. Setup
discloses that data leaves the viewer's browser and may leave the Langfuse
region. A URL version pins the destination, not the content served by it.

Standalone apps see app-local query state. The host stores it under `app_*`
parameters and supports push/replace plus browser Back/Forward without replacing
the frame or pinned version. Query state must remain nonsensitive: shared or
refreshed URLs can reach infrastructure request logs.

Management, version history and embedded content use the canonical
`ph-no-capture` boundary for PostHog replay and the supported
`data-sentry-block` boundary for Sentry Replay, including frame attributes.
Portaled selectors contain only static surface names and version numbers/modes. This employee preview adds no product
analytics events. App operation logs omit HTML, destination URLs, context and
message payloads; they contain authorized identity, method and outcome metadata.

App-local query state may contain app data. Browser telemetry removes every
`app_*` query key and value from URLs, including navigation/referrer/entry fields.
This also follows the canonical `targetPath` and `callbackUrl` auth wrappers,
decoding once per wrapper through four nested levels. Deeper unresolved redirect
values are omitted from telemetry and excluded from replay.
The address bar and shareable URL keep that state. Both browser replay recorders
are disabled on an initial Apps page and stop before SPA navigation enters Apps
or app query state; they remain stopped until a normal-page reload. Ordinary
analytics and real error reporting continue with sanitized URLs. This narrower
replay coverage avoids relying on DOM text masks for URL metadata.
