import { RuleTester } from "@typescript-eslint/rule-tester";
import * as parser from "@typescript-eslint/parser";
import noImpureBrowserApis from "./no-impure-browser-apis.js";

const tester = new RuleTester({ languageOptions: { parser } });

tester.run("no-impure-browser-apis", noImpureBrowserApis, {
  valid: [
    `containerRef.current?.querySelector("input")?.focus();`,
    `const viewport = window.visualViewport; viewport?.addEventListener("resize", update);`,
    `window.document.defaultView?.matchMedia("(hover: hover)");`,
    `iframe.contentDocument.activeElement; iframe.contentWindow.innerWidth;`,
    `window.addEventListener("resize", handleResize);`,
    `function read(window: { location: string }) { return window.location; }`,
    `const { activeElement } = document;`,
    `let activeElement; ({ activeElement } = document);`,
    `let count = 0; count = 1;`,
    `function read({ activeElement } = document) { return activeElement; }`,
    `const browser = browser; browser.location;`,
    `const { location } = props.browser;`,
    `function read(browser = window as Window) { return browser.innerWidth; }`,
    `function read(window = props.browser) { return window.location; }`,
  ],
  invalid: [
    {
      code: `let cookie; ({ cookie } = document);`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `function readCookies({ cookie } = document) { return cookie; }`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `document.body; document.querySelector("input"); document.querySelectorAll("input");`,
      errors: [
        { messageId: "browser" },
        { messageId: "browser" },
        { messageId: "browser" },
      ],
    },
    {
      code: `navigator.clipboard.writeText(text);`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `window.addEventListener("storage", handler); window.removeEventListener("popstate", handler);`,
      errors: [{ messageId: "browser" }, { messageId: "browser" }],
    },
    {
      code: `register(window.addEventListener);`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `window.addEventListener(event, handler); window.addEventListener(); document.execCommand("copy"); globalThis.unlistedAPI();`,
      errors: Array.from({ length: 4 }, () => ({
        messageId: "browser" as const,
      })),
    },
    {
      code: `const browser = window; browser["localStorage"];`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `window.document.cookie;`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `const { location: page } = globalThis; page.search;`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `navigator.sendBeacon("/log", data);`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `(window as Window).localStorage.setItem("key", value);`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `const send = (browser = navigator) => browser.sendBeacon("/log", data);`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `input.ownerDocument.cookie;`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: `(window?.document).cookie;`,
      errors: [{ messageId: "browser" }],
    },
    {
      code: "window[`sessionStorage`]; window[`api${name}`];",
      errors: [{ messageId: "browser" }, { messageId: "browser" }],
    },
    {
      code: `const { ...browser } = window;`,
      errors: [{ messageId: "browser" }],
    },
  ],
});
