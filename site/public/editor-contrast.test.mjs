import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const tokens = read("./revy-tokens.css");
const css = read("./editor.css");

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, share) => a.map((v, i) => v * share + b[i] * (1 - share));
const luminance = (color) => {
  const [r, g, b] = color.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

// The value of a colour token in one theme, following var() references.
const token = (name, theme) => {
  const light = tokens.slice(tokens.indexOf('[data-theme="light"] {'));
  const find = (block) => block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
  const value = (theme === "light" && find(light)) || find(tokens);
  const reference = value.match(/^var\((--[\w-]+)\)$/)?.[1];
  return reference ? token(reference, theme) : rgb(value);
};

test("the error strip text is readable in both themes", () => {
  const rule = css.match(/\.editor-status\.problem\{([^}]*)\}/)[1];
  const share = (property, other) =>
    rule.match(new RegExp(`(?:^|;)\\s*${property}:\\s*color-mix\\(in srgb,\\s*var\\(--error\\)\\s+(\\d+)%,\\s*var\\(${other}\\)\\s*\\)`));
  const text = share("color", "--text");
  const back = share("background", "--bg");
  assert.ok(text && back, "the text and the background are mixed from the error colour");

  for (const theme of ["light", "dark"]) {
    const error = token("--error", theme);
    const ratio = contrast(
      mix(error, token("--text", theme), text[1] / 100),
      mix(error, token("--bg", theme), back[1] / 100),
    );
    assert.ok(ratio >= 4.5, `${theme} theme: ${ratio.toFixed(2)} to 1`);
  }
});
