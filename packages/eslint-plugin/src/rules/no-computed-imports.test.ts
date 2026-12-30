import { RuleTester } from "@typescript-eslint/rule-tester";
import * as parser from "@typescript-eslint/parser";
import rule from "./no-computed-imports.js";

const tester = new RuleTester({ languageOptions: { parser } });

tester.run("no-computed-imports", rule, {
  valid: [
    `import("./module");`,
    "import(`./module`);",
    `import.meta.env.DEV;`,
    `render(); view.render();`,
    `function View() { new.target.render(); }`,
  ],
  invalid: [
    { code: `import(moduleName);`, errors: [{ messageId: "computed" }] },
    { code: `import(42);`, errors: [{ messageId: "computed" }] },
    { code: "import(`./${moduleName}`);", errors: [{ messageId: "computed" }] },
    {
      code: `import.meta.glob("./*.ts");`,
      errors: [{ messageId: "computed" }],
    },
  ],
});
