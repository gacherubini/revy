import assert from "node:assert/strict";
import { test } from "node:test";
import { pastaDoEstado, perfilDoEstado } from "./estado.js";
import { join } from "node:path";

test("without BRAIN_PERFIL folder is ~/.openclaw", () => assert.equal(pastaDoEstado({}, "/h"), join("/h", ".openclaw")));
test("BRAIN_PERFIL=x vira ~/.openclaw-x", () => assert.equal(pastaDoEstado({ BRAIN_PERFIL: "x" }, "/h"), join("/h", ".openclaw-x")));
test("OPENCLAW_STATE_DIR vence", () => assert.equal(pastaDoEstado({ OPENCLAW_STATE_DIR: "/s", BRAIN_PERFIL: "x" }, "/h"), "/s"));
test("profile of ~/.openclaw is empty", () => assert.equal(perfilDoEstado("/h/.openclaw"), ""));
test("profile of ~/.openclaw-x is x", () => assert.equal(perfilDoEstado("/h/.openclaw-x"), "x"));
test("never returns vanusa without asking", () => assert.notEqual(perfilDoEstado(pastaDoEstado({}, "/h")), "vanusa"));
