import { InvalidRequestError, type Role } from "@langfuse/shared";
import { z } from "zod";
import {
  parseScimPatch,
  scimPatchAttributes,
} from "@/src/features/scim/server/patch";

export const SCIM_USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";

// SCIM User resource returned by every Users endpoint. IdPs (Entra) diff it
// against their own state: a missing `active` reads as false, so Entra treats
// the user as already deprovisioned and never sends `active: false`. Only org
// members are ever returned, so `active` is true unless the request itself
// just deprovisioned the user.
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

export type ScimUserResource = {
  schemas: string[];
  userName?: string;
  name?: string;
  active: unknown;
  activeProvided: boolean;
  roles: unknown;
  rolesProvided: boolean;
};

type UserAttributeUpdate = {
  active?: boolean;
  role?: Role;
  name?: string;
};

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function nameRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  return value as {
    formatted?: unknown;
    givenName?: unknown;
    familyName?: unknown;
  };
}

function givenFamily(value: unknown) {
  const name = nameRecord(value);
  if (!name) return;
  const joined = [stringValue(name.givenName), stringValue(name.familyName)]
    .filter((part) => part !== undefined)
    .join(" ");
  return joined || undefined;
}

function storedName(name: unknown, displayName: unknown) {
  return (
    stringValue(nameRecord(name)?.formatted) ??
    stringValue(displayName) ??
    givenFamily(name)
  );
}

export function readScimUser(body: unknown): ScimUserResource {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new InvalidRequestError("Request body must be a JSON object");
  }
  const record = body as Record<string, unknown>;
  return {
    schemas: Array.isArray(record.schemas)
      ? record.schemas.filter(
          (schema): schema is string => typeof schema === "string",
        )
      : [],
    userName: stringValue(record.userName),
    name: storedName(record.name, record.displayName),
    active: record.active,
    activeProvided: "active" in record,
    roles: record.roles,
    rolesProvided: "roles" in record,
  };
}

function roleName(entry: unknown): unknown {
  if (entry !== null && typeof entry === "object" && "value" in entry) {
    return entry.value;
  }
  return entry;
}

export function readRole(roles: unknown): Role | undefined {
  const parsed = ScimRole.safeParse(
    roleName(Array.isArray(roles) ? roles[0] : roles),
  );
  return parsed.success ? parsed.data : undefined;
}

export function readActive(value: unknown): boolean | undefined {
  if (value === true || value === false) return value;
  if (typeof value === "string") {
    const flag = value.toLowerCase();
    if (flag === "true" || flag === "false") return flag === "true";
  }
  return undefined;
}

function requireActive(value: unknown): boolean {
  const active = readActive(value);
  if (active === undefined) {
    throw new InvalidRequestError("'active' must be a boolean");
  }
  return active;
}

export function readUserPatch(body: unknown): UserAttributeUpdate {
  const update: UserAttributeUpdate = {};
  for (const operation of parseScimPatch(body)) {
    if (operation.op === "remove") continue;
    for (const change of scimPatchAttributes(operation)) {
      switch (change.attribute.toLowerCase()) {
        case "active":
          update.active = requireActive(change.value);
          break;
        case "roles": {
          const role = readRole(change.value);
          if (role !== undefined) update.role = role;
          break;
        }
        case "displayname": {
          const name = stringValue(change.value);
          if (name) update.name = name;
          break;
        }
        case "name": {
          const name =
            stringValue(nameRecord(change.value)?.formatted) ??
            givenFamily(change.value);
          if (name) update.name = name;
          break;
        }
        default:
          break;
      }
    }
  }
  return update;
}

export function requireCreateRole(roles: unknown): Role {
  if (!Array.isArray(roles) || roles.length === 0) return "NONE";
  const parsed = z.array(ScimRole).safeParse(roles.map(roleName));
  if (!parsed.success) {
    throw new InvalidRequestError(
      `Invalid roles provided: ${JSON.stringify(roles)}, must be one of OWNER, ADMIN, MEMBER, VIEWER, NONE, AI_GATEWAY`,
    );
  }
  return parsed.data[0];
}
