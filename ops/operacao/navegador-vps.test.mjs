import test from "node:test";
import assert from "node:assert/strict";
import { posix } from "node:path";
import { PADRAO_CLIENTE } from "../comum/cliente.mjs";
import { argumentosChromium } from "./navegador-vps.mjs";

test("argumentosChromium: CDP loopback only, own profile and full window on :99 screen", () => {
  assert.deepEqual(argumentosChromium({ home: "/home/g", porta: 9333, cliente: PADRAO_CLIENTE }), [
    "--no-sandbox", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=9333",
    `--user-data-dir=${posix.join("/home/g", ".local/share/brain/navegador-claude-code")}`,
    "--no-first-run", "--no-default-browser-check",
    "--window-position=0,0", "--window-size=1440,900", "--start-maximized", "about:blank",
  ]);
});
