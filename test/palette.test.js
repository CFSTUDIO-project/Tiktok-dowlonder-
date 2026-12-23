import test from "node:test";
import assert from "node:assert/strict";
import { paletteFromPixels, rgbToHsl, hslToHex } from "../src/studio/palette.js";

function image(pixels) {
  const data = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b, a = 255], index) => data.set([r, g, b, a], index * 4));
  return data;
}
const fill = (color, count) => Array.from({ length: count }, () => color);
const hueOf = (hex) => rgbToHsl(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16))[0];
const lightOf = (hex) => rgbToHsl(parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16))[2];
const near = (a, b, tolerance) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) <= tolerance;

test("a mostly blue cover gives a blue accent and a dark blue background", () => {
  const palette = paletteFromPixels(image([...fill([20, 90, 230], 80), ...fill([240, 240, 240], 20)]));
  assert.ok(palette);
  assert.ok(near(hueOf(palette.accent), 220, 18), "accent hue " + hueOf(palette.accent));
  assert.ok(lightOf(palette.bg) < 0.2);
  assert.ok(lightOf(palette.accent) > 0.5);
  assert.ok(lightOf(palette.accent) - lightOf(palette.bg) > 0.35, "accent must stand out from the background");
});

test("the larger vivid area wins over a smaller one", () => {
  const palette = paletteFromPixels(image([...fill([230, 40, 40], 70), ...fill([40, 200, 80], 30)]));
  assert.ok(near(hueOf(palette.accent), 0, 20));
  assert.ok(near(hueOf(palette.accent2), 135, 40), "second colour comes from the green area");
});

test("a grey, black or white cover has no palette", () => {
  assert.equal(paletteFromPixels(image(fill([128, 128, 128], 50))), null);
  assert.equal(paletteFromPixels(image(fill([0, 0, 0], 50))), null);
  assert.equal(paletteFromPixels(image(fill([255, 255, 255], 50))), null);
});

test("transparent pixels are ignored and an empty image is safe", () => {
  assert.equal(paletteFromPixels(new Uint8ClampedArray(0)), null);
  assert.equal(paletteFromPixels(image(fill([255, 0, 0, 0], 40))), null);
});

test("red wraps around the hue circle without picking green", () => {
  const palette = paletteFromPixels(image([...fill([255, 20, 30], 40), ...fill([255, 30, 10], 40), ...fill([255, 10, 60], 20)]));
  assert.ok(near(hueOf(palette.accent), 355, 25), "accent hue " + hueOf(palette.accent));
});

test("hslToHex and rgbToHsl agree", () => {
  assert.equal(hslToHex(0, 1, 0.5), "#ff0000");
  assert.equal(hslToHex(120, 1, 0.5), "#00ff00");
  assert.equal(hslToHex(240, 1, 0.5), "#0000ff");
  const [h, s, l] = rgbToHsl(0, 128, 255);
  assert.ok(near(h, 210, 1) && s > 0.99 && Math.abs(l - 0.5) < 0.01);
});
