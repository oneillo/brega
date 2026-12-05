// The scenes' own files (Batch 12, item 1; Batch 16, item 3): each scene in
// the empty pane is two files in src/renderer/shell/, scenes/<id>.svg (drawn
// by hand) and scene-<id>.css (its colours), and its id in the one list,
// scenes.ts. Every file there is held here, so a scene added is held with
// no new test. A drawing stays small, holds only shapes (no words,
// pictures, styles or links, so nothing in it can load anything or be read
// out), fills the garita's box, and every colour comes from the window's
// own tokens through its own stylesheet, so it follows light and dark. The
// layout stays in scene.css, the same for every scene. Read as files: no
// window. Which scene a day shows is held at the end.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { addDays } from "../src/store/index.ts";
import { FIRST_DAY, SCENES, sceneFor } from "../src/renderer/shell/scenes.ts";

const SHELL = join(import.meta.dirname, "..", "src", "renderer", "shell");
const ART = join(SHELL, "scenes");
const tokens = readFileSync(join(SHELL, "style.css"), "utf8");
const defined = new Set([...tokens.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]!));

/** The garita's box: every scene fills the same one, so each shows at the same size. */
const ROOT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="56 6 224 178">';
const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "g"]);
/** Geometry, a class, and the presentation attributes the garita uses. Never a colour: fill only "none". */
const ATTRIBUTES = new Set(["d", "x", "y", "width", "height", "rx", "ry", "cx", "cy", "r", "x1", "y1", "x2", "y2", "points", "transform", "class", "fill", "stroke-width", "stroke-linecap", "stroke-linejoin"]);
const COLOUR_PROPS = /^(fill|stroke|color|background(-color)?|stop-color|flood-color|lighting-color|outline-color|border(-\w+)?-color)$/;

const svgIds = readdirSync(ART).filter((f) => f.endsWith(".svg")).map((f) => f.slice(0, -4)).sort();
const cssIds = readdirSync(SHELL).filter((f) => /^scene-.+\.css$/.test(f)).map((f) => f.slice(6, -4)).sort();
const svgOf = (id: string) => readFileSync(join(ART, `${id}.svg`), "utf8");
const cssOf = (id: string) => readFileSync(join(SHELL, `scene-${id}.css`), "utf8");
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("one list of scenes, the garita first, and each one in the list has its two files and each file is in the list", () => {
  assert.equal(SCENES[0], "garita", "the garita first");
  assert.equal(new Set(SCENES).size, SCENES.length, "no scene twice");
  for (const id of SCENES) assert.match(id, /^[a-z][a-z0-9-]*$/, `"${id}" is a plain name`);
  assert.deepEqual(svgIds, [...SCENES].sort(), "scenes/*.svg and the list");
  assert.deepEqual(cssIds, [...SCENES].sort(), "scene-*.css and the list");
  assert.deepEqual(readdirSync(ART).filter((f) => !f.endsWith(".svg")), [], "nothing but drawings in scenes/");
});

for (const id of svgIds) {
  test(`${id}: the drawing is under 3 KB, fills the garita's box, and holds only shapes, with no words, pictures, styles, links, scripts, ids or colours of its own`, () => {
    const svg = svgOf(id);
    assert.ok(statSync(join(ART, `${id}.svg`)).size < 3 * 1024, `${statSync(join(ART, `${id}.svg`)).size} bytes`);
    assert.ok(svg.startsWith(ROOT), `one drawing, in the garita's box: ${svg.slice(0, 90)}`);
    assert.match(svg.trimEnd(), /<\/svg>$/, "and nothing after it");
    const inside = svg.trimEnd().slice(ROOT.length, -"</svg>".length);
    // Every tag is a shape, every attribute on the list, every value plain.
    assert.doesNotMatch(inside, /<!|<\?|&/, "no comments, declarations or entities");
    for (const tag of inside.matchAll(/<\/?([^\s/>]+)([^>]*)>/g)) {
      const [, name, rest] = tag;
      assert.ok(SHAPES.has(name!), `<${name}> is not a shape`);
      for (const attr of rest!.matchAll(/\s([^\s=/]+)="([^"]*)"/g)) {
        const [, key, value] = attr;
        assert.ok(ATTRIBUTES.has(key!), `<${name} ${key}=...> is not geometry, a class or a line's look`);
        if (key === "fill") assert.equal(value, "none", `<${name} fill="${value}">: colours come from its stylesheet`);
        if (key === "class") assert.match(value!, /^[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/, `class="${value}"`);
        if (key === "transform") assert.match(value!, /^((translate|rotate|scale|matrix)\([-\d.,\s]+\)\s*)+$/, `transform="${value}"`);
        if (key !== "class" && key !== "fill" && key !== "transform") assert.match(value!, /^[-\d.,\sA-Za-z]*$/, `${key}="${value}" is plain geometry`);
      }
      // What is left of the tag once its attributes are taken out is nothing (or the "/" of a shape that closes itself).
      assert.match(rest!.replace(/\s[^\s=/]+="[^"]*"/g, ""), /^\s*\/?\s*$/, `<${name}${rest}> holds something else`);
    }
    assert.doesNotMatch(inside.replace(/<[^>]*>/g, ""), /\S/, "no words between the shapes");
    assert.doesNotMatch(inside, /url\(|https?:|javascript:/i, "nothing from outside");
  });
}

for (const id of cssIds) {
  test(`${id}: its stylesheet colours only its own scene, every colour a token of the window's, and every part of the drawing has one`, () => {
    const css = noComments(cssOf(id));
    const prefix = `.detail-scene[data-scene="${id}"] `;
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|url\(|!important/i, "no colour of its own, nothing from outside");
    // Only @media, and only for dark and Increase contrast: nothing loaded, nothing that moves.
    for (const at of css.matchAll(/@([\w-]+)([^{;]*)/g)) {
      assert.equal(at[1], "media", `@${at[1]} in scene-${id}.css`);
      assert.match(at[2]!.trim(), /^\((prefers-color-scheme: dark|prefers-contrast: more)\)$/, `@media ${at[2]!.trim()}`);
    }
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    assert.ok(rules.length >= 2, "its rules");
    const coloured = new Set<string>();
    for (const [, selectors, body] of rules) {
      for (const selector of selectors!.split(",").map((s) => s.trim())) {
        assert.ok(selector.startsWith(prefix) && selector.length > prefix.length, `"${selector}" is not inside ${prefix.trim()}`);
        for (const name of selector.slice(prefix.length).matchAll(/\.([a-z][a-z0-9-]*)/g)) coloured.add(name[1]!);
      }
      for (const declaration of body!.split(";").map((d) => d.trim()).filter(Boolean)) {
        const [prop, ...rest] = declaration.split(":");
        const value = rest.join(":").trim();
        if (!COLOUR_PROPS.test(prop!.trim())) continue;
        const token = /^var\((--[\w-]+)\)$/.exec(value);
        assert.ok(token, `${prop}: "${value}" is not a token`);
        assert.ok(defined.has(token[1]!), `${token[1]} is not one of style.css's tokens`);
      }
    }
    // Every class the drawing uses is coloured here, by fill or stroke.
    if (svgIds.includes(id)) {
      const classes = new Set([...svgOf(id).matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1]!.split(/\s+/)));
      for (const name of classes) {
        assert.ok(coloured.has(name), `.${name} has no rule in scene-${id}.css`);
        assert.match(css, new RegExp(`\\.${name}\\b[^{]*\\{[^}]*\\b(fill|stroke):`), `.${name} has no colour in scene-${id}.css`);
      }
    }
  });
}

test("scene.css holds the layout only, the same for every scene: no colours", () => {
  const css = noComments(readFileSync(join(SHELL, "scene.css"), "utf8"));
  assert.doesNotMatch(css, /\b(fill|stroke|color|background(-color)?)\s*:/, "a colour in scene.css");
  assert.doesNotMatch(css, /data-scene/, "one scene's rule in scene.css");
});

test("the day picks the scene: the garita the day it shipped, the next one each day after in the list's order, round again, the same all day, and the garita on the first run", () => {
  assert.equal(sceneFor(FIRST_DAY, false), "garita");
  for (let i = -3 * SCENES.length; i <= 3 * SCENES.length; i++) {
    const n = SCENES.length;
    assert.equal(sceneFor(addDays(FIRST_DAY, i), false), SCENES[((i % n) + n) % n], `${i} days from ${FIRST_DAY}`);
    assert.equal(sceneFor(addDays(FIRST_DAY, i), true), "garita", `the first run, ${i} days from ${FIRST_DAY}`);
  }
  // A day is a day: the night the clocks change counts once, and a year on is still in step.
  assert.equal(sceneFor("2027-03-15", false), SCENES[(119 % SCENES.length + SCENES.length) % SCENES.length], "after the clocks go forward");
  assert.equal(sceneFor("2027-11-16", false), SCENES[365 % SCENES.length], "a year on");
  if (SCENES.length > 1) assert.notEqual(sceneFor(FIRST_DAY, false), sceneFor(addDays(FIRST_DAY, 1), false), "the next day, the next scene");
});
