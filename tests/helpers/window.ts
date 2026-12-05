// Runs the real app, built into dist/ (./check builds it first), with a
// throwaway data folder and its window hidden: it never shows, has no Dock
// icon and never takes the Mac's focus. The test gets the page to drive and
// its own store on the same file, to set things up and look at the result.
import { readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import type { TestContext } from "node:test";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import type { Store } from "../../src/store/index.ts";
import { openTestStore } from "./connector-client.ts";
import { childEnv, removeQuietly, scratchFolder } from "./scratch.ts";
// Every window test file has the time limit, even one run by itself.
import "./time-limit.ts";

export const ROOT = join(import.meta.dirname, "..", "..");

/** The Electron program npm installed. */
export const ELECTRON = createRequire(import.meta.url)("electron") as string;

/**
 * Put before the app's folder in a launch's arguments: the window gets a
 * screen scale of 1 whatever the display's, so a test passes or fails the
 * same on any Mac. Electron reads it before the app's own code runs.
 */
export const ONE_SCALE = "--force-device-scale-factor=1";

/**
 * Put after the app's folder (Electron would take the second word for the app):
 * the window's scroll bars show only while scrolling, as on a Mac with a
 * trackpad, whatever is plugged in. macOS reads a setting given this way for
 * this program alone and changes nothing on the Mac. Without it, a Mac with
 * only a mouse gives every scroll bar 15 px, and the widths the tests measure
 * move with the Mac's devices (Batch 16). Not on a copy that setup must find
 * open: it counts a program only with switches after it (openApp in
 * src/install/places.ts), and "WhenScrolling" is not one.
 */
export const OVERLAY_SCROLL_BARS = scrollBars("WhenScrolling");

/** The arguments for one style of scroll bar, "Always" for what a mouse gets. */
export function scrollBars(style: "WhenScrolling" | "Always"): string[] {
  return ["-AppleShowScrollBars", style];
}

export interface RunningApp {
  app: ElectronApplication;
  page: Page;
  /** The test's own store on the app's file. */
  store: Store;
  /** The throwaway data folder. */
  folder: string;
}

export interface LaunchOptions {
  /** Reuse a data folder, to see what the app keeps between launches. */
  folder?: string;
  /** Set up tasks before the app opens the file. */
  prepare?: (store: Store) => void;
  /** More environment for the app. */
  env?: Record<string, string>;
  /** Scroll bars that always show, as with a mouse. Off: they show only while scrolling. */
  alwaysShowScrollBars?: boolean;
}

/**
 * Why the build in dist/ can't be trusted, or null when it can. A window test
 * runs dist/, not src/: run alone after a change, it would test the last build
 * and pass or fail for the wrong reason. Worked out once per test process,
 * since a file can start the app hundreds of times.
 */
let staleBuild: string | null | undefined;
function whyBuildIsStale(): string | null {
  if (staleBuild !== undefined) return staleBuild;
  const built = join(ROOT, "dist", "main.cjs");
  let builtAt: number;
  try {
    builtAt = statSync(built).mtimeMs;
  } catch {
    return (staleBuild = "There is no build in dist/: run node scripts/build.mjs first.");
  }
  const newer = (folder: string): string | null => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        const found = newer(path);
        if (found) return found;
      } else if (entry.isFile() && statSync(path).mtimeMs > builtAt) return path;
    }
    return null;
  };
  const changed = newer(join(ROOT, "src"));
  return (staleBuild = changed
    ? `${relative(ROOT, changed)} is newer than the build in dist/: run node scripts/build.mjs first.`
    : null);
}

/** Start the app hidden on a throwaway data folder. It is closed after the test. */
export async function launchApp(t: TestContext, options: LaunchOptions = {}): Promise<RunningApp> {
  const stale = whyBuildIsStale();
  if (stale) throw new Error(stale);
  const folder = options.folder ?? scratchFolder(t);
  const store = openTestStore(t, folder);
  options.prepare?.(store);
  const app = await _electron.launch({
    executablePath: ELECTRON,
    args: [ONE_SCALE, ROOT, ...(options.alwaysShowScrollBars ? scrollBars("Always") : OVERLAY_SCROLL_BARS)],
    env: { ...childEnv(folder), TASKS_HIDDEN: "1", ...options.env } as Record<string, string>,
    timeout: 30_000,
  });
  // Close the app, then remove its data folder again: the folder's own
  // clean-up was set first and so runs first, and a closing app writes to it.
  t.after(async () => {
    await app.close().catch(() => undefined);
    removeQuietly(folder);
  });
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  return { app, page, store, folder };
}

/** Wait until `check` returns something truthy, or fail after `ms`. */
export async function eventually<T>(check: () => T | Promise<T>, ms = 5_000, what = "the condition"): Promise<T> {
  const giveUp = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > giveUp) throw new Error(`Waited ${ms} ms for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
