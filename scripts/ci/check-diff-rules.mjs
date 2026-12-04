import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Repo rules that only make sense for new lines: thousands of older lines
 * predate them, so the check reads the added side of a diff instead of
 * scanning the tree. Renames are detected so a moved file adds only the
 * lines its move changed.
 *
 * Usage: node scripts/ci/check-diff-rules.mjs [--base <rev>] [--allow <rule>]...
 * Without --base the diff starts at the merge base with origin/main. The
 * working tree is compared, so uncommitted edits count locally.
 */

const testFilePattern =
  /(^|\/)(__tests__|tests?)\/|\.(test|spec|clienttest|servertest)\.[cm]?[jt]sx?$/;
const lintConfigPattern =
  /(^|\/)(oxlint\.config\.[cm]?[jt]s|\.oxlintrc(\.json)?|eslint\.config\.[cm]?[jt]s)$/;

export const rules = [
  {
    id: "ticket-id",
    message:
      "internal ticket ids and tracker URLs mean nothing to OSS readers; keep them in branch names (and .agents/skills/** for ids)",
    appliesTo: (path) => !path.startsWith(".agents/skills/"),
    // The host lookbehind keeps service subdomains such as mcp.linear.app.
    pattern: /\b(?:LFE|LFINT)-\d+\b|\bCLI-Q\d+-\d+\b|(?<![\w.-])linear\.app\//,
  },
  {
    id: "skipped-test",
    message:
      "do not add skipped, todo, or commented-out tests; delete them, or gate on the environment with skipIf/runIf",
    appliesTo: (path) => testFilePattern.test(path),
    pattern:
      /\b(?:it|test|describe|suite)(?:\.\w+)*\.(?:skip|todo)\s*\(|\bx(?:it|test|describe)\s*\(|^\s*\/\/\s*(?:it|test|describe)(?:\.\w+)*\s*\(/,
  },
  {
    id: "lint-suppression",
    approval: "lint-suppressions",
    message:
      "new lint suppressions need explicit human approval (the lint-suppression-approved PR label)",
    appliesTo: () => true,
    pattern: /\b(?:eslint|oxlint)-disable(?:-next-line|-line)?\b/,
  },
  {
    id: "lint-config-off",
    approval: "lint-suppressions",
    message:
      "turning a lint rule off needs explicit human approval (the lint-suppression-approved PR label)",
    appliesTo: (path) => lintConfigPattern.test(path),
    pattern: /["']off["']/,
  },
  {
    id: "markdown-image-height",
    message:
      "a fixed height distorts screenshots in previews; use Markdown image syntax or a width-only <img>",
    appliesTo: (path) =>
      /\.mdx?$/.test(path) && !/^README(\.[a-z]+)?\.md$/.test(path),
    pattern: /<img\b[^>]*\bheight\s*=/i,
  },
];

/** Added lines of a `git diff --unified=0` as `{ path, line, text }`. */
export function parseAddedLines(diff) {
  const added = [];
  let path = null;
  let line = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("+++ ")) {
      path = raw === "+++ /dev/null" ? null : raw.slice(6);
      continue;
    }
    const hunk = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (path && raw.startsWith("+")) {
      added.push({ path, line, text: raw.slice(1) });
      line += 1;
    }
  }
  return added;
}

export function findViolations(addedLines, approvals = new Set()) {
  const violations = [];
  for (const added of addedLines) {
    for (const rule of rules) {
      if (rule.approval && approvals.has(rule.approval)) continue;
      if (!rule.appliesTo(added.path) || !rule.pattern.test(added.text)) {
        continue;
      }
      violations.push({ ...added, rule: rule.id, message: rule.message });
    }
  }
  return violations;
}

function git(args) {
  const result = spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function parseArgs(argv) {
  const approvals = new Set();
  let base = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--base") base = argv[++index];
    else if (argv[index] === "--allow") approvals.add(argv[++index]);
    else throw new Error(`Unknown argument: ${argv[index]}`);
  }
  return { base, approvals };
}

function main() {
  const { base, approvals } = parseArgs(process.argv.slice(2));
  const from = base ?? git(["merge-base", "origin/main", "HEAD"]).trim();
  const diff = git([
    "diff",
    "--unified=0",
    "--no-color",
    "--no-ext-diff",
    "--find-renames",
    from,
  ]);
  const violations = findViolations(parseAddedLines(diff), approvals);
  for (const { path, line, rule, message, text } of violations) {
    console.error(`${path}:${line}: [${rule}] ${message}\n    ${text.trim()}`);
  }
  if (violations.length > 0) {
    console.error(`\n${violations.length} added line(s) break repo rules.`);
    process.exitCode = 1;
  } else {
    console.log("No added line breaks a diff rule.");
  }
}

if (
  process.argv[1] &&
  realpathSync(resolve(process.argv[1])) ===
    realpathSync(fileURLToPath(import.meta.url))
) {
  main();
}
