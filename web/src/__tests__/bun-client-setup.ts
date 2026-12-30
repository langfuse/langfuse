import "./load-test-env";
import "@testing-library/jest-dom/vitest";
import "./flush-focus-scope-timers";
import { vi } from "vitest";

// Use the same font stub as Vitest for Next's build-time font loader.
vi.mock("next/font/local", () => import("./mocks/nextFontLocal"));

// next/dynamic needs the component as the default export, as in the browser bundle.
vi.mock("react18-json-view", () =>
  vi.importActual("react18-json-view/dist/es/index.mjs"),
);
