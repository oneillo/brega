// What VoiceOver is given: Chromium's accessibility tree of a page, read
// through the test driver (a CDP session and Accessibility.getFullAXTree),
// the way Batch 11's access review measured it. VoiceOver itself is never
// turned on: it would speak aloud and take over the Mac.
import type { Page } from "playwright-core";

export interface AxNode {
  id: string;
  role: string;
  name: string;
  description: string;
  /** The node's states and values, as the tree gives them (focusable, checked, valuemax, live...). */
  props: Record<string, unknown>;
  parent: string | null;
  /** The page element it stands for, to find it from a test. */
  dom: number | null;
}

interface RawNode {
  nodeId: string;
  ignored: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  description?: { value?: unknown };
  properties?: { name: string; value: { value?: unknown } }[];
  parentId?: string;
  backendDOMNodeId?: number;
}

/** The page's tree, every node VoiceOver could be given (the ignored ones left out, their children kept). */
export async function axTree(page: Page): Promise<AxNode[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: RawNode[] };
    const raw = new Map(nodes.map((n) => [n.nodeId, n]));
    /** The nearest parent that isn't ignored. */
    const parentOf = (n: RawNode): string | null => {
      let p = n.parentId === undefined ? undefined : raw.get(n.parentId);
      while (p && p.ignored) p = p.parentId === undefined ? undefined : raw.get(p.parentId);
      return p ? p.nodeId : null;
    };
    return nodes
      .filter((n) => !n.ignored)
      .map((n) => ({
        id: n.nodeId,
        role: String(n.role?.value ?? ""),
        name: String(n.name?.value ?? "").trim(),
        description: String(n.description?.value ?? "").trim(),
        props: Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value.value])),
        parent: parentOf(n),
        dom: n.backendDOMNodeId ?? null,
      }));
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/** What a person reaches and uses: controls, fields, rows, groups and tabs. */
const CONTROL_ROLES = new Set([
  "button",
  "checkbox",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "spinbutton",
  "slider",
  "separator",
  "tab",
  "tablist",
  "switch",
  "radio",
  "menuitem",
  "MenuListOption",
  "option",
  "group",
  "image",
]);

/** The parts of a window a control is in, for telling two controls apart: the same name in two of them is told apart by where it is. */
const PLACES = new Set(["RootWebArea", "main", "complementary", "banner", "navigation", "region", "contentinfo", "tablist", "group", "toolbar", "dialog", "form", "search", "combobox", "listbox", "MenuListPopup"]);

export const isControl = (n: AxNode) => n.role !== "RootWebArea" && (CONTROL_ROLES.has(n.role) || n.props.focusable === true);

/** The part of the window a node is in. */
export function placeOf(nodes: AxNode[], node: AxNode): AxNode | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let p = node.parent === null ? undefined : byId.get(node.parent);
  while (p && !PLACES.has(p.role)) p = p.parent === null ? undefined : byId.get(p.parent);
  return p ?? null;
}

/**
 * What is wrong with the names in a tree, in words, one line each: a
 * control with no role or no name, two controls of one role in one place with
 * the same name, and a description that only repeats the name (a tooltip
 * VoiceOver would read twice).
 */
export function nameProblems(nodes: AxNode[]): string[] {
  const problems: string[] = [];
  const seen = new Map<string, AxNode>();
  for (const n of nodes.filter(isControl)) {
    const place = placeOf(nodes, n);
    const where = place ? `${place.role}${place.name ? ` "${place.name}"` : ""}` : "the page";
    if (n.role === "" || n.role === "generic" || n.role === "none") problems.push(`a control with no role, named "${n.name}", in ${where}`);
    if (n.name === "") {
      problems.push(`a ${n.role} with no name in ${where}`);
      continue;
    }
    if (n.description !== "" && n.name.toLowerCase().includes(n.description.toLowerCase())) {
      problems.push(`the ${n.role} "${n.name}" has a description that repeats its name: "${n.description}"`);
    }
    // Told apart by their role ("Keys", a heading, and "Keys", a link to it), or by where they are.
    const key = `${place?.id ?? ""}\n${n.role}\n${n.name}`;
    const twin = seen.get(key);
    if (twin) problems.push(`two of the ${n.role}s in ${where} are named "${n.name}"`);
    else seen.set(key, n);
  }
  return problems;
}

/** The node for an element the page finds by `selector`. */
export async function nodeFor(page: Page, nodes: AxNode[], selector: string): Promise<AxNode | null> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send("DOM.getDocument", { depth: 0 })) as { root: { nodeId: number } };
    const { nodeId } = (await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector })) as { nodeId: number };
    if (!nodeId) return null;
    const { node } = (await cdp.send("DOM.describeNode", { nodeId })) as { node: { backendNodeId: number } };
    return nodes.find((n) => n.dom === node.backendNodeId) ?? null;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}
