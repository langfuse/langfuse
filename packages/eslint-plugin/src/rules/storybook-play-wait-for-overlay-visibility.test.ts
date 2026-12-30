import { RuleTester } from "@typescript-eslint/rule-tester";
import * as typescriptEslintParser from "@typescript-eslint/parser";
import rule from "./storybook-play-wait-for-overlay-visibility.js";

const ruleTester = new RuleTester({
  languageOptions: { parser: typescriptEslintParser },
});

const meta = "const meta = preview.meta({ decorators: [withOpenOverlay] });";
const visible = "await expect(body.getByRole('button')).toBeVisible();";

ruleTester.run("storybook-play-wait-for-overlay-visibility", rule, {
  valid: [
    `${meta}
     export const Form = meta.story({ play: async () => {
       await waitFor(() => expect(body.getByText("Required")).toBeVisible());
       ${visible}
     } });`,
    `export const Form = meta.story({
       decorators: [withOpenOverlay],
       play: async () => {
         await waitFor(() => { expect(dialog).toBeVisible(); });
       },
     });`,
    `const meta = preview.meta({ decorators: [otherDecorator] });
     export const Dialog = meta.story({ decorators: [withOpenOverlay] });
     export const Plain = meta.story({ play: async () => { ${visible} } });`,
    `${meta}
     export const Form = meta.story({
       render: () => expect(element).toBeVisible(),
       play: async () => { await expect(element).not.toBeVisible(); },
     });`,
  ],
  invalid: [
    `${meta}
     export const Form = meta.story({ play: async () => {
       await expect(await body.findByText("Required")).toBeVisible();
       ${visible}
     } });`,
    `export const Dialog = meta.story({
       play: async () => { ${visible} },
       decorators: [otherDecorator, withOpenOverlay],
     });`,
    `${meta}
     export const Form = meta.story({ play: async () => {
       await waitFor(() => expect(button).toBeEnabled());
       await step("Check", async () => { ${visible} });
     } });`,
  ].map((code) => ({ code, errors: [{ messageId: "waitForVisibility" }] })),
});
