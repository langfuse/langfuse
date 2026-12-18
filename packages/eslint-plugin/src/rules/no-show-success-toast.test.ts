import { RuleTester } from "@typescript-eslint/rule-tester";
import * as typescriptEslintParser from "@typescript-eslint/parser";
import rule from "./no-show-success-toast.js";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: typescriptEslintParser,
    parserOptions: { ecmaVersion: 2022, sourceType: "module" },
  },
});

const modulePath = "@/src/features/notifications/showSuccessToast";
const allowedFile =
  "/repo/web/src/features/organizations/useDeleteOrganization.ts";
const disallowedFile = "/repo/web/src/features/projects/SomeComponent.tsx";

const options = [
  {
    allow: [
      "src/features/organizations/useDeleteOrganization.ts",
      "./src/features/account/AccountSettingsPage.tsx",
    ],
  },
] satisfies [object];

ruleTester.run("no-show-success-toast", rule, {
  valid: [
    // Unrelated toast helpers and non-SUCCESS showToast calls
    `import { showErrorToast } from "@/src/features/notifications/showErrorToast";`,
    `import { showToast, showCustomToast } from "@/src/features/notifications/showToast";`,
    `import { type showToast as ShowToastFn, showToast as notifyError } from "@/src/features/notifications/showToast"; notifyError({ type: "ERROR", title: "Failed", analytics });`,
    `showErrorToast("Failed", "Try again", analytics);`,
    `showToast({ type: "ERROR", title: "Failed", analytics });`,
    `showToast({ type: "INFO", title: "Notice", analytics });`,
    `showToast({ "type": "WARNING", title: "Watch out", analytics });`,
    `showToast({ [dynamicKey]: "SUCCESS", title: "Notice", analytics });`,
    `showToast({ ...params });`,
    `showToast({ 0: "SUCCESS" });`,
    `showToast(params);`,
    `showToast();`,
    `getNotifier()({ title: "Done" });`,
    `notifications[0]({ title: "Done" });`,
    `notifications[dynamicFn]({ title: "Done" });`,
    `class Notifier { #showSuccessToast() {} run() { this.#showSuccessToast(); } }`,
    // Type-only imports and re-exports emit no runtime code
    `import type { showSuccessToast } from "${modulePath}";`,
    `import { type showSuccessToast } from "${modulePath}";`,
    `export type { showSuccessToast } from "${modulePath}";`,
    `export { type showSuccessToast } from "${modulePath}";`,
    `export type * from "${modulePath}";`,
    // Unrelated exports, dynamic loads, and TS import-equals
    `export const value = 1;`,
    `export { showErrorToast } from "./showErrorToast";`,
    `export * from "./showErrorToast";`,
    `const mod = await import("./other");`,
    `const mod = await import(name);`,
    "const mod = await import(`./${name}`);",
    `const mod = require("./other");`,
    `const mod = require(name);`,
    `const mod = require();`,
    `import x = Foo.Bar;`,
    `import y = require("./other");`,
    // Allowlisted files may import and call showSuccessToast (including worktree and Windows paths)
    {
      filename: allowedFile,
      options,
      code: `import { showSuccessToast } from "${modulePath}"; showSuccessToast({ operation: "organization.delete", title: "Deleted", description: "" });`,
    },
    {
      filename:
        "C:\\repo\\.worktrees\\branch\\web\\src\\features\\account\\AccountSettingsPage.tsx",
      options,
      code: `import { showSuccessToast } from "${modulePath}"; showSuccessToast({ operation: "account.delete", title: "Deleted", description: "" });`,
    },
    {
      filename: "src/features/organizations/useDeleteOrganization.ts",
      options,
      code: `showToast({ type: "SUCCESS", title: "Deleted", analytics: { operation: "organization.delete" } });`,
    },
  ],
  invalid: [
    // Static imports from the showSuccessToast module
    {
      filename: disallowedFile,
      options,
      code: `import { showSuccessToast } from "${modulePath}";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import { showSuccessToast as notify } from "${modulePath}.tsx";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import { "showSuccessToast" as notify } from "features/notifications/showSuccessToast";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import * as successToast from "${modulePath}";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import successToast from "${modulePath}";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import "${modulePath}";`,
      errors: [{ messageId: "disallowed" }],
    },
    // Relative imports resolving to features/notifications/showSuccessToast
    {
      filename: "/repo/web/src/features/notifications/helper.ts",
      options,
      code: `import { showSuccessToast } from "./showSuccessToast";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import { showSuccessToast } from "../notifications/showSuccessToast";`,
      errors: [{ messageId: "disallowed" }],
    },
    // Named import of showSuccessToast from another local module or barrel
    {
      filename: disallowedFile,
      options,
      code: `import { showSuccessToast } from "./localBarrel";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import { "showSuccessToast" as notify } from "./localBarrel";`,
      errors: [{ messageId: "disallowed" }],
    },
    // Re-exports
    {
      filename: disallowedFile,
      options,
      code: `export { showSuccessToast } from "${modulePath}";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `export { showSuccessToast } from "./localBarrel";`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `export * from "${modulePath}";`,
      errors: [{ messageId: "disallowed" }],
    },
    // Dynamic imports, CommonJS require, and TS import = require
    {
      filename: disallowedFile,
      options,
      code: `const mod = await import("${modulePath}");`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: "const mod = await import(`" + modulePath + "`);",
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `const mod = require("${modulePath}");`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import mod = require("${modulePath}");`,
      errors: [{ messageId: "disallowed" }],
    },
    // Direct and member calls to showSuccessToast
    {
      filename: disallowedFile,
      options,
      code: `showSuccessToast({ operation: "widget.create", title: "Saved", description: "" });`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `notifications.showSuccessToast({ operation: "widget.create", title: "Saved", description: "" });`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `notifications["showSuccessToast"]({ operation: "widget.create", title: "Saved", description: "" });`,
      errors: [{ messageId: "disallowed" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `notifications?.showSuccessToast!({ operation: "widget.create", title: "Saved", description: "" });`,
      errors: [{ messageId: "disallowed" }],
    },
    // showToast with type: "SUCCESS"
    {
      filename: disallowedFile,
      options,
      code: `showToast({ type: "SUCCESS", title: "Saved", analytics: { operation: "widget.create" } });`,
      errors: [{ messageId: "disallowedSuccessType" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `helpers.showToast({ "type": "SUCCESS", title: "Saved", analytics: { operation: "widget.create" } });`,
      errors: [{ messageId: "disallowedSuccessType" }],
    },
    {
      filename: disallowedFile,
      options,
      code: `import { showToast as notify } from "@/src/features/notifications/showToast"; notify({ type: "SUCCESS", title: "Saved", analytics: { operation: "widget.create" } });`,
      errors: [{ messageId: "disallowedSuccessType" }],
    },
    {
      filename: "/repo/web/src/features/notifications/helper.ts",
      options,
      code: `import { showToast as notify } from "./showToast"; notify({ type: "SUCCESS", title: "Saved", analytics: { operation: "widget.create" } });`,
      errors: [{ messageId: "disallowedSuccessType" }],
    },
    // Partial filename suffix does not match an allowlisted entry
    {
      filename:
        "/repo/web/src/features/organizations/not-useDeleteOrganization.ts",
      options,
      code: `showSuccessToast({ operation: "organization.delete", title: "Deleted", description: "" });`,
      errors: [{ messageId: "disallowed" }],
    },
    // Default options (empty allowlist) still reject showSuccessToast
    {
      code: `showSuccessToast({ operation: "widget.create", title: "Saved", description: "" });`,
      errors: [{ messageId: "disallowed" }],
    },
  ],
});
