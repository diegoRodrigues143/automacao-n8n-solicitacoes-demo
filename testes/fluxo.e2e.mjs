// Teste de ponta a ponta: formulário -> n8n -> API -> e-mails, incluindo falhas.
// Pré-requisito: n8n rodando em :5678 com os fluxos importados e ativos (ver README).
// Este script sobe e derruba a API (:4100) e o MailDev (:1025/:1080) para simular falhas.
// Rodar: node testes/fluxo.e2e.mjs
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const FERR = process.env.FERRAMENTAS || "D:/freelancer-demos/_ferramentas/n8n/node_modules";
const TOKEN = readFileSync(join(RAIZ, ".env"), "utf8").match(/API_TOKEN=(\S+)/)[1];
const WEBHOOK = "http://localhost:5678/webhook/solicitacao";
const API = "http://127.0.0.1:4100", MAIL = "http://127.0.0.1:1080";
const N8N_DB = join(RAIZ, ".n8n", ".n8n", "database.sqlite");
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
let api, mail;
const resultados = [];

async function ate(fn, ms = 15000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { try { const v = await fn(); if (v) return v; } catch {} await esperar(250); }
  throw new Error("tempo esgotado");
}
async function subirApi() {
  api = spawn(process.execPath, [join(RAIZ, "api", "servidor.mjs")], { stdio: "ignore" });
  await ate(async () => (await fetch(API + "/health")).ok);
}
async function subirMail() {
  mail = spawn(process.execPath, [join(FERR, "maildev", "dist", "bin", "maildev.js"), "--smtp", "1025", "--web", "1080", "--ip", "127.0.0.1"], { stdio: "ignore" });
  await ate(async () => (await fetch(MAIL + "/api/email")).ok);
}
const vivo = async (url) => { try { return (await fetch(url)).ok; } catch { return false; } };
const derrubar = async (p) => { p.kill(); await esperar(800); };
// Depois de cada caso, garante que API e e-mail voltaram (um caso que falha no meio não contamina os seguintes).
async function restaurar() {
  if (!(await vivo(API + "/health"))) await subirApi();
  if (!(await vivo(MAIL + "/api/email"))) await subirMail();
}
const emails = async () => (await fetch(MAIL + "/api/email")).json();
const limparEmails = () => fetch(MAIL + "/api/email/all", { method: "DELETE" });
const lista = async () => (await fetch(API + "/api/solicitacoes", { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
const enviar = (corpo) => fetch(WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json", Origin: API }, body: JSON.stringify(corpo) });

async function caso(nome, fn) {
  const t0 = Date.now();
  try { await fn(); resultados.push(["✔", nome, Date.now() - t0]); }
  catch (e) { resultados.push(["✘", nome + " — " + e.message, Date.now() - t0]); }
  await restaurar();
}

try {
  await subirApi(); await subirMail(); await limparEmails();
  const antes = (await lista()).length;

  await caso("pedido válido urgente -> 201, protocolo, prioridade alta, 2 e-mails", async () => {
    const r = await enviar({ nome: "Marta Silva", email: "marta@exemplo.com", telefone: "11 99999-0000", tipo: "manutencao", descricao: "O ar-condicionado da recepção parou e está vazando água." });
    assert.equal(r.status, 201);
    assert.equal(r.headers.get("access-control-allow-origin") !== null, true, "sem cabeçalho CORS");
    const c = await r.json();
    assert.match(c.protocolo, /^SOL-\d{8}-\d{4}$/);
    const s = (await lista()).find((x) => x.protocolo === c.protocolo);
    assert.equal(s.prioridade, "alta");
    const m = await ate(async () => { const e = await emails(); return e.length >= 2 && e; });
    assert.ok(m.some((e) => e.to[0].address === "equipe@climanorte.test" && e.subject.startsWith("[ALTA]")), "e-mail da equipe");
    assert.ok(m.some((e) => e.to[0].address === "marta@exemplo.com" && e.subject.includes(c.protocolo)), "e-mail do cliente");
  });

  await caso("orçamento comum -> prioridade baixa", async () => {
    const r = await enviar({ nome: "João Souza", email: "joao@exemplo.com", tipo: "orcamento", descricao: "Quero orçamento para instalar dois aparelhos de 12 mil BTUs." });
    assert.equal(r.status, 201);
    const c = await r.json();
    assert.equal((await lista()).find((x) => x.protocolo === c.protocolo).prioridade, "baixa");
  });

  await caso("dados inválidos -> 422 com campos e nada gravado", async () => {
    const n = (await lista()).length;
    const r = await enviar({ nome: "J", email: "joao@", tipo: "xyz", descricao: "curto" });
    assert.equal(r.status, 422);
    assert.deepEqual((await r.json()).campos, ["nome", "email", "tipo", "descricao"]);
    assert.equal((await lista()).length, n);
  });

  await caso("corpo vazio -> 422", async () => {
    const r = await fetch(WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(r.status, 422);
  });

  await caso("servidor de e-mail fora do ar -> pedido ainda é registrado (201)", async () => {
    await derrubar(mail);
    const r = await enviar({ nome: "Carla Dias", email: "carla@exemplo.com", tipo: "suporte", descricao: "O controle remoto não responde aos comandos." });
    assert.equal(r.status, 201);
    const c = await r.json();
    assert.ok((await lista()).some((x) => x.protocolo === c.protocolo));
    await subirMail();
  });

  await caso("API fora do ar -> 3 tentativas, resposta 202 e alerta com os dados por e-mail", async () => {
    await limparEmails(); await derrubar(api);
    const t0 = Date.now();
    const r = await enviar({ nome: "Pedro Lima", email: "pedro@exemplo.com", tipo: "reclamacao", descricao: "O técnico não apareceu no horário marcado." });
    assert.equal(r.status, 202);
    assert.ok(Date.now() - t0 >= 3500, "não esperou as novas tentativas");
    const m = await ate(async () => { const e = await emails(); return e.find((x) => x.subject.includes("NÃO registrada")); });
    assert.ok(m.html.includes("pedro@exemplo.com"), "dados do cliente no alerta");
    await subirApi();
  });

  await caso("API e e-mail fora do ar -> fluxo falha e o error workflow é acionado", async () => {
    const db = new DatabaseSync(N8N_DB, { readOnly: true });
    const contar = () => db.prepare("SELECT COUNT(*) n FROM execution_entity WHERE workflowId = 'AlertaFalhas0001'").get().n;
    const n0 = contar();
    await derrubar(api); await derrubar(mail);
    const r = await enviar({ nome: "Rita Alves", email: "rita@exemplo.com", tipo: "outro", descricao: "Teste de falha dupla do ambiente." });
    assert.ok(r.status >= 500, "esperava erro 5xx, veio " + r.status);
    await ate(async () => contar() > n0, 10000);
    db.close();
    await subirApi(); await subirMail();
  });

  const depois = (await lista()).length;
  resultados.push(["ℹ", `registros criados: ${depois - antes} (esperado 3)`, 0]);
} catch (e) {
  resultados.push(["✘", "erro fora dos casos — " + e.message, 0]);
} finally {
  api?.kill(); mail?.kill();
}
for (const [s, n, ms] of resultados) console.log(`${s} ${n}${ms ? ` (${(ms / 1000).toFixed(1)} s)` : ""}`);
process.exit(resultados.some((r) => r[0] === "✘") ? 1 : 0);
