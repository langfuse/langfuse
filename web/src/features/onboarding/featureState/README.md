# Feature state

## Surface and entry points

The empty states of the Sessions and Users pages. Each page asks `useFeatureFacts` what it knows and turns that into a state with `resolveFeatureState`. While the checks answer, and once the page's check says there is data, it renders its table through `TableReveal`: mounted at once so its queries start with the check, hidden until the check says there is data or 400 ms pass. Otherwise it renders `ConnectedFeatureEmptyState`: the app's `SplashScreen` with two steps — either sending your first trace (`No traces yet` + `Set up tracing`) and the page filling in when there are no traces yet, or adding the missing id with a coding-agent prompt (or by hand) and waiting when traces exist without it — plus a "Learn more" link; or Retry when a check failed. When the sign-in session already knows the project has no traces, the no-traces state paints at once.

## Structure

- The types: the facts, the states and a feature's entry.
- `FEATURE_ENTRIES`: one entry per feature: what it needs, its words, its prompt, its guide and its docs.
- `featureFacts`: joins the page's own check and the tracing check. A yes from the page's check wins, no traces means nothing to show, and an unanswered or failed check is never read as "no".
- `resolveFeatureState`: facts to the state a page shows.
- `useFeatureFacts`: the page's own `hasAny` check, as the page asked it before, and `useHasTracingData`.
- `useHasTracingData`: the tracing pages' check and cache entry, asked on open and on return to the tab, never on an interval; until it answers, the sign-in session's answer stands.
- `FeatureEmptyState`: the pure view, on `SplashScreen`, with stories.
- `TableReveal`: keeps the page's table, the controls it puts in the page header and a deep-linked session peek out of sight until there is something to show.
- `ConnectedFeatureEmptyState`: the remembered Open in tool, links and the two events; "viewed" waits for the tracing check's own answer, not the sign-in session's.
- `useEmptyStateVisitStore`: which empty states were viewed in this visit.

## External consumers

- The Sessions and Users pages.
- It renders through `SplashScreen` and reuses the tracing setup's `BlockHeader` and `ManualSetupLine` and `open-in-agent`'s `PromptActions`, `PromptStep`, `useOpenInAgent` and prompt templates, without changing them.

## State ownership

- Server data stays in tRPC: the page's own check polls every 10 seconds while healthy, fails quietly, stops polling on 401/403, and backs off on other errors; the tracing check runs without an interval.
- Visit memory (one "viewed" per project, feature and state) lives in the store until a reload.
