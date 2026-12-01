---
name: frontend-browser-review
description: |
  Use when a change affects what users see or do in the Langfuse browser UI
  (behavior, layout, styling, navigation) and needs a browser check before
  signoff.
---

# Frontend browser review

Whether to drive the browser yourself or hand the developer a URL follows the
Verification section of the root `AGENTS.md`. Drive it for navigation or
multi-step flows, layout that may reflow, bugs visible in the browser, and
signoff of substantial user-visible work.

## Loop

1. Seed the data the flow needs first (`seed-test-data` skill) and open the
   printed deep links instead of navigating by hand.
2. Use the running Cursor Cloud stack, or `pnpm run dev:web` locally unless a
   server is already up. Drive it with Cursor computer use in Cloud, or the
   workspace `playwright` MCP server locally.
3. Exercise the main happy path the change affects.
4. Check for broken layout or spacing, banner overlap or viewport anchoring,
   missing loading/empty/error states, and narrow-width breakage. If the page
   changed materially, compare it against the task's intended behavior or
   sibling patterns.
5. If a Playwright MCP session fails, inspect `/tmp/playwright-mcp`; in Cursor
   Cloud, inspect the run's browser artifacts and Compose logs.

## Report

The flow reviewed, whether it worked, visible regressions or follow-up risks,
and, if review was blocked, exactly what blocked it.
