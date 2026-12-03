---
name: langfuse
description: References for working with Langfuse, including tracing, prompts, datasets, evaluations, and integrations.
---

# Langfuse

Read the relevant reference below for the task at hand.

## Notebooks

When asked to build a report or an evidence review, save a notebook draft and
include its reader URL as a Markdown link in your final reply so it is available
when the user returns to the conversation from a completion notification.
Use Simple (`default`) with a document named `main` for
a report, or Inbox for a queue of documents, with properties such as status or
priority. Keep document and block IDs stable across edits so links survive.

Write one JSON block per line. For example, a text block is
`{"id":"findings","schema":"text@1","props":{},"content":[{"type":"paragraph","content":[{"type":"text","text":"Findings go here."}]}]}`.
Link to other blocks with `#block-id` or a document reader URL followed by
`#block-id`. Use live queries and embeds for evidence that should resolve at
read time. Use `get_notebook` before editing and pass its revision number as
`baseRevision` when saving.

When the user asks to publish, call `validate_notebook` and request publication
with the returned revision and fingerprint. If the draft changes, validate
again and request fresh approval. Share the pinned link after publication.
