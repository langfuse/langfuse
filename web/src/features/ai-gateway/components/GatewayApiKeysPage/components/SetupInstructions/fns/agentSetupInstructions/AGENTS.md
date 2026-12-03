# Agent setup instructions

The Langfuse docs own this content; these builders are a condensed copy:

- API: https://langfuse.com/docs/ai-gateway/get-started/first-request
- Claude Code and Claude Desktop: https://langfuse.com/integrations/developer-tools/claude-code-gateway
- Codex: https://langfuse.com/integrations/developer-tools/codex-gateway
- OpenCode: https://langfuse.com/integrations/developer-tools/opencode-gateway
- GitHub Copilot CLI and app: https://langfuse.com/integrations/developer-tools/github-copilot-gateway

Change the docs first (`langfuse/langfuse-docs`), then mirror the change here. Don't add steps, paths, or env vars the docs don't describe; paths differ per tool (`/anthropic` vs `/anthropic/v1`), so copy each from its integration page.

Builders never receive the secret key; they emit `GATEWAY_KEY_PLACEHOLDER`, which `StepCodeSection` swaps for the key at render time.
