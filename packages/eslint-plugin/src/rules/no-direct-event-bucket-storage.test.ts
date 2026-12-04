import { RuleTester } from "@typescript-eslint/rule-tester";
import * as typescriptEslintParser from "@typescript-eslint/parser";
import rule from "./no-direct-event-bucket-storage.js";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: typescriptEslintParser,
    parserOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
    },
  },
});

ruleTester.run("no-direct-event-bucket-storage", rule, {
  valid: [
    {
      code: `StorageServiceFactory.getInstance({ bucketName: env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET });`,
      filename: "/repo/packages/shared/src/server/s3/index.ts",
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET ?? "fallback" });`,
      filename: "/repo/worker/src/features/media/upload.ts",
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: formatBucket(env.OTHER_BUCKET, "suffix"), ...rest });`,
      filename: "/repo/worker/src/features/export/upload.ts",
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: env["OTHER_BUCKET"] });`,
      filename: "/repo/worker/src/features/export/upload.ts",
    },
    {
      code: `StorageServiceFactory.getInstance(config);`,
      filename: "/repo/worker/src/features/export/upload.ts",
    },
    {
      code: `createEventUploadStorageService(env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET);`,
      filename: "/repo/worker/src/queues/ingestionQueue.ts",
    },
  ],
  invalid: [
    {
      code: `StorageServiceFactory.getInstance({ bucketName: env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET });`,
      filename: "/repo/worker/src/queues/ingestionQueue.ts",
      errors: [{ messageId: "useHelper" }],
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: LANGFUSE_S3_EVENT_UPLOAD_BUCKET });`,
      filename: "/repo/web/src/server/api/events.ts",
      errors: [{ messageId: "useHelper" }],
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET! });`,
      filename: "/repo/worker/src/queues/ingestionQueue.ts",
      errors: [{ messageId: "useHelper" }],
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: (env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET as string) });`,
      filename: "/repo/worker/src/queues/ingestionQueue.ts",
      errors: [{ messageId: "useHelper" }],
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET ?? "default" });`,
      filename: "/repo/worker/src/queues/ingestionQueue.ts",
      errors: [{ messageId: "useHelper" }],
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: normalizeBucket(env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET) });`,
      filename: "/repo/worker/src/queues/ingestionQueue.ts",
      errors: [{ messageId: "useHelper" }],
    },
    {
      code: `StorageServiceFactory.getInstance({ bucketName: process.env["LANGFUSE_S3_EVENT_UPLOAD_BUCKET"] ?? "" });`,
      filename: "/repo/worker/src/queues/ingestionQueue.ts",
      errors: [{ messageId: "useHelper" }],
    },
  ],
});
