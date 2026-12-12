import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod/v4";
import { TRPCError } from "@trpc/server";
import { getServerAuthSession } from "@/src/server/auth";
import {
  getAuthorizedAppPlacement,
  validateAppSource,
} from "@/src/features/apps/server/service";
import { prepareExternalRelay } from "@/src/features/apps/server/package";

const querySchema = z.object({
  projectId: z.string().min(1).max(200),
  placementId: z.string().min(1).max(200),
  version: z.coerce.number().int().positive(),
  revision: z.coerce.number().int().positive(),
});

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), serial=()",
  );
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).end();
    return;
  }
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).end("Invalid app frame");
    return;
  }
  try {
    const session = await getServerAuthSession({ req, res });
    const mount = await getAuthorizedAppPlacement({
      session,
      projectId: parsed.data.projectId,
      placementId: parsed.data.placementId,
    });
    if (
      mount.placement.version !== parsed.data.version ||
      mount.placement.revision !== parsed.data.revision
    ) {
      res.status(409).end("App placement changed");
      return;
    }
    if (mount.source.mode !== "external") {
      res.status(400).end("Only external apps use this frame");
      return;
    }
    validateAppSource(mount.source);
    const { html, csp } = prepareExternalRelay(mount.source.url);
    res.setHeader("Content-Security-Policy", csp);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send(html);
  } catch (error) {
    const status =
      error instanceof TRPCError
        ? ((
            { UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404 } as Record<
              string,
              number
            >
          )[error.code] ?? 500)
        : 500;
    res.status(status).end("Unable to open app frame");
  }
}
