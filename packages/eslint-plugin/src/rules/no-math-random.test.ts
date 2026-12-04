import { RuleTester } from "@typescript-eslint/rule-tester";
import * as typescriptEslintParser from "@typescript-eslint/parser";
import rule from "./no-math-random.js";

const ruleTester = new RuleTester({
  languageOptions: {
    parser: typescriptEslintParser,
    parserOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
    },
  },
});

ruleTester.run("no-math-random", rule, {
  valid: [
    { code: `const x = rng.next();` },
    { code: `const y = Math.floor(1.5);` },
  ],
  invalid: [
    {
      code: `const x = Math.random();`,
      errors: [{ messageId: "forbidden" }],
    },
  ],
});
