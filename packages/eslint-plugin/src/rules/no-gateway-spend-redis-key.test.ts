import { RuleTester } from "@typescript-eslint/rule-tester";
import * as typescriptEslintParser from "@typescript-eslint/parser";
import rule from "./no-gateway-spend-redis-key.js";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: typescriptEslintParser,
    parserOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
    },
  },
});

ruleTester.run("no-gateway-spend-redis-key", rule, {
  valid: [
    {
      code: `const jobId = \`ai-gateway-spend-limit-\${hash}\`;`,
    },
    {
      code: `const count = 42;`,
    },
    {
      code: `const key = "project-cache:123";`,
    },
  ],
  invalid: [
    {
      code: `await redis.get("gateway-spend:{org-1}:limit-1");`,
      errors: [{ messageId: "forbidden" }],
    },
    {
      code: `await redis.del(\`gateway-spend:{\${orgId}}:\${limitId}\`);`,
      errors: [{ messageId: "forbidden" }],
    },
  ],
});
