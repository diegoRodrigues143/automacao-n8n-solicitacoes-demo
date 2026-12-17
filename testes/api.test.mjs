// Testes da API (sobe uma instância isolada em porta e banco temporários).
// Rodar: node --test testes/
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORTA = 4199, TOKEN = "token-de-teste", U = `http://127.0.0.1:${PORTA}`;
const pasta = mkdtempSync(join(tmpdir(), "api-sol-"));
let proc;

const pedir = (caminho, { metodo = "GET", corpo, token = TOKEN, bruto } = {}) =>
  fetch(U + caminho, {
    method: metodo,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: bruto ?? (corpo ? JSON.stringify(corpo) : undefined),
  });

const valida = {
  nome: "Ana Teste", email: "ana@exemplo.com", tipo: "manutencao", descricao: "O ar parou de gelar ontem.",
  prioridade: "alta", prazo_resposta: "2026-12-16T12:00:00Z", id_externo: "exec-1",
};

before(async () => {
  proc = spawn(process.execPath, [join(RAIZ, "api", "servidor.mjs")], {
    env: { ...process.env, PORTA: String(PORTA), API_TOKEN: TOKEN, DB: join(pasta, "t.db") }, stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(U + "/health")).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("API não subiu");
});
after(() => { proc?.kill(); try { rmSync(pasta, { recursive: true, force: true }); } catch {} });

test("health responde", async () => assert.equal((await fetch(U + "/health")).status, 200));

test("sem token ou token errado -> 401", async () => {
  assert.equal((await pedir("/api/solicitacoes", { token: null })).status, 401);
  assert.equal((await pedir("/api/solicitacoes", { token: "errado" })).status, 401);
});

test("dados inválidos -> 422 com a lista de campos", async () => {
  const r = await pedir("/api/solicitacoes", { metodo: "POST", corpo: { nome: "A", email: "x" } });
  assert.equal(r.status, 422);
  assert.deepEqual((await r.json()).campos, ["nome", "email", "tipo", "descricao", "prioridade", "prazo_resposta"]);
});

test("JSON malformado -> 400", async () => {
  assert.equal((await pedir("/api/solicitacoes", { metodo: "POST", bruto: "{oops" })).status, 400);
});

test("cria com protocolo e não duplica no retry (mesmo id_externo)", async () => {
  const r1 = await pedir("/api/solicitacoes", { metodo: "POST", corpo: valida });
  assert.equal(r1.status, 201);
  const s = await r1.json();
  assert.match(s.protocolo, /^SOL-\d{8}-0001$/);
  assert.equal(s.status, "nova");
  const r2 = await pedir("/api/solicitacoes", { metodo: "POST", corpo: valida });
  assert.equal(r2.status, 200);
  const s2 = await r2.json();
  assert.equal(s2.duplicada, true);
  assert.equal(s2.protocolo, s.protocolo);
  const todas = await (await pedir("/api/solicitacoes")).json();
  assert.equal(todas.length, 1);
});

test("muda status, filtra e rejeita status inválido / id inexistente", async () => {
  const r = await pedir("/api/solicitacoes/1", { metodo: "PATCH", corpo: { status: "concluida" } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, "concluida");
  assert.equal((await (await pedir("/api/solicitacoes?status=concluida")).json()).length, 1);
  assert.equal((await (await pedir("/api/solicitacoes?status=nova")).json()).length, 0);
  assert.equal((await pedir("/api/solicitacoes/1", { metodo: "PATCH", corpo: { status: "x" } })).status, 422);
  assert.equal((await pedir("/api/solicitacoes/99", { metodo: "PATCH", corpo: { status: "nova" } })).status, 404);
});

test("rota desconhecida -> 404", async () => assert.equal((await pedir("/api/nada")).status, 404));
