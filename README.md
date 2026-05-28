<p align="center">
  <a href="#-portugu%C3%AAs"><img src="https://img.shields.io/badge/-PT--BR-39d353?style=for-the-badge&labelColor=0d1117" alt="PT-BR"/></a>
  &nbsp;
  <a href="#-english"><img src="https://img.shields.io/badge/-EN-58a6ff?style=for-the-badge&labelColor=0d1117" alt="EN"/></a>
</p>

<p align="center">
  <img src="https://capsule-render.vercel.app/api?type=slice&color=0:0d1117,100:39d353&height=180&section=header&text=claude-oauth-bridge&fontSize=34&fontColor=ffffff&animation=fadeIn&fontAlignY=42&desc=Claude%20Pro%2FMax%20como%20endpoint%20OpenAI-compat&descAlignY=68&descSize=14" width="100%" />
</p>

<p align="center">
  <img src="https://readme-typing-svg.demolab.com/?lines=%24+matheus%40devops%3A~%24+claude-oauth-bridge;%24+spawn+do+CLI+claude+por+request;%24+%2Fv1%2Fchat%2Fcompletions+%E2%86%92+sua+Pro%2FMax;%24+%7E230+linhas+de+Node%2C+zero+dep&font=Fira%20Code&size=18&pause=1200&color=39D353&center=true&vCenter=true&width=720&height=45" />
</p>

<a id="-português"></a>

## PT-BR

```bash
matheus@devops:~$ cat sobre.txt
```

Servidor HTTP pequeno que expõe sua assinatura **Claude Pro/Max** como endpoint **OpenAI-compatível**, spawnando o [Claude Code CLI](https://docs.anthropic.com/claude/docs/claude-code) por baixo com seu token OAuth.

Drop-in pra clients que já falam OpenAI: nodes OpenAI do N8N, `ChatOpenAI` do LangChain, LibreChat, Open WebUI, scripts próprios — qualquer coisa que faça POST em `/v1/chat/completions` com Bearer token.

- ~230 linhas de Node, **zero dependências**, arquivo único
- `systemd`-ready (unit file incluso)
- Suporte a pseudo-streaming (SSE single-chunk)
- Subprocess `claude -p` por request, env isolada

> Use pra sua própria assinatura. Compartilhar seu OAuth token viola os termos da Anthropic. Lê seu plano antes de publicar isso na frente dos outros.

```bash
matheus@devops:~$ ls stack/
```

![Node.js](https://img.shields.io/badge/-Node.js-0d1117?style=for-the-badge&logo=node.js&logoColor=39d353) ![Claude](https://img.shields.io/badge/-Claude-0d1117?style=for-the-badge&logo=anthropic&logoColor=39d353) ![OpenAI](https://img.shields.io/badge/-OpenAI--compat-0d1117?style=for-the-badge&logo=openai&logoColor=39d353) ![n8n](https://img.shields.io/badge/-n8n-0d1117?style=for-the-badge&logo=n8n&logoColor=39d353) ![LangChain](https://img.shields.io/badge/-LangChain-0d1117?style=for-the-badge&logo=langchain&logoColor=39d353) ![systemd](https://img.shields.io/badge/-systemd-0d1117?style=for-the-badge&logo=systemd&logoColor=39d353)

```bash
matheus@devops:~$ ./quick-start.sh
```

```bash
git clone https://github.com/MatheusHenriquePrates/claude-oauth-bridge.git
cd claude-oauth-bridge

# 1. Instala o Claude Code CLI e loga uma vez
claude auth

# 2. Configura
cp .env.example .env
# edita .env: BEARER_TOKEN (string random), CLAUDE_CODE_OAUTH_TOKEN
# (sk-ant-oat01-...), e CLAUDE_BIN se o claude não tiver em /usr/local/bin

# 3. Roda
node server.js
# → claude-oauth-bridge listening 0.0.0.0:4920 model=sonnet bin=/usr/local/bin/claude
```

```bash
matheus@devops:~$ cat usage.txt
```

### Via curl

```bash
curl -sS http://localhost:4920/v1/chat/completions \
  -H "Authorization: Bearer \$BEARER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "sonnet",
    "messages": [
      {"role": "system", "content": "Reply in one short sentence."},
      {"role": "user", "content": "What is the capital of Brazil?"}
    ]
  }'
```

### Via N8N

Usa o node **OpenAI Chat Model** built-in (ou qualquer node `lmChatOpenAi`-compat) e aponta pra:

- **Base URL:** `http://<bridge-host>:4920/v1`
- **API key:** seu `BEARER_TOKEN`
- **Model:** `sonnet`, `haiku`, ou `opus`

### Via app LangChain

```python
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    base_url="http://localhost:4920/v1",
    api_key="your-BEARER_TOKEN",
    model="sonnet",
)
print(llm.invoke("say hi"))
```

```bash
matheus@devops:~$ ls endpoints/
```

| Método | Path | Auth | Notas |
|---|---|---|---|
| GET | `/health` | nenhuma | `{ok, service, model, port}` |
| GET | `/v1/models` | Bearer | Lista estática pequena de models Claude |
| POST | `/v1/chat/completions` | Bearer | OpenAI-compat. Suporta `stream: true` (pseudo) |
| POST | `/claude` | Bearer | Shape mais simples: `{ prompt, system?, model? }` |

Aliases `/models` e `/chat/completions` (sem `/v1`) também são aceitos.

```bash
matheus@devops:~$ cat arquitetura.txt
```

```
client (OpenAI-compat)
   │ POST /v1/chat/completions
   │ Authorization: Bearer <BEARER_TOKEN>
   ▼
┌────────────────────────────────────┐
│  claude-oauth-bridge (node http)   │
│  1. Valida Bearer                  │
│  2. messages[] → prompt linear     │
│     (system → systemPrompt,        │
│     turnos user/assistant → texto) │
│  3. spawn  claude -p --model X     │
│            --system-prompt …       │
│            --output-format json    │
│     env: CLAUDE_CODE_OAUTH_TOKEN   │
│  4. Parseia JSON, retorna OpenAI   │
└────────────────────────────────────┘
   │ stdin / stdout
   ▼
   claude CLI (Pro/Max OAuth)
   │ HTTPS
   ▼
   api.anthropic.com
```

Multi-turn é intencionalmente simples: turnos assistant/user são flattenados num único prompt de texto porque `claude -p` é single-shot. Funciona bem pro padrão típico do N8N "uma mensagem user + system prompt"; estende `messagesToPrompt` se precisa de mais.

```bash
matheus@devops:~$ cat config.env
```

| Variável | Default | Obrigatória | Notas |
|---|---|---|---|
| `PORT` | `4920` | não | Porta de bind |
| `BEARER_TOKEN` | — | **sim** | Token estático que os clients precisam mandar |
| `CLAUDE_CODE_OAUTH_TOKEN` | — | **sim** | Token OAuth do Claude Pro/Max (`sk-ant-oat01-...`) |
| `DEFAULT_MODEL` | `sonnet` | não | Usado quando a request omite `model` |
| `TIMEOUT_MS` | `120000` | não | Timeout do subprocess por request |
| `CLAUDE_BIN` | `/usr/local/bin/claude` | não | Path do CLI `claude` |

```bash
matheus@devops:~$ ./deploy-systemd.sh
```

Unit de referência em [`claude-oauth-bridge.service`](claude-oauth-bridge.service). Ajusta `WorkingDirectory`, `EnvironmentFile`, `ExecStart`, paths de log, e `User=`.

```bash
sudo cp claude-oauth-bridge.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now claude-oauth-bridge
sudo journalctl -u claude-oauth-bridge -f
```

```bash
matheus@devops:~$ cat limitacoes.txt
```

- **Só pseudo-streaming.** A bridge espera o CLI terminar e emite um único chunk SSE + finish. Latência é de resposta completa, não primeiro token.
- **Sem suporte a image/tool** na camada OpenAI-compat. Só texto in/out.
- **Contexto single-shot.** Multi-turn é linearizado; sessões CLI efêmeras por request. Sem memória de conversa entre calls.
- **Subprocess por request.** Cada call spawna um processo `claude` novo — ok pra automação de baixo RPS, não pra hot path de chatbot.
- **Um token por processo.** Token OAuth é compartilhado entre todas as requests; sem isolamento por user. Põe atrás de rede privada ou VPN.

```bash
matheus@devops:~$ cat seguranca.txt
```

- A bridge não tem rate limit nem logging de payload. Põe reverse proxy na frente se expõe além de `127.0.0.1`.
- O `BEARER_TOKEN` é comparado com igualdade estrita (não constant-time). Threat model assume rede privada.
- O token OAuth do Claude age em nome da sua conta Claude — trata como credencial long-lived.

```bash
matheus@devops:~$ cat LICENSE
```

MIT — veja [LICENSE](LICENSE).

```bash
matheus@devops:~$ contact
```

[![LinkedIn](https://img.shields.io/badge/-LinkedIn-0d1117?style=for-the-badge&logo=linkedin&logoColor=39d353)](https://www.linkedin.com/in/matheus-henrique-prates-586328234/)
[![Email](https://img.shields.io/badge/-Email-0d1117?style=for-the-badge&logo=gmail&logoColor=39d353)](mailto:mathues12398henrique@gmail.com)

```bash
matheus@devops:~$ _
```

---

<a id="-english"></a>

## EN

```bash
matheus@devops:~$ cat about.txt
```

Tiny HTTP server that exposes your **Claude Pro/Max** subscription as an **OpenAI-compatible** endpoint, by spawning the [Claude Code CLI](https://docs.anthropic.com/claude/docs/claude-code) under the hood with your OAuth token.

Drop-in for clients that already speak OpenAI: N8N's OpenAI nodes, LangChain `ChatOpenAI`, LibreChat, Open WebUI, custom scripts — anything that posts to `/v1/chat/completions` with a `Bearer` token.

- ~230 lines of Node, **zero dependencies**, single file
- `systemd`-ready (unit file included)
- Pseudo-streaming support (SSE single-chunk)
- Per-request `claude -p` subprocess, isolated env

> Use it for your own subscription. Sharing your OAuth token violates Anthropic's terms. Read your plan before publishing this in front of others.

```bash
matheus@devops:~$ ls stack/
```

![Node.js](https://img.shields.io/badge/-Node.js-0d1117?style=for-the-badge&logo=node.js&logoColor=39d353) ![Claude](https://img.shields.io/badge/-Claude-0d1117?style=for-the-badge&logo=anthropic&logoColor=39d353) ![OpenAI](https://img.shields.io/badge/-OpenAI--compat-0d1117?style=for-the-badge&logo=openai&logoColor=39d353) ![n8n](https://img.shields.io/badge/-n8n-0d1117?style=for-the-badge&logo=n8n&logoColor=39d353) ![LangChain](https://img.shields.io/badge/-LangChain-0d1117?style=for-the-badge&logo=langchain&logoColor=39d353) ![systemd](https://img.shields.io/badge/-systemd-0d1117?style=for-the-badge&logo=systemd&logoColor=39d353)

```bash
matheus@devops:~$ ./quick-start.sh
```

```bash
git clone https://github.com/MatheusHenriquePrates/claude-oauth-bridge.git
cd claude-oauth-bridge

claude auth
cp .env.example .env
# edit .env

node server.js
```

```bash
matheus@devops:~$ cat usage.txt
```

### curl

```bash
curl -sS http://localhost:4920/v1/chat/completions \
  -H "Authorization: Bearer \$BEARER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "sonnet",
    "messages": [
      {"role": "system", "content": "Reply in one short sentence."},
      {"role": "user", "content": "What is the capital of Brazil?"}
    ]
  }'
```

### N8N

Use the built-in **OpenAI Chat Model** node, point it at `http://<bridge-host>:4920/v1`, use `BEARER_TOKEN` as API key, `sonnet`/`haiku`/`opus` as model.

### LangChain

```python
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    base_url="http://localhost:4920/v1",
    api_key="your-BEARER_TOKEN",
    model="sonnet",
)
print(llm.invoke("say hi"))
```

```bash
matheus@devops:~$ ls endpoints/
```

| Method | Path | Auth | Notes |
|--------|----------------------------|--------|------------------------------------------------|
| GET    | `/health`                  | none   | `{ok, service, model, port}`                   |
| GET    | `/v1/models`               | Bearer | Returns a small static list of Claude models   |
| POST   | `/v1/chat/completions`     | Bearer | OpenAI-compat. Supports `stream: true` (pseudo)|
| POST   | `/claude`                  | Bearer | Simpler shape: `{ prompt, system?, model? }`   |

```bash
matheus@devops:~$ cat config.env
```

| Variable | Default | Required | Notes |
|---|---|---|---|
| `PORT` | `4920` | no | Bind port |
| `BEARER_TOKEN` | — | **yes** | Static token clients must send |
| `CLAUDE_CODE_OAUTH_TOKEN` | — | **yes** | Claude Pro/Max OAuth token (`sk-ant-oat01-...`) |
| `DEFAULT_MODEL` | `sonnet` | no | Used when the request omits `model` |
| `TIMEOUT_MS` | `120000` | no | Per-request subprocess timeout |
| `CLAUDE_BIN` | `/usr/local/bin/claude` | no | Path to the `claude` CLI |

```bash
matheus@devops:~$ cat limitations.txt
```

- **Pseudo-streaming only.** The bridge waits for the CLI to finish, then emits a single SSE chunk + finish. Latency is full-response, not first-token.
- **No image/tool support** in the OpenAI-compat layer. Pure text in/out.
- **Single-shot context.** Multi-turn is linearized; ephemeral CLI sessions per request. No conversation memory across calls.
- **Per-request subprocess.** Each call spawns a new `claude` process — fine for low-RPS automation, not a hot path for chatbots.
- **One token per process.** The OAuth token is shared by every request; no per-user isolation. Put it behind a private network or VPN.

```bash
matheus@devops:~$ cat security.txt
```

- The bridge has no rate limiting and no request logging of payloads. Front it with a reverse proxy if you expose it beyond `127.0.0.1`.
- The `BEARER_TOKEN` is compared with strict equality (no constant-time compare). The threat model assumes the bridge sits on a private network.
- The Claude OAuth token can act on behalf of your Claude account — treat it like any long-lived credential.

```bash
matheus@devops:~$ cat LICENSE
```

MIT — see [LICENSE](LICENSE).

```bash
matheus@devops:~$ contact
```

[![LinkedIn](https://img.shields.io/badge/-LinkedIn-0d1117?style=for-the-badge&logo=linkedin&logoColor=39d353)](https://www.linkedin.com/in/matheus-henrique-prates-586328234/) [![Email](https://img.shields.io/badge/-Email-0d1117?style=for-the-badge&logo=gmail&logoColor=39d353)](mailto:mathues12398henrique@gmail.com)

```bash
matheus@devops:~$ _
```

<p align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&color=0:39d353,100:0d1117&height=120&section=footer" width="100%" />
</p>
