import { InvalidRequestError, type Role } from "@langfuse/shared";
import { z } from "zod";
import { parseScimPatch } from "@/src/ee/features/scim/server/scimPatch";

export const SCIM_USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";

// Entra reads a missing `active` as false and then never deprovisions.
export function toScimUser(
  user: {
    id: string;
    email: string | null;
    name: string | null;
    createdAt?: Date | null;
    updatedAt?: Date | null;
  },
  active = true,
) {
  return {
    schemas: [SCIM_USER_SCHEMA],
    id: user.id,
    userName: user.email,
    displayName: user.name ?? undefined,
    name: { formatted: user.name },
    emails: [{ primary: true, value: user.email, type: "work" }],
    active,
    meta: {
      resourceType: "User",
      created: user.createdAt?.toISOString(),
      lastModified: user.updatedAt?.toISOString(),
    },
  };
}

const ScimRole = z.enum([
  "OWNER",
  "ADMIN",
  "MEMBER",
  "VIEWER",
  "NONE",
  "AI_GATEWAY",
]);

// RFC 7643 §2.5: null, unassigned and `[]` are the same state, so every
// reader below returns undefined (or `[]`) for them.
function text(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function readName(name: unknown, displayName: unknown) {
  const parts =
    name !== null && typeof name === "object"
      ? (name as Record<string, unknown>)
      : {};
  const givenFamily = [text(parts.givenName), text(parts.familyName)]
    .filter(Boolean)
    .join(" ");
  return (
    text(parts.formatted) ?? text(displayName) ?? (givenFamily || undefined)
  );
}

// Entra PATCH sends `"True"` and `"False"`.
function readActive(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;
  switch (value.toLowerCase()) {
    case "true":
      return true;
    case "false":
      return false;
    default:
      return undefined;
  }
}

// Entra PATCH sends a bare role string or `[{ value }]`.
function readRoles(value: unknown): unknown[] {
  if (value == null) return [];
  const entries = Array.isArray(value) ? value : [value];
  return entries.map((entry) =>
    entry !== null && typeof entry === "object" && "value" in entry
      ? entry.value
      : entry,
  );
}

// The first role counts only when every entry is a valid role.
export function readRole(roles: unknown[]): Role | undefined {
  const parsed = z.array(ScimRole).safeParse(roles);
  return parsed.success ? parsed.data[0] : undefined;
}

export function readScimUser(body: unknown) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new InvalidRequestError("Request body must be a JSON object");
  }
  const user = body as Record<string, unknown>;
  // POST and PUT have been live with a boolean `active` and a `roles` array;
  // anything else stays a no-op rather than a new 400.
  return {
    schemas: Array.isArray(user.schemas) ? user.schemas : [],
    userName: text(user.userName),
    name: readName(user.name, user.displayName),
    // `undefined` means omitted; a non-boolean `active` is `null` and a no-op.
    active:
      user.active === undefined || typeof user.active === "boolean"
        ? user.active
        : null,
    roles: Array.isArray(user.roles) ? readRoles(user.roles) : [],
  };
}

export function requireCreateRole(roles: unknown[]): Role {
  if (roles.length === 0) return "NONE";
  const role = readRole(roles);
  if (!role) {
    throw new InvalidRequestError(
      `Invalid roles provided: ${JSON.stringify(roles)}, must be one of ${ScimRole.options.join(", ")}`,
    );
  }
  return role;
}

const CORE_USER_PREFIX = "urn:ietf:params:scim:schemas:core:2.0:user:";
const EXTENSION_PREFIX = "urn:ietf:params:scim:schemas:extension:";
const ENTRA_ROLE_PATH = 'roles[primary eq "true"].value';

// Core User attributes IdPs sync that Langfuse does not store.
const UNSTORED_ATTRIBUTES = new Set([
  "username",
  "name",
  "displayname",
  "nickname",
  "profileurl",
  "title",
  "usertype",
  "preferredlanguage",
  "locale",
  "timezone",
  "password",
  "externalid",
  "emails",
  "phonenumbers",
  "ims",
  "photos",
  "addresses",
  "groups",
  "entitlements",
  "x509certificates",
]);

function userPatchTarget(path: string, pathless: boolean) {
  const attribute = path.toLowerCase().replace(CORE_USER_PREFIX, "");
  if (attribute === "active") return "active";
  if (attribute === "roles" || attribute === ENTRA_ROLE_PATH) return "roles";
  if (
    pathless ||
    attribute.startsWith(EXTENSION_PREFIX) ||
    UNSTORED_ATTRIBUTES.has(attribute.split(/[.[]/)[0])
  ) {
    return "unstored";
  }
  // Includes role filters such as `roles[value eq "ADMIN"]`, which we cannot honour.
  throw new InvalidRequestError(`Unsupported PATCH path: ${path}`);
}

export function readUserPatch(body: unknown) {
  const update: { active?: boolean; role?: Role } = {};
  for (const { op, path, value, pathless } of parseScimPatch(body)) {
    const target = userPatchTarget(path, pathless);
    if (op === "remove") continue;
    switch (target) {
      case "active":
        update.active = readActive(value) ?? update.active;
        break;
      case "roles":
        update.role = readRole(readRoles(value)) ?? update.role;
        break;
    }
  }
  return update;
}
