const REF = "ref=app-plan-lock";

/** A langfuse.com link marked as coming from an in-app plan lock, so the site can count it without UTMs. */
export function withAppLockRef(href: string): string {
  const [path, anchor] = href.split("#");
  const joined = `${path}${path.includes("?") ? "&" : "?"}${REF}`;
  return anchor === undefined ? joined : `${joined}#${anchor}`;
}
