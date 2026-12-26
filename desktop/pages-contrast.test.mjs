import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("./pages/pages.css", import.meta.url), "utf8");

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const variable = (name) => css.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i"))[1];

test("the steps still to come are readable and differ from the current one", () => {
  const color = css.match(/^ol\.etapas li \{.*?[ ;]color: ([^;]+);/m)[1];
  const name = color.match(/^var\((--[\w-]+)\)$/)?.[1];
  const step = name ? variable(name) : color;
  const ratio = (luminance(step) + 0.05) / (luminance(variable("--fundo")) + 0.05);
  assert.ok(ratio >= 4.5, `${ratio.toFixed(2)} to 1`);
  assert.notEqual(step, variable("--texto"), "the current step uses --texto");
});
