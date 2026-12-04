import { RuleTester } from "@typescript-eslint/rule-tester";
import * as typescriptEslintParser from "@typescript-eslint/parser";
import rule from "./no-deprecated-bullmq-repeat.js";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: typescriptEslintParser,
    parserOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
    },
  },
});

ruleTester.run("no-deprecated-bullmq-repeat", rule, {
  valid: [
    {
      code: `scheduleRecurringJob(queue, { jobName: "sync", pattern: "*/5 * * * *" });`,
    },
    {
      code: `queue.add("job", { id: 1 });`,
    },
    {
      code: `queue.add("job", { id: 1 }, { delay: 1000, ...extra });`,
    },
    {
      code: `queue.add("job", { id: 1 }, opts);`,
    },
    {
      code: `queue["add"]("job", { id: 1 }, { repeat: { pattern: "* * * * *" } });`,
    },
    {
      code: `queue.upsertJobScheduler("job", { pattern: "* * * * *" }, { name: "job" });`,
    },
  ],
  invalid: [
    {
      code: `queue.add("job", { id: 1 }, { repeat: { pattern: "0 * * * *" } });`,
      errors: [{ messageId: "deprecated" }],
    },
    {
      code: `queue.add("job", { id: 1 }, { "repeat": { every: 60_000 } });`,
      errors: [{ messageId: "deprecated" }],
    },
  ],
});
