import json
import re
import sys
from pathlib import Path

rules = Path(__file__).with_name("rules")
template = rules / "_TEMPLATE.md"
header = re.compile(
    r"---\narea: ([A-Za-z0-9][A-Za-z0-9 -]*)\n"
    r"globs: (.+)\napplies_when: ([A-Za-z][A-Za-z0-9 ,.-]+)\n"
    r"(?:keywords:\n((?:  - .+\n)+))?"
    r"(?:lint: (.+)\n)?---\n"
)
headings = ["## Rule", "## Guidance", "## Example", "## When this does not apply"]
snippet = re.compile(r"```[\w.+-]+\n([\s\S]*?)^```[ \t]*(?:\n|$)", re.MULTILINE)


def check_example(text):
    blocks = []
    for label in ("### Invalid", "### Valid"):
        if not text.startswith(label + "\n"):
            raise ValueError("Example requires ### Invalid followed by ### Valid")
        text = text[len(label):].lstrip()
        match = snippet.match(text)
        if not match or not match[1].strip():
            raise ValueError(f"{label} requires a nonempty fenced code snippet with a language")
        blocks.append(match[1].strip())
        text = text[match.end():].strip()
    if text or blocks[0] == blocks[1]:
        raise ValueError("Example must contain only two distinct snippets")


def fields(path):
    text = path.read_text(encoding="utf-8")
    match = header.match(text)
    if not match:
        raise ValueError("expected area, globs, applies_when and optional keywords and lint; see context/README.md")
    area, raw_globs, condition, raw_keywords, raw_lint = match.groups()
    globs = json.loads(raw_globs)
    if not isinstance(globs, list) or not globs or not all(
        isinstance(item, str) and item.strip() for item in globs
    ):
        raise ValueError("globs must be a nonempty array of nonblank strings")
    if any(item.startswith("/") or "\\" in item or ".." in item.split("/") for item in globs):
        raise ValueError("use repository-relative globs with forward slashes")
    keywords = [json.loads(line[4:]) for line in (raw_keywords or "").splitlines()]
    if not all(isinstance(word, str) and word.strip() for word in keywords):
        raise ValueError("keywords must be nonblank strings")
    lint = []
    if raw_lint:
        checks = json.loads(raw_lint)
        if not isinstance(checks, dict) or not checks:
            raise ValueError("lint must map rule IDs to coverage")
        for rule_id, coverage in checks.items():
            if not re.fullmatch(r"[@a-zA-Z0-9_/-]+", rule_id) or coverage not in ("partial", "related"):
                raise ValueError(f"invalid lint entry for {rule_id}: expected partial or related")
            lint.append(rule_id)
    body = text[match.end():]
    masked = snippet.sub(lambda m: " " * (len(m[0]) - 1) + "\n", body)
    markers = list(re.finditer(r"^#{1,2} .*$", masked, re.MULTILINE))
    names = [marker[0] for marker in markers]
    expected = headings.copy()
    if path != template:
        for optional in ("## Guidance", "## Example"):
            if optional not in names:
                expected.remove(optional)
    if names != expected or body[:markers[0].start()].strip():
        raise ValueError("expected Rule, optional Guidance, optional Example, then When this does not apply")
    ends = [marker.start() for marker in markers[1:]] + [len(body)]
    sections = [body[m.end():end].strip() for m, end in zip(markers, ends)]
    for marker, end in zip(markers, ends):
        if marker[0] != "## Example" and re.search(r"^#{3,6} ", masked[marker.end():end], re.MULTILINE):
            raise ValueError("subheadings are only allowed in Example")
    if "## Example" in names:
        check_example(sections[names.index("## Example")])
    return [area.strip(), globs, condition.strip(), *keywords, *lint, *sections]


if not template.is_file():
    sys.exit("missing _TEMPLATE.md")
try:
    placeholders = fields(template)
except ValueError as error:
    sys.exit(f"{template}: {error}")

errors = []
for path in sorted(rules.iterdir()):
    if not path.is_file() or not re.fullmatch(r"(_TEMPLATE|[a-z0-9]+(-[a-z0-9]+)*)\.md", path.name):
        errors.append(f"{path}: expected a kebab-case Markdown file")
        continue
    try:
        values = fields(path)
        if not all(values):
            raise ValueError("empty section")
        if path != template and any(value in placeholders for value in values):
            raise ValueError("replace template placeholders")
    except ValueError as error:
        errors.append(f"{path}: {error}")

if not any(path != template for path in rules.glob("*.md")):
    errors.append("expected _TEMPLATE.md and at least one rule")
if errors:
    sys.exit("\n".join(errors))
