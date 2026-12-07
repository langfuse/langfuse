import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { logger } from "@langfuse/shared/src/server";
import { enforceAuth } from "@/src/features/public-api/server/enforceAuth";
import { writeScimError } from "@/src/features/public-api/server/writeError";
import { enforceScimEntitlement } from "@/src/features/scim/server/scimEntitlement";
import { type NextApiRequest, type NextApiResponse } from "next";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  await runMiddleware(req, res, cors);

  if (req.method !== "GET") {
    logger.error(
      `[SCIM] Method not allowed for ${req.method} on /api/public/scim/Schemas`,
    );
    return res.status(405).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "Method not allowed",
      status: 405,
    });
  }

  // CHECK AUTH
  const authCheck = await enforceAuth({
    req,
    action: "organizationMembers:read",
  });
  if (!authCheck.success) {
    return writeScimError(res, authCheck.error);
  }
  // END CHECK AUTH

  if (!enforceScimEntitlement(res, authCheck.scope.plan)) {
    return;
  }

  // Return the schemas
  return res.status(200).json({
    schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
    totalResults: 2,
    Resources: [
      // User Schema
      {
        id: "urn:ietf:params:scim:schemas:core:2.0:User",
        name: "User",
        description: "User Account",
        attributes: [
          {
            name: "id",
            type: "string",
            multiValued: false,
            description: "Unique identifier for the User",
            required: true,
            caseExact: true,
            mutability: "readOnly",
            returned: "always",
            uniqueness: "server",
          },
          {
            name: "userName",
            type: "string",
            multiValued: false,
            description:
              "Unique identifier for the User, typically the email address",
            required: true,
            caseExact: false,
            mutability: "readWrite",
            returned: "always",
            uniqueness: "server",
          },
          {
            name: "name",
            type: "complex",
            multiValued: false,
            description: "The components of the user's name",
            required: false,
            subAttributes: [
              {
                name: "formatted",
                type: "string",
                multiValued: false,
                description: "The user's full name",
                required: false,
                caseExact: false,
                mutability: "readWrite",
                returned: "default",
                uniqueness: "none",
              },
            ],
            mutability: "readWrite",
            returned: "default",
            uniqueness: "none",
          },
          {
            name: "emails",
            type: "complex",
            multiValued: true,
            description: "Email addresses for the user",
            required: false,
            subAttributes: [
              {
                name: "value",
                type: "string",
                multiValued: false,
                description: "Email address value",
                required: false,
                caseExact: false,
                mutability: "readWrite",
                returned: "default",
                uniqueness: "none",
              },
              {
                name: "primary",
                type: "boolean",
                multiValued: false,
                description: "Primary email indicator",
                required: false,
                mutability: "readWrite",
                returned: "default",
                uniqueness: "none",
              },
              {
                name: "type",
                type: "string",
                multiValued: false,
                description: "Email type (work, home, other)",
                required: false,
                caseExact: false,
                mutability: "readWrite",
                returned: "default",
                uniqueness: "none",
              },
            ],
            mutability: "readWrite",
            returned: "default",
            uniqueness: "none",
          },
          {
            name: "meta",
            type: "complex",
            multiValued: false,
            description: "Resource metadata",
            required: false,
            subAttributes: [
              {
                name: "resourceType",
                type: "string",
                multiValued: false,
                description: "The resource type",
                required: false,
                caseExact: true,
                mutability: "readOnly",
                returned: "default",
                uniqueness: "none",
              },
              {
                name: "created",
                type: "dateTime",
                multiValued: false,
                description: "The resource creation time",
                required: false,
                mutability: "readOnly",
                returned: "default",
                uniqueness: "none",
              },
              {
                name: "lastModified",
                type: "dateTime",
                multiValued: false,
                description: "The resource last modification time",
                required: false,
                mutability: "readOnly",
                returned: "default",
                uniqueness: "none",
              },
            ],
            mutability: "readOnly",
            returned: "default",
            uniqueness: "none",
          },
        ],
        meta: {
          resourceType: "Schema",
          location:
            "/api/public/scim/Schemas/urn:ietf:params:scim:schemas:core:2.0:User",
        },
      },
      // Group Schema (RFC 7643 4.2)
      {
        id: "urn:ietf:params:scim:schemas:core:2.0:Group",
        name: "Group",
        description: "Group",
        attributes: [
          {
            name: "displayName",
            type: "string",
            multiValued: false,
            description: "A human-readable name for the Group.",
            required: true,
            caseExact: false,
            mutability: "readWrite",
            returned: "default",
            uniqueness: "none",
          },
          {
            name: "members",
            type: "complex",
            multiValued: true,
            description: "A list of members of the Group.",
            required: false,
            subAttributes: [
              {
                name: "value",
                type: "string",
                multiValued: false,
                description: "Identifier of the member (SCIM User id).",
                required: false,
                caseExact: false,
                mutability: "immutable",
                returned: "default",
                uniqueness: "none",
              },
              {
                name: "$ref",
                type: "reference",
                referenceTypes: ["User"],
                multiValued: false,
                description: "The URI of the member resource.",
                required: false,
                caseExact: false,
                mutability: "immutable",
                returned: "default",
                uniqueness: "none",
              },
              {
                name: "type",
                type: "string",
                multiValued: false,
                description: "The type of the member.",
                required: false,
                caseExact: false,
                canonicalValues: ["User"],
                mutability: "immutable",
                returned: "default",
                uniqueness: "none",
              },
            ],
            mutability: "readWrite",
            returned: "default",
          },
        ],
        meta: {
          resourceType: "Schema",
          location:
            "/api/public/scim/Schemas/urn:ietf:params:scim:schemas:core:2.0:Group",
        },
      },
    ],
  });
}
