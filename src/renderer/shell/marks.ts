// Small marks drawn beside words, as Corillo draws them: on a 12-pixel grid,
// lines 1.5 pixels wide with round ends, in the colour of the words.

/** Corillo's close mark: a cross. For the notice's close button and a day's clear button. */
export function cross(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 12 12", width: "12", height: "12", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "aria-hidden": "true" })) {
    svg.setAttribute(k, v);
  }
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "m3.5 3.5 5 5M8.5 3.5l-5 5");
  svg.append(path);
  return svg;
}

/** Corillo's chevron, for a group's heading that opens and closes: pointing down, turned by the stylesheet when closed. */
export function chevron(className = "group-chevron"): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 12 12", width: "12", height: "12", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: className })) {
    svg.setAttribute(k, v);
  }
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "m3.5 4.75 2.5 2.5 2.5-2.5");
  svg.append(path);
  return svg;
}
