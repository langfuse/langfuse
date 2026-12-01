# `agents/openai.yaml`

Codex reads `agents/openai.yaml` for a skill's UI metadata; the agent never
loads it. Copy the shape of an existing skill's file. Quote every string
value and keep keys unquoted.

```yaml
interface:
  display_name: "Frontend Feature Architecture"
  short_description: "Build, change, or refactor React features"
  default_prompt: "Use $frontend-large-feature-architecture to build, change, or refactor this large frontend surface."

policy:
  allow_implicit_invocation: true
```

- `interface.display_name`: title shown in skill lists.
- `interface.short_description`: 25-64 characters; `scripts/generate_openai_yaml.py`
  rejects other lengths.
- `interface.default_prompt`: one sentence that names the skill as
  `$<skill-name>`.
- `interface.icon_small`, `interface.icon_large`: optional icon paths relative
  to the skill directory, kept in `assets/`.
- `policy.allow_implicit_invocation`: optional, default true. When false, the
  skill stays out of the model context unless invoked as `$<skill-name>`.
- The upstream schema also has `interface.brand_color` and
  `dependencies.tools` (MCP dependencies); no skill here uses them.
