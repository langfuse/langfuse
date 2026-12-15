import { type NextApiRequest, type NextApiResponse } from "next";
import { InvalidRequestError } from "@langfuse/shared";
import { GroupSource, Prisma, prisma } from "@langfuse/shared/src/db";
import { escapeSqlLikePattern, logger } from "@langfuse/shared/src/server";
import { evictUserAccessCaches } from "@/src/features/rbac/server/evictUserAccessCaches";
import {
  type ScimActor,
  writeScimErrorResponse,
} from "@/src/features/scim/server/scimGroups";
import {
  parseScimPatch,
  type ScimPatchChange,
} from "@/src/ee/features/scim/server/scimPatch";
import {
  addGroupMembers,
  deleteGroup,
  groupMemberUserIds,
  GroupMembersNotInOrgError,
  lockGroup,
  removeGroupMembers,
  replaceGroupMembers,
} from "@/src/ee/features/groups/server/groupService";
import { auditLog } from "@/src/features/audit-logs/auditLog";

// SCIM 2.0 Groups (RFC 7643 4.2, RFC 7644 3) as sent by Okta and Entra ID. Never touches role assignments;
// MANUAL and SYSTEM groups are invisible to SCIM.
// Callers must run authorizeScimGroupsRequest (auth + entitlement) first.

const SCIM_GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";
const SCIM_LIST_RESPONSE_SCHEMA =
  "urn:ietf:params:scim:api:messages:2.0:ListResponse";

const SCIM_GROUPS_MAX_RESULTS = 100;

class ScimError extends Error {
  constructor(
    public status: number,
    public detail: string,
    public scimType?: string,
  ) {
    super(detail);
  }
}

/** Next.js leaves application/scim+json bodies as strings. */
function parseScimBody(req: NextApiRequest): Record<string, unknown> {
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      throw new ScimError(400, "Invalid JSON body", "invalidSyntax");
    }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ScimError(
      400,
      "Request body must be a JSON object",
      "invalidSyntax",
    );
  }
  return body as Record<string, unknown>;
}

function isMembersExcluded(req: NextApiRequest): boolean {
  const raw = req.query.excludedAttributes;
  const value = Array.isArray(raw) ? raw.join(",") : raw;
  if (!value) return false;
  return value
    .split(",")
    .map((attr) => attr.trim().toLowerCase())
    .includes("members");
}

const groupWithMembers = {
  include: {
    members: {
      include: {
        organizationMembership: {
          select: { userId: true, user: { select: { email: true } } },
        },
      },
      orderBy: { createdAt: "asc" },
    },
  },
} satisfies Prisma.GroupDefaultArgs;

type ScimGroupWithMembers = Prisma.GroupGetPayload<typeof groupWithMembers>;

/**
 * Users whose cached access or gateway group-name snapshot changed: a
 * display-name change invalidates every old and new member's cached group
 * name, while otherwise only added or removed members need eviction.
 */
function userIdsToEvict(
  before: ScimGroupWithMembers,
  after: ScimGroupWithMembers,
): string[] {
  const ids = (group: ScimGroupWithMembers) =>
    new Set(group.members.map((m) => m.organizationMembership.userId));
  const was = ids(before);
  const is = ids(after);
  if (before.displayName !== after.displayName) {
    return [...new Set([...was, ...is])];
  }
  return [
    ...[...was].filter((id) => !is.has(id)),
    ...[...is].filter((id) => !was.has(id)),
  ];
}

function toScimGroup(
  group: ScimGroupWithMembers,
  opts: { excludeMembers?: boolean } = {},
) {
  return {
    schemas: [SCIM_GROUP_SCHEMA],
    id: group.id,
    displayName: group.displayName,
    ...(group.externalId ? { externalId: group.externalId } : {}),
    ...(opts.excludeMembers
      ? {}
      : {
          members: group.members.map(({ organizationMembership }) => ({
            value: organizationMembership.userId,
            display: organizationMembership.user.email ?? undefined,
            $ref: `/api/public/scim/Users/${organizationMembership.userId}`,
            type: "User",
          })),
        }),
    meta: {
      resourceType: "Group",
      created: group.createdAt.toISOString(),
      lastModified: group.updatedAt.toISOString(),
      location: `/api/public/scim/Groups/${group.id}`,
    },
  };
}

async function getScimGroup(
  orgId: string,
  groupId: string,
  db: Prisma.TransactionClient = prisma,
) {
  return db.group.findFirst({
    where: { id: groupId, orgId, source: GroupSource.SCIM },
    ...groupWithMembers,
  });
}

/** Supports `displayName eq "..."` and `externalId eq "..."`; rejects anything else. */
function parseGroupFilter(filter: unknown): Prisma.GroupWhereInput {
  if (filter === undefined || filter === "") return {};
  if (typeof filter !== "string") {
    throw new ScimError(400, "Invalid filter", "invalidFilter");
  }
  const match = filter
    .trim()
    .match(/^(displayName|externalId)\s+eq\s+"((?:[^"\\]|\\.)*)"$/i);
  if (!match) {
    throw new ScimError(
      400,
      'Unsupported filter. Supported: displayName eq "..." and externalId eq "..."',
      "invalidFilter",
    );
  }
  const value = match[2].replace(/\\(.)/g, "$1");
  return match[1].toLowerCase() === "displayname"
    ? {
        displayName: {
          equals: escapeSqlLikePattern(value),
          mode: "insensitive",
        },
      }
    : { externalId: value };
}

async function listScimGroups(params: {
  orgId: string;
  where: Prisma.GroupWhereInput;
  startIndex: number;
  count: number;
}) {
  const where = {
    ...params.where,
    orgId: params.orgId,
    source: GroupSource.SCIM,
  };
  const [totalResults, groups] = await Promise.all([
    prisma.group.count({ where }),
    prisma.group.findMany({
      where,
      // Stable order for paging
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: params.startIndex - 1,
      take: params.count,
      ...groupWithMembers,
    }),
  ]);
  return { totalResults, groups };
}

function toListResponse(
  groups: ScimGroupWithMembers[],
  totalResults: number,
  startIndex: number,
  excludeMembers: boolean,
) {
  return {
    schemas: [SCIM_LIST_RESPONSE_SCHEMA],
    totalResults,
    startIndex,
    itemsPerPage: groups.length,
    Resources: groups.map((group) => toScimGroup(group, { excludeMembers })),
  };
}

// RFC 7643 §2.5: null is the same as unassigned, so it reads as no members or
// no externalId.
function readMemberIds(value: unknown): string[] {
  if (value == null) return [];
  // Entra sends a single member object in PATCH values.
  const items = Array.isArray(value) ? value : [value];
  return items.map((item) => {
    if (
      !item ||
      typeof item !== "object" ||
      typeof (item as { value?: unknown }).value !== "string"
    ) {
      throw new ScimError(
        400,
        "Each member must be an object with a string 'value' (the SCIM User id)",
        "invalidValue",
      );
    }
    return (item as { value: string }).value;
  });
}

type Tx = Prisma.TransactionClient;

function readExternalId(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") {
    throw new ScimError(400, "'externalId' must be a string", "invalidValue");
  }
  return value;
}

function requireDisplayName(value: unknown): string {
  const displayName = typeof value === "string" ? value.trim() : "";
  if (!displayName) {
    throw new ScimError(400, "displayName is required", "invalidValue");
  }
  return displayName;
}

// RFC 7644 §3.5.2.1/§3.5.2.3: add and replace must carry a value; `null` is
// allowed and clears.
function requireValue(value: unknown) {
  if (value === undefined) {
    throw new ScimError(400, "'value' is required", "invalidValue");
  }
  return value;
}

/** Runs `fn` in a transaction, mapping an externalId collision to a SCIM 409. */
async function transactOrConflict<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await prisma.$transaction(fn);
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new ScimError(
        409,
        "A group with this externalId already exists in the organization",
        "uniqueness",
      );
    }
    throw error;
  }
}

function readScimGroup(body: Record<string, unknown>) {
  if (body.members != null && !Array.isArray(body.members)) {
    throw new ScimError(400, "'members' must be an array", "invalidValue");
  }
  return {
    displayName: requireDisplayName(body.displayName),
    externalId: readExternalId(body.externalId),
    memberIds: readMemberIds(body.members),
  };
}

async function createScimGroup(
  actor: ScimActor,
  body: Record<string, unknown>,
) {
  const { orgId } = actor;
  const { displayName, externalId, memberIds } = readScimGroup(body);

  const created = await transactOrConflict(async (tx) => {
    const group = await tx.group.create({
      data: { orgId, displayName, externalId, source: GroupSource.SCIM },
    });
    await addGroupMembers(tx, { orgId, groupId: group.id, userIds: memberIds });
    const created = (await getScimGroup(orgId, group.id, tx))!;
    await auditLog(
      {
        ...actor,
        resourceType: "group",
        resourceId: group.id,
        action: "create",
        after: toScimGroup(created),
      },
      tx,
    );
    return created;
  });
  await evictUserAccessCaches(prisma, { orgId, userIds: memberIds });
  return created;
}

async function replaceScimGroup(
  actor: ScimActor,
  existing: ScimGroupWithMembers,
  body: Record<string, unknown>,
) {
  const { orgId } = actor;
  const groupId = existing.id;
  const { displayName, externalId, memberIds } = readScimGroup(body);

  const { before, updated } = await transactOrConflict(async (tx) => {
    await lockGroup(tx, groupId);
    const before = (await getScimGroup(orgId, groupId, tx)) ?? existing;
    await tx.group.update({
      where: { id: groupId, orgId },
      data: { displayName, externalId },
    });
    await replaceGroupMembers(tx, { orgId, groupId, userIds: memberIds });
    const updated = (await getScimGroup(orgId, groupId, tx))!;
    await auditLog(
      {
        ...actor,
        resourceType: "group",
        resourceId: groupId,
        action: "update",
        before: toScimGroup(before),
        after: toScimGroup(updated),
      },
      tx,
    );
    return { before, updated };
  });
  await evictUserAccessCaches(prisma, {
    orgId,
    userIds: userIdsToEvict(before, updated),
  });
  return updated;
}

const MEMBER_FILTER_PATH = /^members\[\s*value\s+eq\s+"([^"]+)"\s*\]$/i;
// RFC 7644 §3.10: attributes may be prefixed with their schema URN.
const GROUP_PATH_PREFIX = /^urn:ietf:params:scim:schemas:core:2\.0:group:/i;

async function patchScimGroup(
  actor: ScimActor,
  existing: ScimGroupWithMembers,
  body: Record<string, unknown>,
) {
  const { orgId } = actor;
  const groupId = existing.id;
  const changes = parseScimPatch(body);

  const { before, updated } = await transactOrConflict(async (tx) => {
    await lockGroup(tx, groupId);
    const before = (await getScimGroup(orgId, groupId, tx)) ?? existing;
    for (const change of changes) {
      await applyPatchChange(tx, orgId, groupId, change);
    }
    // Bump lastModified on member-only changes
    await tx.group.update({
      where: { id: groupId, orgId },
      data: { updatedAt: new Date() },
    });
    const updated = (await getScimGroup(orgId, groupId, tx))!;
    await auditLog(
      {
        ...actor,
        resourceType: "group",
        resourceId: groupId,
        action: "update",
        before: toScimGroup(before),
        after: toScimGroup(updated),
      },
      tx,
    );
    return { before, updated };
  });
  await evictUserAccessCaches(prisma, {
    orgId,
    userIds: userIdsToEvict(before, updated),
  });
  return updated;
}

async function applyPatchChange(
  tx: Tx,
  orgId: string,
  groupId: string,
  { op, path, value, pathless }: ScimPatchChange,
) {
  const attribute = path.replace(GROUP_PATH_PREFIX, "");
  const filteredMember = attribute.match(MEMBER_FILTER_PATH);
  if (filteredMember) {
    if (op !== "remove") {
      throw new ScimError(
        400,
        "Only 'remove' is supported on a filtered members path",
        "invalidPath",
      );
    }
    await removeGroupMembers(tx, { groupId, userIds: [filteredMember[1]] });
    return;
  }
  switch (attribute.toLowerCase()) {
    case "members":
      switch (op) {
        case "add":
          await addGroupMembers(tx, {
            orgId,
            groupId,
            userIds: readMemberIds(requireValue(value)),
          });
          return;
        case "replace":
          await replaceGroupMembers(tx, {
            orgId,
            groupId,
            userIds: readMemberIds(requireValue(value)),
          });
          return;
        case "remove":
          // RFC 7644 §3.5.2.2: without a value every member is removed.
          await removeGroupMembers(tx, {
            groupId,
            userIds: value == null ? undefined : readMemberIds(value),
          });
          return;
      }
      return;
    case "displayname":
      if (op === "remove") {
        throw new ScimError(400, "displayName cannot be removed", "mutability");
      }
      await tx.group.update({
        where: { id: groupId, orgId },
        data: { displayName: requireDisplayName(value) },
      });
      return;
    case "externalid":
      await tx.group.update({
        where: { id: groupId, orgId },
        data: {
          externalId:
            op === "remove" ? null : readExternalId(requireValue(value)),
        },
      });
      return;
    default:
      // Okta's pathless ops also carry `id` and `schemas`.
      if (!pathless) {
        throw new ScimError(
          400,
          `Unsupported PATCH path: ${path}`,
          "invalidPath",
        );
      }
  }
}

async function deleteScimGroup(
  actor: ScimActor,
  existing: ScimGroupWithMembers,
) {
  const userIds = await prisma.$transaction(async (tx) => {
    const userIds = await groupMemberUserIds(tx, existing.id);
    const roles = await deleteGroup(tx, {
      id: existing.id,
      orgId: actor.orgId,
      source: GroupSource.SCIM,
    });
    await auditLog(
      {
        ...actor,
        resourceType: "group",
        resourceId: existing.id,
        action: "delete",
        before: { ...toScimGroup(existing), ...roles },
      },
      tx,
    );
    return userIds;
  });
  await evictUserAccessCaches(prisma, { orgId: actor.orgId, userIds });
}

function handleScimGroupsError(
  res: NextApiResponse,
  error: unknown,
  context: string,
) {
  if (error instanceof GroupMembersNotInOrgError) {
    const detail = `Members not found in organization: ${error.userIds.join(", ")}. Provision the users via /Users first.`;
    logger.warn(`[SCIM] ${context}: ${detail}`);
    return writeScimErrorResponse(res, 400, detail, "invalidValue");
  }
  if (error instanceof InvalidRequestError) {
    logger.warn(`[SCIM] ${context}: ${error.message}`);
    return writeScimErrorResponse(
      res,
      error.httpCode,
      error.message,
      "invalidSyntax",
    );
  }
  if (error instanceof ScimError) {
    logger.warn(`[SCIM] ${context}: ${error.detail}`);
    return writeScimErrorResponse(
      res,
      error.status,
      error.detail,
      error.scimType,
    );
  }
  logger.error(`[SCIM] ${context}`, error);
  return writeScimErrorResponse(res, 500, "Internal server error");
}

/** handleScimGroupsCollection serves GET (list) and POST (create) on /Groups for an authorized actor. */
export async function handleScimGroupsCollection(
  req: NextApiRequest,
  res: NextApiResponse,
  actor: ScimActor,
) {
  logger.info(
    `[SCIM] Received request for /api/public/scim/Groups with method ${req.method} for orgId ${actor.orgId}`,
  );

  try {
    if (req.method === "GET") {
      const startIndex = Math.max(
        parseInt(String(req.query.startIndex ?? "1"), 10) || 1,
        1,
      );
      const parsedCount = parseInt(String(req.query.count ?? ""), 10);
      const count = Math.min(
        Math.max(
          Number.isNaN(parsedCount) ? SCIM_GROUPS_MAX_RESULTS : parsedCount,
          0,
        ),
        SCIM_GROUPS_MAX_RESULTS,
      );
      const { totalResults, groups } = await listScimGroups({
        orgId: actor.orgId,
        where: parseGroupFilter(req.query.filter),
        startIndex,
        count,
      });
      return res
        .status(200)
        .json(
          toListResponse(
            groups,
            totalResults,
            startIndex,
            isMembersExcluded(req),
          ),
        );
    }

    if (req.method === "POST") {
      const group = await createScimGroup(actor, parseScimBody(req));
      logger.info(
        `[SCIM] Created group ${group.id} with ${group.members.length} members in org ${actor.orgId}`,
      );
      return res.status(201).json(toScimGroup(group));
    }

    return writeScimErrorResponse(res, 405, "Method not allowed");
  } catch (error) {
    return handleScimGroupsError(res, error, `${req.method} /Groups failed`);
  }
}

/** handleScimGroupResource serves GET, PUT, PATCH and DELETE on /Groups/[id] for an authorized actor. */
export async function handleScimGroupResource(
  req: NextApiRequest,
  res: NextApiResponse,
  actor: ScimActor,
) {
  const groupId = req.query.id as string;
  const excludeMembers = isMembersExcluded(req);
  logger.info(
    `[SCIM] Received request for /api/public/scim/Groups/[id] with method ${req.method} for orgId ${actor.orgId} and groupId ${groupId}`,
  );

  try {
    // Groups of other orgs are a 404
    const existing = await getScimGroup(actor.orgId, groupId);
    if (!existing) {
      return writeScimErrorResponse(res, 404, "Group not found");
    }

    switch (req.method) {
      case "GET":
        return res.status(200).json(toScimGroup(existing, { excludeMembers }));

      case "PUT":
      case "PATCH": {
        const body = parseScimBody(req);
        const updated =
          req.method === "PUT"
            ? await replaceScimGroup(actor, existing, body)
            : await patchScimGroup(actor, existing, body);
        return res.status(200).json(toScimGroup(updated, { excludeMembers }));
      }

      case "DELETE": {
        await deleteScimGroup(actor, existing);
        logger.info(`[SCIM] Deleted group ${groupId} in org ${actor.orgId}`);
        return res.status(204).end();
      }

      default:
        return writeScimErrorResponse(res, 405, "Method not allowed");
    }
  } catch (error) {
    return handleScimGroupsError(
      res,
      error,
      `${req.method} /Groups/${groupId} failed`,
    );
  }
}
