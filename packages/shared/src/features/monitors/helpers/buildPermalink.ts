import { env } from "../../../env";
import { getProductBaseUrl } from "../../../server/utils/baseUrl";

/** buildPermalink composes the absolute Langfuse URL for a monitor, or undefined when NEXTAUTH_URL is unset. */
export function buildPermalink(
  projectId: string,
  monitorId: string,
): string | undefined {
  if (!env.NEXTAUTH_URL) return undefined;
  return `${getProductBaseUrl().href}project/${projectId}/alerts/${monitorId}`;
}
