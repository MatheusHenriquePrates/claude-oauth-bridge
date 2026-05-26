# claude-oauth-bridge

Tiny HTTP server that exposes your **Claude Pro/Max** subscription as an
**OpenAI-compatible** endpoint, by spawning the [Claude Code CLI](https://docs.anthropic.com/claude/docs/claude-code)
under the hood with your OAuth token.

Drop-in for clients that already speak OpenAI: N8N's OpenAI nodes, LangChain
`ChatOpenAI`, LibreChat, Open WebUI, custom scripts — anything that posts to
`/v1/chat/completions` with a `Bearer` token.

- ~230 lines of Node, **zero dependencies**, single file
- `systemd`-ready (unit file included)
- Pseudo-streaming support (SSE single-chunk)
- Per-request `claude -p` subprocess, isolated env

## Why it exists

Anthropic's API charges per token. Claude Pro/Max subscriptions are flat-rate
but only expose the model through the official apps and the `claude` CLI —
not as an HTTPS API. This bridge closes that gap for personal/internal use
by spawning the CLI process per request and translating the I/O to the
OpenAI chat-completions schema.

> Use it for your own subscription. Sharing your OAuth token violates
> Anthropic's terms. Read your plan before publishing this in front of others.

## Quick start

```bash
git clone https://github.com/<you>/claude-oauth-bridge.git
cd claude-oauth-bridge

# 1. Install the Claude Code CLI and log in once
#    https://docs.anthropic.com/claude/docs/claude-code
claude auth

# 2. Configure
cp .env.example .env
# edit .env: set BEARER_TOKEN (any random string), CLAUDE_CODE_OAUTH_TOKEN
# (sk-ant-oat01-...), and CLAUDE_BIN if `claude` isn't in /usr/local/bin

# 3. Run
node server.js
# → claude-oauth-bridge listening 0.0.0.0:4920 model=sonnet bin=/usr/local/bin/claude
```

## Usage

### From curl

```bash
curl -sS http://localhost:4920/v1/chat/completions \
  -H "Authorization: Bearer $BEARER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "sonnet",
    "messages": [
      {"role": "system", "content": "Reply in one short sentence."},
      {"role": "user",   "content": "What is the capital of Brazil?"}
    ]
  }'
```

Response (truncated):

```json
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "model": "sonnet",
  "choices": [{
    "index": 0,
    "message": {"role": "assistant", "content": "Brasília."},
    "finish_reason": "stop"
  }],
  "usage": {"prompt_tokens": 3, "completion_tokens": 6, "total_tokens": 9},
  "_bridge": {"durationMs": 2819, "sessionId": "..."}
}
```

### From N8N

Use the built-in **OpenAI Chat Model** node (or any `lmChatOpenAi`-compatible
node) and point it at:

- **Base URL:** `http://<bridge-host>:4920/v1`
- **API key:** your `BEARER_TOKEN`
- **Model:** `sonnet`, `haiku`, or `opus`

It also works with the langchain HTTP Request node calling
`/v1/chat/completions` directly.

### From a LangChain app

```python
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    base_url="http://localhost:4920/v1",
    api_key="your-BEARER_TOKEN",
    model="sonnet",
)
print(llm.invoke("say hi"))
```

## Endpoints

| Method | Path                       | Auth   | Notes                                          |
|--------|----------------------------|--------|------------------------------------------------|
| GET    | `/health`                  | none   | `{ok, service, model, port}`                   |
| GET    | `/v1/models`               | Bearer | Returns a small static list of Claude models   |
| POST   | `/v1/chat/completions`     | Bearer | OpenAI-compat. Supports `stream: true` (pseudo) |
| POST   | `/claude`                  | Bearer | Simpler shape: `{ prompt, system?, model? }`   |

Aliases `/models` and `/chat/completions` (without `/v1`) are also accepted.

## How it works

```
   client (OpenAI-compat)
        │ POST /v1/chat/completions
        │ Authorization: Bearer <BEARER_TOKEN>
        ▼
   ┌────────────────────────────────────┐
   │ claude-oauth-bridge (node http)    │
   │ 1. Validates Bearer                │
   │ 2. messages[] → linearized prompt  │
   │    (system → systemPrompt,         │
   │     user/assistant turns → text)   │
   │ 3. spawn `claude -p --model X      │
   │           --system-prompt …        │
   │           --output-format json`    │
   │    env: CLAUDE_CODE_OAUTH_TOKEN    │
   │ 4. Parse JSON, return OpenAI shape │
   └────────────────────────────────────┘
        │ stdin / stdout
        ▼
   `claude` CLI (Pro/Max OAuth)
        │ HTTPS
        ▼
   api.anthropic.com
```

Multi-turn handling is intentionally simple: the assistant/user turns are
flattened into a single text prompt because `claude -p` is single-shot.
Works well for the typical N8N "one user message + system prompt" pattern;
extend `messagesToPrompt` if you need richer behavior.

## Configuration

All config via env vars (see [.env.example](.env.example)):

| Variable | Default | Required | Notes |
|---|---|---|---|
| `PORT` | `4920` | no | Bind port |
| `BEARER_TOKEN` | — | **yes** | Static token clients must send |
| `CLAUDE_CODE_OAUTH_TOKEN` | — | **yes** | Claude Pro/Max OAuth token (`sk-ant-oat01-...`) |
| `DEFAULT_MODEL` | `sonnet` | no | Used when the request omits `model` |
| `TIMEOUT_MS` | `120000` | no | Per-request subprocess timeout |
| `CLAUDE_BIN` | `/usr/local/bin/claude` | no | Path to the `claude` CLI |

## Deploy as a systemd service

A reference unit is included in [`claude-oauth-bridge.service`](claude-oauth-bridge.service).
Adjust `WorkingDirectory`, `EnvironmentFile`, `ExecStart`, log paths, and
`User=` (the default `root` exists so the CLI sees the OAuth session in `/root/.claude/`;
on a hardened host, run as a dedicated user that owns the CLI's config dir).

```bash
sudo cp claude-oauth-bridge.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now claude-oauth-bridge
sudo journalctl -u claude-oauth-bridge -f
```

## Limitations

- **Pseudo-streaming only.** The bridge waits for the CLI to finish, then
  emits a single SSE chunk + finish. Latency is full-response, not first-token.
- **No image/tool support** in the OpenAI-compat layer. Pure text in/out.
- **Single-shot context.** Multi-turn is linearized; ephemeral CLI sessions
  per request. No conversation memory across calls.
- **Per-request subprocess.** Each call spawns a new `claude` process —
  fine for low-RPS automation, not a hot path for chatbots.
- **One token per process.** The OAuth token is shared by every request;
  no per-user isolation. Put it behind a private network or VPN.

## Security notes

- The bridge has no rate limiting and no request logging of payloads.
  Front it with a reverse proxy if you expose it beyond `127.0.0.1`.
- The `BEARER_TOKEN` is compared with strict equality (no constant-time
  compare). The threat model assumes the bridge sits on a private network.
- The Claude OAuth token can act on behalf of your Claude account —
  treat it like any long-lived credential.

## License

MIT — see [LICENSE](LICENSE).
