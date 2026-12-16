---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A user action reports success or failure inline or through a notification.
keywords:
  - "toastOperations"
  - "toast"
  - "inline error"
---

## Rule

Follow the [error and success feedback guidelines](../../web/docs/error-feedback.md): prefer inline feedback over toasts, silence global error toasts when handling failures inline, and remove unused `toastOperations.ts` entries when dropping a toast.

## Guidance

Saving a project name returns a conflict. Show “A project with this name already exists” beside the input and suppress the global error toast for that handled failure. Leave unexpected failures visible. If this was the last caller of the rename toast, delete its entry from `toastOperations.ts`.

## When this does not apply

Background operations without an inline surface may need a toast.
