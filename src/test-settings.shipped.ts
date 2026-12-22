// What stands in for test-settings.ts in the app people install: no test
// setting is read, whatever the environment says. scripts/build.mjs --shipped
// swaps it in. It exports what test-settings.ts does, and never names a
// setting: a test looks for the names in the app's built files.
import { APP_NAME } from "./name.ts";
import type { TestSetting } from "./test-settings.ts";

export const SHIPPED: boolean = true;

export const testSetting = (_env: NodeJS.ProcessEnv, _which: TestSetting): string | undefined => undefined;

/** Under the test runner this app can be pointed nowhere else, so it refuses (under-test.ts). */
export const mustSet = (_which: TestSetting, _to: string): string =>
  `This ${APP_NAME} takes no test settings, so it does nothing under a test runner (NODE_TEST_CONTEXT is set).`;

export const passOn = (_settings: Partial<Record<TestSetting, string>>): Record<string, string> => ({});

export const SEALED_ADVICE = `Install the newest ${APP_NAME}.`;
