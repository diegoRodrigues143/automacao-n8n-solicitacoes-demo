# Central de Solicitações: automação com n8n (demonstração)

> **Projeto demonstrativo de portfólio.** Empresa fictícia ("Clima Norte"), nenhum cliente real e nenhum dado real.
> Não é um trabalho feito para cliente.
>
> **Sem demonstração online:** o projeto depende do n8n, de uma API com banco e de uma caixa de e-mail de teste
> rodando juntos, o que não cabe numa hospedagem como a Vercel. Veja as capturas abaixo e rode localmente.

![Formulário enviado](docs/capturas/01-formulario-sucesso.jpg)

| | |
|---|---|
| ![Validação](docs/capturas/02-formulario-validacao.jpg) | ![Painel da equipe](docs/capturas/03-painel-equipe.jpg) |

E-mails de aviso e confirmação: [docs/capturas/04-emails-confirmacao.jpg](docs/capturas/04-emails-confirmacao.jpg)

## Problema que resolve

Pequena empresa de serviços recebe pedidos por formulário, e-mail e telefone. Os pedidos se perdem, ninguém sabe o que é urgente, e o cliente não recebe confirmação.

## O que a automação faz

```
Formulário do site ──► n8n (webhook)
                        ├─ valida e normaliza os dados ──► inválido: responde 422 com os campos errados
                        ├─ classifica a prioridade (alta/média/baixa) e o prazo de resposta (4 h / 24 h / 72 h)
                        ├─ registra na API (banco SQLite) com protocolo SOL-AAAAMMDD-NNNN
                        │     └─ 3 tentativas com 2 s de intervalo; não duplica (chave de idempotência)
                        ├─ avisa a equipe por e-mail ([ALTA] no assunto)
                        ├─ confirma ao cliente por e-mail com o protocolo e o prazo
                        └─ responde ao formulário com o protocolo (201)

Falhas tratadas:
  • servidor de e-mail fora do ar  → o pedido é registrado mesmo assim (201)
  • API/banco fora do ar           → após 3 tentativas, a equipe recebe os dados completos por e-mail para registro manual
                                     e o cliente recebe uma resposta 202 honesta ("vamos registrar manualmente")
  • API e e-mail fora do ar        → o fluxo falha e o "error workflow" é acionado (alerta ao responsável técnico)
```

A equipe acompanha e muda o status no painel (`/painel`, protegido por token).

## Peças

| Peça | Arquivo | Tecnologia |
|---|---|---|
| Formulário público | `formulario/index.html` | HTML/CSS/JS puro, responsivo, mensagens por campo |
| Painel da equipe | `formulario/painel.html` | lista, filtro por status, troca de status |
| API + banco | `api/servidor.mjs` | Node (sem dependências) + `node:sqlite`; token Bearer; revalida os dados |
| Fluxo principal | `n8n/central-solicitacoes.json` | n8n 2.50 |
| Fluxo de alerta | `n8n/alerta-falhas.json` | n8n Error Trigger |
| Testes da API | `testes/api.test.mjs` | `node:test` (7 testes) |
| Teste ponta a ponta | `testes/fluxo.e2e.mjs` | 7 cenários, incluindo falhas simuladas |
| Inicialização | `iniciar.mjs` | sobe API, MailDev (caixa de e-mail de teste) e n8n |

## Rodar

Pré-requisitos: Node 24 ou mais novo, e uma pasta de ferramentas com o n8n 2.50 e o MailDev 3 instalados
(`npm install n8n@2.50 maildev@3`), indicada em `FERRAMENTAS` (a pasta `node_modules` dela). Se o Node do sistema for
26+, aponte `NODE_N8N` para um executável do Node 24 (o n8n ainda não instala no 26).

```powershell
copy .env.example .env        # e troque o API_TOKEN por um valor aleatório
node iniciar.mjs --importar   # 1ª vez: importa credenciais e fluxos e publica os dois
node iniciar.mjs              # sobe tudo
```

- Formulário: http://127.0.0.1:4100 · Painel: http://127.0.0.1:4100/painel (token em `.env`)
- E-mails recebidos: http://127.0.0.1:1080 · n8n: http://localhost:5678 (na 1ª visita o n8n pede para criar a conta local de administrador)

Testes:

```powershell
node --test testes/                # API (sobe uma instância isolada)
node iniciar.mjs --so-n8n          # em outro terminal
node testes/fluxo.e2e.mjs          # ponta a ponta; ele mesmo liga e desliga API e e-mail
```

## Para um cliente real, troca-se

- MailDev → SMTP real (Gmail/Workspace, Brevo, SES) ou WhatsApp Business API.
- API local → a do cliente, um CRM (HubSpot, Pipedrive) ou Google Sheets.
- n8n local → n8n Cloud ou VPS do cliente (com HTTPS e domínio).
- Classificação por palavras-chave → pode virar classificação por IA (custo por pedido).

## Limitações conhecidas

- Prioridade por palavras-chave: simples e previsível, mas erra frases fora do padrão.
- O assunto do e-mail usa "MEDIA" sem acento; a saudação usa o primeiro nome (fica estranho com nome de empresa).
- O painel é funcional, não um produto de gestão (sem login de usuários, só token).
- O n8n precisa do Node 24: no Node 26 um módulo nativo opcional (Kafka) não instala.
