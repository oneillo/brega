// The scene in the empty pane (Batch 12, item 1; Batch 16, item 3): a small,
// quiet drawing from Puerto Rico, shown while no task is open and on the
// first run, with the pane's words and never under or over them. Which one
// is the day's (scenes.ts). It is decoration: hidden from VoiceOver, never in
// the Tab order, and a click goes through it. Each is drawn by hand in
// scenes/<id>.svg with flat shapes that carry only class names; their
// colours come from the styles' tokens in scene-<id>.css, so it follows
// light and dark. Nothing in it comes from the network: the build puts
// every scenes/*.svg in the window's own script, as text.
//
// Only the window's bundle imports this file (app.ts): the tests read the
// scenes as files.
import type { View } from "../../window/contract.ts";
import { SCENES, sceneFor } from "./scenes.ts";

/** A scene's drawing, as text. The build bundles every file the pattern can name (esbuild's glob require). */
const artOf = (id: string): string => require(`./scenes/${id}.svg`) as string;

/** A scene's drawing, ready to put in the pane: no words, and nothing VoiceOver or Tab can reach. */
function drawing(id: string): SVGElement | null {
  const parsed = new DOMParser().parseFromString(artOf(id), "image/svg+xml").documentElement;
  if (parsed.nodeName !== "svg") return null;
  const svg = document.importNode(parsed, true) as unknown as SVGElement;
  // It holds no words: the line breaks between its shapes go, so the pane's text is its words alone.
  const breaks = document.createTreeWalker(svg, NodeFilter.SHOW_TEXT);
  const gaps: Node[] = [];
  while (breaks.nextNode()) gaps.push(breaks.currentNode);
  for (const gap of gaps) gap.parentNode?.removeChild(gap);
  svg.setAttribute("focusable", "false");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

/**
 * Put the scene in the empty pane, after the words the shell put there. Gives
 * what shows the day's scene for a view: call it after each one is drawn.
 */
export function installScene(): (view: View | null) => void {
  const pane = document.getElementById("detail-none");
  if (!pane) return () => {};
  const scene = document.createElement("div");
  scene.className = "detail-scene";
  scene.setAttribute("aria-hidden", "true");
  pane.append(scene);
  const show = (id: string) => {
    if (scene.dataset.scene === id) return;
    const svg = drawing(id);
    if (!svg) return;
    scene.replaceChildren(svg);
    scene.dataset.scene = id;
  };
  // A scene keeps its room from the start, so the words don't move when the
  // day's arrives, but none shows until the first view has said which one:
  // on six days of seven the first would be the wrong one, for a frame.
  scene.style.visibility = "hidden";
  show(SCENES[0]!);
  return (view) => {
    if (!view) return;
    show(sceneFor(view.today, view.firstRun));
    scene.style.removeProperty("visibility");
  };
}
