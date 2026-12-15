function isBot(login) {
  return (
    login.endsWith("[bot]") ||
    [
      "github-merge-queue",
      "github-actions",
      "web-flow",
      "langfuse-bot",
      "dependabot",
      "renovate",
    ].includes(login)
  );
}

export async function resolveActor(
  { actor, eventName, repo, sha, payload },
  listPulls,
) {
  // For scheduled and manual runs, HEAD's author didn't trigger the workflow.
  if (!isBot(actor) || !["push", "merge_group"].includes(eventName))
    return actor;

  try {
    const { data } = await listPulls({ ...repo, commit_sha: sha });
    const merged = data.filter((pr) => pr.merged_at);
    const pr = merged.find((pr) => pr.merge_commit_sha === sha) ?? merged[0];
    if (!pr) return actor;

    const author = [
      pr.user?.login,
      payload?.head_commit?.author?.username,
    ].find((login) => login && !isBot(login));
    return `${author ?? actor} (PR #${pr.number}: ${pr.html_url})`;
  } catch (error) {
    console.warn(`Could not resolve merged PR: ${error.message}`);
    return actor;
  }
}

export async function shouldAlertDeploy({ repo, payload }, repos, sha) {
  const ref = payload.inputs.ref.trim();
  const production = payload.inputs.environment.startsWith("prod-");
  const branches = ["main", "production"];
  if (!ref || branches.includes(ref.replace(/^refs\/heads\//, ""))) return true;
  if (ref.startsWith("refs/heads/")) return false;

  // A feature branch can point at the same commit as main. Only check
  // ancestry for tags and SHAs, so protected-branch rollbacks still alert.
  try {
    await repos.getBranch({ ...repo, branch: ref });
    return false;
  } catch (error) {
    if (error.status !== 404) return production;
  }

  // If resolve-ref failed, a production rollback still needs an alert.
  if (!sha) return production;

  for (const base of branches) {
    try {
      const { data } = await repos.compareCommitsWithBasehead({
        ...repo,
        basehead: `${base}...${sha}`,
      });
      if (["identical", "behind"].includes(data.status)) return true;
    } catch {
      if (production) return true;
    }
  }
  return false;
}
