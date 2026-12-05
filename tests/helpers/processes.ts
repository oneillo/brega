// The processes below another one. No side effect: importing this starts nothing.
import { spawnSync } from "node:child_process";

/** Each process's children, from one `ps`, leaving out that `ps`. */
function childrenNow(): Map<number, number[]> {
  const ps = spawnSync("/bin/ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (ps.error) throw ps.error;
  if (ps.status !== 0) throw new Error(`ps failed: ${ps.stderr}`);
  const children = new Map<number, number[]>();
  for (const line of ps.stdout.split("\n")) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (!pid || parent === undefined || pid === ps.pid) continue;
    children.set(parent, [...(children.get(parent) ?? []), pid]);
  }
  return children;
}

/** Every process below `root`, children before their own children. Leaves out the `ps` this runs to find them. */
export function descendantsOf(root: number): number[] {
  const children = childrenNow();
  const found: number[] = [];
  const queue = [root];
  while (queue.length) for (const child of children.get(queue.shift()!) ?? []) found.push(child), queue.push(child);
  return found;
}

/** Only the processes `root` started itself. */
export const childrenOf = (root: number): number[] => childrenNow().get(root) ?? [];
