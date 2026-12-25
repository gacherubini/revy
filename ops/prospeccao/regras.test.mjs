// Port of test/regras.test.mjs, test/telefone.test.mjs and horasUteis test of test/comandos.test.mjs
// of old prospecting system. Ladder now comes as argument.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FUSO, HORARIO_PADRAO, chaveTelefone, dataLocal, dentroDoHorario, ehCelular, horasUteis, normalizar, paraE164, proximoPreco,
} from "./regras.mjs";

const ESCADA = [997, 847, 767, 693];

test("price ladder", () => {
  assert.equal(proximoPreco(null, ESCADA), 997);
  assert.equal(proximoPreco(997, ESCADA), 847);
  assert.equal(proximoPreco(767, ESCADA), 693);
  assert.equal(proximoPreco(693, ESCADA), null);
});

test("business hours in SP", () => {
  assert.equal(FUSO, "America/Sao_Paulo");
  assert.deepEqual(HORARIO_PADRAO, { inicio: 9, fim: 18, dias: [1, 2, 3, 4, 5] });
  assert.equal(dentroDoHorario(new Date("2026-10-21T12:00:00Z")), true);
  assert.equal(dentroDoHorario(new Date("2026-10-21T11:59:00Z")), false);
  assert.equal(dentroDoHorario(new Date("2026-10-21T21:00:00Z")), false);
  assert.equal(dentroDoHorario(new Date("2026-10-24T15:00:00Z")), false);
});

test("local date becomes SP day, not UTC", () => {
  assert.equal(dataLocal(new Date("2026-10-22T02:00:00Z")), "2026-10-21");
});

test("horasUteis counts only mon-fri 9h-18h SP", () => {
  // Tue 17:00 SP -> Wed 10:00 SP = 1h (Tue) + 1h (Wed)
  assert.equal(horasUteis("2026-10-20T20:00:00Z", new Date("2026-10-21T13:00:00Z")), 2);
  // Fri 17:00 -> Mon 9:30 = 1.5h
  assert.equal(horasUteis("2026-10-23T20:00:00Z", new Date("2026-10-26T12:30:00Z")), 1.5);
});

test("mobile and landline", () => {
  assert.equal(paraE164("(51) 99999-0001"), "+5551999990001");
  assert.equal(ehCelular("+5551999990001"), true);
  assert.equal(ehCelular(paraE164("+55 51 3999-0001")), false);
  assert.equal(paraE164("123"), null);
});

test("chaveTelefone keeps area code + 8 digits, with or without 55 and 9", () => {
  assert.equal(chaveTelefone("+5551999990001"), "5199990001");
  assert.equal(chaveTelefone("555199990001"), "5199990001");
  assert.equal(chaveTelefone("(51) 99999-0001"), "5199990001");
  assert.equal(chaveTelefone(""), null);
  assert.equal(chaveTelefone("123"), null);
});

test("normalizar lowercases and joins spaces", () => {
  assert.equal(normalizar("  Oi,\n  Tudo   BEM? "), "oi, tudo bem?");
});
