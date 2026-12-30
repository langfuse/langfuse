import { config } from "dotenv";
import { expand } from "dotenv-expand";

// Keep the same precedence for Bun client runs and Vitest projects.
expand(config({ path: "../.env.test" }));
expand(config({ path: "../.env" }));
