import { type TSESTree } from "@typescript-eslint/utils";

import { createRule } from "../util.js";

const ALLOWED_PATH_SUFFIX = "packages/shared/src/server/s3/index.ts";
const EVENT_BUCKET_ENV = "LANGFUSE_S3_EVENT_UPLOAD_BUCKET";

function isAstNode(value: unknown): value is TSESTree.Node {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof (value as { type: unknown }).type === "string"
  );
}

function referencesEventBucketEnv(node: TSESTree.Node): boolean {
  if (node.type === "Identifier" && node.name === EVENT_BUCKET_ENV) {
    return true;
  }
  if (
    node.type === "MemberExpression" &&
    node.computed &&
    node.property.type === "Literal" &&
    node.property.value === EVENT_BUCKET_ENV
  ) {
    return true;
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (Array.isArray(value)) {
      if (
        value.some((item) => isAstNode(item) && referencesEventBucketEnv(item))
      ) {
        return true;
      }
    } else if (isAstNode(value) && referencesEventBucketEnv(value)) {
      return true;
    }
  }

  return false;
}

const rule = createRule({
  name: "no-direct-event-bucket-storage",
  meta: {
    type: "problem",
    docs: {
      description:
        "Require event-upload bucket storage clients to be created via createEventUploadStorageService so EE encryption is never bypassed.",
    },
    messages: {
      useHelper:
        "Build event-upload bucket clients via createEventUploadStorageService or getS3EventStorageClient instead of StorageServiceFactory.getInstance, so application-level encryption is not bypassed.",
    },
    schema: [],
  },
  defaultOptions: [],
  create(context) {
    if (context.filename.replaceAll("\\", "/").endsWith(ALLOWED_PATH_SUFFIX)) {
      return {};
    }

    return {
      CallExpression(node) {
        if (
          node.callee.type !== "MemberExpression" ||
          node.callee.computed ||
          node.callee.object.type !== "Identifier" ||
          node.callee.object.name !== "StorageServiceFactory" ||
          node.callee.property.type !== "Identifier" ||
          node.callee.property.name !== "getInstance"
        ) {
          return;
        }

        const configArg = node.arguments[0];
        if (!configArg || configArg.type !== "ObjectExpression") return;

        for (const prop of configArg.properties) {
          if (
            prop.type === "Property" &&
            !prop.computed &&
            prop.key.type === "Identifier" &&
            prop.key.name === "bucketName" &&
            referencesEventBucketEnv(prop.value)
          ) {
            context.report({ node, messageId: "useHelper" });
          }
        }
      },
    };
  },
});

export default rule;
