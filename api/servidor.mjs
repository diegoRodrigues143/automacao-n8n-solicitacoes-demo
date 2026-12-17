// API da "Central de Solicitações" (demonstração).
// Node puro + SQLite embutido (node:sqlite). Sem dependências externas.
// Rotas:
//   GET  /health                      -> estado da API
//   POST /api/solicitacoes            -> cria (exige Authorization: Bearer <API_TOKEN>)
//   GET  /api/solicitacoes?status=    -> lista (exige token)
//   PATCH /api/solicitacoes/:id       -> muda status (exige token)
//   GET  /                            -> formulário público (../formulario/index.html)
//   GET  /painel                      -> lista simples para a equipe (pede o token no navegador)
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries(
  (existsSync(join(RAIZ, ".env")) ? readFileSync(join(RAIZ, ".env"), "utf8") : "")
    .split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])
);
const TOKEN = process.env.API_TOKEN || env.API_TOKEN;
const PORTA = Number(process.env.PORTA || 4100);
if (!TOKEN) { console.error("Defina API_TOKEN no .env"); process.exit(1); }

mkdirSync(join(RAIZ, "dados"), { recursive: true });
const db = new DatabaseSync(process.env.DB || join(RAIZ, "dados", "solicitacoes.db"));
db.exec(`CREATE TABLE IF NOT EXISTS solicitacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  protocolo TEXT UNIQUE NOT NULL,
  criado_em TEXT NOT NULL,
  nome TEXT NOT NULL, email TEXT NOT NULL, telefone TEXT,
  tipo TEXT NOT NULL, descricao TEXT NOT NULL,
  prioridade TEXT NOT NULL CHECK (prioridade IN ('alta','media','baixa')),
  prazo_resposta TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'nova' CHECK (status IN ('nova','em_atendimento','concluida','cancelada')),
  origem TEXT NOT NULL DEFAULT 'formulario',
  id_externo TEXT UNIQUE
)`);

const STATUS = ["nova", "em_atendimento", "concluida", "cancelada"];
const TIPOS = ["orcamento", "suporte", "manutencao", "reclamacao", "outro"];

function json(res, codigo, corpo) {
  res.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(corpo));
}
function autorizado(req) {
  return (req.headers.authorization || "") === `Bearer ${TOKEN}`;
}
async function lerCorpo(req) {
  let t = "";
  for await (const parte of req) { t += parte; if (t.length > 50_000) throw new Error("corpo grande demais"); }
  return t ? JSON.parse(t) : {};
}
function protocolo() {
  const dia = new Date().toLocaleDateString("sv-SE", { timeZone: process.env.TZ_NEGOCIO || "America/Sao_Paulo" }).replace(/-/g, "");
  const n = db.prepare("SELECT COUNT(*) AS n FROM solicitacoes WHERE protocolo LIKE ?").get(`SOL-${dia}-%`).n + 1;
  return `SOL-${dia}-${String(n).padStart(4, "0")}`;
}

// A API valida de novo, mesmo que o n8n já tenha validado: nunca confiar só na borda.
function validar(b) {
  const erros = [];
  if (!b.nome || String(b.nome).trim().length < 2) erros.push("nome");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.email || "")) erros.push("email");
  if (!TIPOS.includes(b.tipo)) erros.push("tipo");
  if (!b.descricao || String(b.descricao).trim().length < 10) erros.push("descricao");
  if (!["alta", "media", "baixa"].includes(b.prioridade)) erros.push("prioridade");
  if (!b.prazo_resposta) erros.push("prazo_resposta");
  return erros;
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok: true });

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/painel")) {
      const arq = url.pathname === "/" ? "index.html" : "painel.html";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(readFileSync(join(RAIZ, "formulario", arq)));
    }

    if (url.pathname.startsWith("/api/")) {
      if (!autorizado(req)) return json(res, 401, { erro: "nao_autorizado" });

      if (req.method === "POST" && url.pathname === "/api/solicitacoes") {
        const b = await lerCorpo(req);
        const erros = validar(b);
        if (erros.length) return json(res, 422, { erro: "dados_invalidos", campos: erros });
        // Idempotência: o n8n pode repetir o pedido (retry). O mesmo id_externo não duplica.
        if (b.id_externo) {
          const existente = db.prepare("SELECT * FROM solicitacoes WHERE id_externo = ?").get(b.id_externo);
          if (existente) return json(res, 200, { ...existente, duplicada: true });
        }
        const linha = {
          protocolo: protocolo(), criado_em: new Date().toISOString(),
          nome: String(b.nome).trim(), email: String(b.email).trim().toLowerCase(), telefone: b.telefone ? String(b.telefone) : null,
          tipo: b.tipo, descricao: String(b.descricao).trim(), prioridade: b.prioridade,
          prazo_resposta: b.prazo_resposta, origem: b.origem || "formulario", id_externo: b.id_externo || null,
        };
        const r = db.prepare(`INSERT INTO solicitacoes (protocolo, criado_em, nome, email, telefone, tipo, descricao, prioridade, prazo_resposta, origem, id_externo)
          VALUES (:protocolo, :criado_em, :nome, :email, :telefone, :tipo, :descricao, :prioridade, :prazo_resposta, :origem, :id_externo)`).run(linha);
        return json(res, 201, { id: Number(r.lastInsertRowid), ...linha, status: "nova" });
      }

      if (req.method === "GET" && url.pathname === "/api/solicitacoes") {
        const st = url.searchParams.get("status");
        const linhas = st
          ? db.prepare("SELECT * FROM solicitacoes WHERE status = ? ORDER BY id DESC").all(st)
          : db.prepare("SELECT * FROM solicitacoes ORDER BY id DESC").all();
        return json(res, 200, linhas);
      }

      const m = url.pathname.match(/^\/api\/solicitacoes\/(\d+)$/);
      if (req.method === "PATCH" && m) {
        const b = await lerCorpo(req);
        if (!STATUS.includes(b.status)) return json(res, 422, { erro: "status_invalido", aceitos: STATUS });
        const r = db.prepare("UPDATE solicitacoes SET status = ? WHERE id = ?").run(b.status, Number(m[1]));
        if (!r.changes) return json(res, 404, { erro: "nao_encontrada" });
        return json(res, 200, db.prepare("SELECT * FROM solicitacoes WHERE id = ?").get(Number(m[1])));
      }
    }
    json(res, 404, { erro: "rota_inexistente" });
  } catch (e) {
    if (e instanceof SyntaxError) return json(res, 400, { erro: "json_invalido" });
    console.error(e);
    json(res, 500, { erro: "erro_interno" });
  }
});

servidor.listen(PORTA, "127.0.0.1", () => console.log(`API em http://127.0.0.1:${PORTA}`));
