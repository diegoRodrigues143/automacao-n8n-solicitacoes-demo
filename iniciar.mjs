// Sobe o ambiente de demonstração: API (:4100), MailDev (:1025 SMTP, :1080 caixa de entrada) e n8n (:5678).
// Uso: node iniciar.mjs            -> sobe tudo
//      node iniciar.mjs --importar -> importa credenciais e fluxos, publica/ativa e sai (rodar uma vez, com o n8n parado)
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = dirname(fileURLToPath(import.meta.url));
const FERR = process.env.FERRAMENTAS || "D:/freelancer-demos/_ferramentas/n8n/node_modules";
const N8N = join(FERR, "n8n", "bin", "n8n");
// O n8n roda num Node 24 LTS portátil (módulos nativos dele não têm versão para o Node 26 do sistema).
const NODE_N8N = process.env.NODE_N8N || "D:/freelancer-demos/_ferramentas/node24/node_modules/node/bin/node.exe";
const env = {
  ...process.env,
  N8N_USER_FOLDER: join(RAIZ, ".n8n"),
  N8N_PORT: "5678",
  N8N_HOST: "localhost",
  N8N_DIAGNOSTICS_ENABLED: "false",
  N8N_PERSONALIZATION_ENABLED: "false",
  N8N_VERSION_NOTIFICATIONS_ENABLED: "false",
  N8N_SECURE_COOKIE: "false",
  GENERIC_TIMEZONE: "America/Sao_Paulo",
  TZ: "America/Sao_Paulo",
};
const n8n = (...args) => spawnSync(NODE_N8N, [N8N, ...args], { env, stdio: "inherit" });

if (process.argv.includes("--importar")) {
  const token = readFileSync(join(RAIZ, ".env"), "utf8").match(/API_TOKEN=(\S+)/)[1];
  const arq = join(RAIZ, "n8n", "credenciais.local.json");
  // Arquivo temporário: só existe durante a importação (o n8n guarda a credencial criptografada).
  writeFileSync(arq, JSON.stringify([
    { id: "CredApiSolic001", name: "API Solicitações (token)", type: "httpHeaderAuth", data: { name: "Authorization", value: `Bearer ${token}` } },
    { id: "CredSmtpTeste01", name: "SMTP de teste (MailDev)", type: "smtp", data: { user: "", password: "", host: "127.0.0.1", port: 1025, secure: false, disableStartTls: true } },
  ]));
  try {
    n8n("import:credentials", `--input=${arq}`);
  } finally { rmSync(arq, { force: true }); }
  n8n("import:workflow", `--input=${join(RAIZ, "n8n", "alerta-falhas.json")}`);
  n8n("import:workflow", `--input=${join(RAIZ, "n8n", "central-solicitacoes.json")}`);
  // n8n 2.x: "publicar" = ativar. O error workflow TAMBÉM precisa ser publicado, senão o n8n
  // registra "is not active and cannot be executed" e o alerta de falha nunca sai (descoberto no teste).
  n8n("publish:workflow", "--id=AlertaFalhas0001");
  n8n("publish:workflow", "--id=CentralSolicit01");
  process.exit(0);
}

// --so-n8n: sobe só o n8n (o teste de ponta a ponta controla a API e o e-mail para simular falhas).
const soN8n = process.argv.includes("--so-n8n");
const procs = [
  ...(soN8n ? [] : [
    spawn(process.execPath, [join(RAIZ, "api", "servidor.mjs")], { stdio: "inherit" }),
    spawn(process.execPath, [join(FERR, "maildev", "dist", "bin", "maildev.js"), "--smtp", "1025", "--web", "1080", "--ip", "127.0.0.1"], { stdio: "inherit" }),
  ]),
  spawn(NODE_N8N, [N8N, "start"], { env, stdio: "inherit" }),
];
console.log("\nFormulário: http://127.0.0.1:4100  ·  Painel: http://127.0.0.1:4100/painel  ·  E-mails: http://127.0.0.1:1080  ·  n8n: http://localhost:5678\n");
const parar = () => { procs.forEach((p) => p.kill()); process.exit(0); };
process.on("SIGINT", parar); process.on("SIGTERM", parar);
