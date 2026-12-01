---
name: skill-creator
description: Use when creating or editing a shared Langfuse agent skill under .agents/skills. Covers location, frontmatter, description limits, and progressive disclosure.
---

# Skill creator

- Shared skills live in `.agents/skills/<name>/`; `.claude/skills/` and other
  provider copies are generated. Keep `name` equal to the folder name.
- The body loads only after the skill triggers, so every "when to use" signal
  goes in `description`, not in a body section.
- `description`: put the trigger ("Use when …") in the first 100 characters
  (Cursor truncates around there) and keep the whole text at most 250
  characters; every description loads into every session. No angle brackets.
- Keep `SKILL.md` to what an agent needs on every run. Move detail needed only
  in some cases to `references/*.md`, linked from `SKILL.md` with when to read
  it, one level deep. Put deterministic, repeatedly rewritten steps in
  `scripts/` and run them before relying on them.
- Write only what code, config, and existing `AGENTS.md` files do not already
  say; point to the owner instead of copying. No README, changelog, or install
  notes inside a skill.
- Before moving or deleting a skill file, check whether a workflow or script
  reads it (`rg -n "skills/<name>" .github scripts`); keep such paths stable.
- `agents/openai.yaml` holds the skill's Codex UI metadata. When you add one
  or change what the skill is for, read
  [references/openai_yaml.md](references/openai_yaml.md) for the fields.

## Scripts

- `scripts/init_skill.py <name> --path .agents/skills [--resources scripts,references,assets]`
  scaffolds a skill, including `agents/openai.yaml`; set its fields with
  `--interface key=value`.
- `scripts/quick_validate.py <skill-dir>` checks frontmatter keys and
  hyphen-case naming. It needs PyYAML.
