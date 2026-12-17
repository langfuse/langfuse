# Error and success feedback

Show as few toasts as possible. Render errors and confirmations inline where the user is looking, and never blame the user when the cause is on our side.

- **Missing or forbidden main entity:** Render a full-page `ErrorPage` and silence the query toast with `meta.silentHttpCodes`.
- **Background or secondary queries:** Fail quietly with `ErrorBanner` (panels, cards, tiles), `InlineErrorState` (table cells, dropdowns), or `"–"`, and silence the toast via `meta.silentAllErrors` or `meta.silentHttpCodes`, including `422` resource limits and failed refetches over stale data.
- **Global query error seam:** Failed refetches while cached data is still on screen (`query.state.data !== undefined`, including loaded infinite-query pages, `initialData`, and refetched suspense queries) stay silent while still reporting to Sentry; queries using `placeholderData` or `keepPreviousData` drop their placeholder on error and still toast if the new key has no cached data. At most one query-error toast renders at a time: multiple unsilenced first-load query errors within 10 seconds merge into `"Some data on this page couldn't load"` with a `Retry` action that refetches the failed keys (mutations are unaffected).
- **Failed user actions (mutations):** Show the error inline where the action happened (`FormError`, dialog error, or next to the button) using `useMutation({ onError })` to replace the global toast (a per-call `onError` on `mutate`/`mutateAsync` still toasts).
- **Known permissions:** Disable the control and wrap it in `DisabledActionTooltip` explaining why instead of letting the request fail.
- **Slow or async jobs:** Show an inline pending state (`Spinner` or a loading button) or optimistic UI, not a success toast.
- **Success:** Do not toast when the result is visible on screen; use an inline micro-confirmation (such as `CopyIconButton`) otherwise, and keep a success toast only for off-screen results with a useful link.
- **Toasts as fallback only:** Use an error toast only when no inline surface exists, the originating dialog was dismissed, or a truly global event occurs (offline, session expired). When toasting, use the typed toast helpers (`showErrorToast`, `showSuccessToast`, `showToast`; Sonner `toast` is lint-prohibited); when removing a toast, drop its unused `toastOperations.ts` entry.
- **Copy:** Plain words in sentence case, no blame, no exclamation marks, and never raw tRPC titles like `"Forbidden"`, `"Not Found"`, or `"Precondition Failed"`.
- **Sentry:** Do not report expected preconditions (missing resource, lack of access) as errors; if `useMutation`'s `onError` reports unexpected failures via `reportTrpcErrorWithoutToast`, pair any `mutateAsync` `catch` with `reportNonTrpcError` so errors are not reported twice.
