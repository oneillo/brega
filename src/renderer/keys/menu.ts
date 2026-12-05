// The Task menu's items are greyed when they can't act (Batch 11, G-10):
// the window tells the main process what they have to act on, a task open
// and a row holding the keys, the way a key finds its task (index.ts): the
// open task, else the row the keys are on. And whether that task waits for
// the person's OK, so what would change it is greyed too (review, R-3). And whether
// its Start is greyed because its agent isn't here (Batch 13, L-4). And whether
// it is in Review's "Finished by agents" (Batch 26, A-5). Told only
// when that changes, so moving from row to row sends nothing (src/main/menu.ts
// greys the items).
import type { TaskMenuState } from "../../window/contract.ts";
import type { Shell } from "../shell/shell.ts";
import { inFinishedReview } from "../agents/index.ts";
import { startOff } from "../start/index.ts";

/** Start telling the menu. Gives what to call after every redraw: a row that went may have had the keys. */
export function installMenuState(shell: Shell): () => void {
  let told = "";
  const tell = () => {
    const active = document.activeElement;
    const row = active instanceof HTMLElement && shell.parts.view.contains(active) ? active.closest<HTMLElement>(".row[data-task-id]") : null;
    const id = Number(row?.dataset.taskId);
    const drawn = row === null ? undefined : shell.state.view?.groups.flatMap((g) => g.rows).find((r) => r.id === id);
    const open = shell.state.detail?.task ?? null;
    const state: TaskMenuState = {
      open: open !== null,
      row: drawn !== undefined,
      waiting: open !== null ? open.waitingForOk : (drawn?.waitingForOk ?? false),
      // Greyed Start, with why in the pane (Batch 13, L-4).
      startOff: startOff(shell) !== null,
      // What the items would act on is done or dropped, and the list shows no task (Batch 25, F-21: src/main/menu.ts greys by them).
      finished: (open?.status ?? drawn?.status) === "done" || (open?.status ?? drawn?.status) === "dropped",
      // By what the list holds, not what it draws: tasks in closed groups are still there to move to (reviewer, R-10).
      empty: !(shell.state.view?.groups.some((g) => g.rows.length > 0) ?? false),
      // In Review's "Finished by agents", so Looks Good and Reopen can act (Batch 26, A-5).
      review: inFinishedReview(shell, (open ?? drawn)?.id ?? 0),
    };
    const now = JSON.stringify(state);
    if (now === told) return;
    told = now;
    shell.api.menuState(state);
  };
  document.addEventListener("focusin", tell);
  // Where the keys went is known once they have gone.
  document.addEventListener("focusout", () => setTimeout(tell));
  tell();
  return tell;
}
