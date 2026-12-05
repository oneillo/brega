// What the tests of the notice's Undo button share (Batch 12, item 3).
import { DatabaseSync } from "node:sqlite";
import type { Page } from "playwright-core";
import { noticeSays } from "./window-edit-helpers.ts";

/** The notice's Undo button. */
export const undoButton = (page: Page) => page.locator("#notice .notice-undo");

/** Whether the notice has an Undo button now. */
export const hasUndo = async (page: Page) => (await undoButton(page).count()) > 0;

/** Wait for the notice to say `words`, then whether it has an Undo button: it comes with the words, never after them. */
export async function saysWithUndo(page: Page, words: string | RegExp): Promise<boolean> {
  await noticeSays(page, words);
  return hasUndo(page);
}

/** Hold the tasks file as another program writing to it would (as tests/fixes-b10-busy.test.ts does). */
export function holdFile(t: { after: (fn: () => void) => void }, file: string): { release(): void } {
  const busy = new DatabaseSync(file);
  t.after(() => busy.isOpen && busy.close());
  busy.exec("BEGIN IMMEDIATE");
  return {
    release() {
      if (busy.isOpen && busy.isTransaction) busy.exec("ROLLBACK");
    },
  };
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
