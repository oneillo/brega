// The esbuild step that makes a build the app people install: it puts
// src/test-settings.shipped.ts in src/test-settings.ts's place, so the code
// that reads the tests' settings isn't in the build (security review, W-10).
// scripts/build.mjs --shipped uses it, and tests/shipped-app.test.ts tries it.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SHIPPED = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "test-settings.shipped.ts");

export const noTestSettings = {
  name: "no-test-settings",
  setup(build) {
    build.onResolve({ filter: /\/test-settings\.ts$/ }, () => ({ path: SHIPPED }));
  },
};
