import { InvalidRequestError, type Role } from "@langfuse/shared";
import { z } from "zod";
import {
  parseScimPatch,
  scimPatchChanges,
} from "@/src/features/scim/server/patch";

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

export type ScimUserResource = {
  name?: string;
  userName?: string;
  schemas: string[];
  active?: boolean;
  activeProvided: boolean;
  roles?: unknown[];
  rolesProvided: boolean;
};

type UserAttributeUpdate = {
  active?: boolean;
  role?: Role;
};

const optionalString = z.string().optional();
const optionalArray = z.array(z.unknown()).optional();
const optionalObject = z.record(z.string(), z.unknown()).optional();

const scimUserSchema = z.object({
  schemas: z.array(z.string()).default([]),
  id: optionalString,
  userName: optionalString,
  externalId: optionalString,
  displayName: optionalString,
  nickName: optionalString,
  profileUrl: optionalString,
  title: optionalString,
  userType: optionalString,
  preferredLanguage: optionalString,
  locale: optionalString,
  timezone: optionalString,
  password: optionalString,
  active: z.boolean().optional(),
  name: optionalObject,
  meta: optionalObject,
  "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User": optionalObject,
  phoneNumbers: optionalArray,
  ims: optionalArray,
  photos: optionalArray,
  addresses: optionalArray,
  groups: optionalArray,
  entitlements: optionalArray,
  roles: optionalArray,
  x509Certificates: optionalArray,
});

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function nameRecord(value: unknown) {
  if (!value) return;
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
  const parsed = scimUserSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new InvalidRequestError(
      `Invalid User: '${issue.path.join(".")}' ${issue.message}`,
    );
  }
  const user = parsed.data;
  return {
    schemas: user.schemas,
    userName: stringValue(user.userName),
    name: storedName(user.name, user.displayName),
    active: user.active,
    activeProvided: user.active !== undefined,
    roles: user.roles,
    rolesProvided: user.roles !== undefined,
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

const ENTRA_ROLE_PATH = 'roles[primary eq "true"].value';
const USER_URN_PREFIX =
  /^urn:ietf:params:scim:schemas:(core|extension:enterprise):2\.0:user:/;
const PATCH_PATH = /^([a-z0-9_-]+)(\[[^\]]*\])?(\.[a-z0-9_-]+)?$/;

// Accepted but not stored; ClickHouse Cloud's list plus the attributes it stores.
const IGNORED_ATTRIBUTES = new Set([
  "nickname",
  "profileurl",
  "phonenumbers",
  "ims",
  "photos",
  "x509certificates",
  "password",
  "groups",
  "externalid",
  "usertype",
  "title",
  "preferredlanguage",
  "locale",
  "timezone",
  "employeenumber",
  "costcenter",
  "division",
  "department",
  "organization",
  "username",
  "name",
  "displayname",
  "emails",
  "entitlements",
  "addresses",
  "manager",
]);

function patchTarget(path: string, pathless: boolean) {
  const normalized = path.toLowerCase().replace(USER_URN_PREFIX, "");
  if (normalized === "active") return "active";
  if (normalized === "roles" || normalized === ENTRA_ROLE_PATH) return "role";
  const attribute = PATCH_PATH.exec(normalized)?.[1];
  if (pathless || (attribute && IGNORED_ATTRIBUTES.has(attribute))) {
    return "ignored";
  }
  throw new InvalidRequestError(`Unsupported PATCH path: ${path}`);
}

export function readUserPatch(body: unknown): UserAttributeUpdate {
  const update: UserAttributeUpdate = {};
  for (const operation of parseScimPatch(body)) {
    const pathless = operation.path === undefined;
    for (const change of scimPatchChanges(operation)) {
      const target = patchTarget(change.path, pathless);
      if (change.op === "remove") continue;
      switch (target) {
        case "active":
          update.active = readActive(change.value) ?? update.active;
          break;
        case "role":
          update.role = readRole(change.value) ?? update.role;
          break;
        case "ignored":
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
