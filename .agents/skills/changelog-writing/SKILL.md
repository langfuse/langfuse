---
name: changelog-writing
description: Use when a finished Langfuse feature branch needs a changelog entry or draft for the langfuse-docs changelog.
---

# Changelog writing

- Entries live in `langfuse/langfuse-docs` under `content/changelog/`
  (`YYYY-MM-DD-<slug>.mdx`; sibling checkout `../langfuse-docs`). Read 3-5
  recent posts and copy their structure and tone.
- Link the matching docs pages under `content/` (for example
  `content/docs/`, `content/self-hosting/`), or name the page to create.
- Write for users, in second person ("you can now ..."): what changed, why it
  matters, how to use it. Keep implementation detail only where it helps a
  user.
- Output: a short summary, the full post, whether an image would help and
  what it should show, and the docs links.
