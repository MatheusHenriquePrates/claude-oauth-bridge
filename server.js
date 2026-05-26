#!/usr/bin/env node
// claude-oauth-bridge — HTTP server OpenAI-compatible that spawns `claude -p` with an OAuth token.
// Lets you consume Claude Pro/Max from any OpenAI-compat client (N8N, LangChain, etc.).

import http from "node:http";
import { spawn } from "node:child_process";

const PORT = parseInt(process.env.PORT || "4920", 10);
const BEARER_TOKEN = process.env.BEARER_TOKEN || "";
const CLAUDE_CODE_OAUTH_TOKEN = process.env.CLAUDE_CODE_OAUTH_TOKEN || "";
const DEFAULT_MODEL = process.env.DEFAULT_MODEL || "sonnet";
const TIMEOUT_MS = parseInt(process.env.TIMEOUT_MS || "120000", 10);
const CLAUDE_BIN = process.env.CLAUDE_BIN || "/usr/bin/claude";

if (!BEARER_TOKEN) { console.error("FATAL: BEARER_TOKEN missing"); process.exit(1); }
if (!CLAUDE_CODE_OAUTH_TOKEN) { console.error("FATAL: CLAUDE_CODE_OAUTH_TOKEN missing"); process.exit(1); }

function log(msg) { process.stdout.write(`[${new Date().toISOString()}] ${msg}\n`); }

function jsonReply(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", c => { body += c; if (body.length > 4 * 1024 * 1024) { req.destroy(); reject(new Error("payload too large")); } });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function authOk(req) {
  const h = req.headers["authorization"] || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m && m[1] === BEARER_TOKEN;
}

// Map OpenAI messages -> {systemPrompt, prompt}
// Concatena multi-turn em texto linear porque `claude -p` é single-shot.
function messagesToPrompt(messages) {
  const sys = [];
  const conv = [];
  for (const m of messages || []) {
    const content = typeof m.content === "string"
      ? m.content
      : Array.isArray(m.content) ? m.content.map(c => c.text || "").join("\n") : String(m.content || "");
    if (m.role === "system") sys.push(content);
    else if (m.role === "user") conv.push(`Human: ${content}`);
    else if (m.role === "assistant") conv.push(`Assistant: ${content}`);
    else if (m.role === "tool") conv.push(`Tool result: ${content}`);
  }
  // Última mensagem do user vira o prompt principal; histórico anterior vai no system.
  // Estratégia simples e robusta pro AI Agent do N8N que envia 1 user msg + system.
  return {
    systemPrompt: sys.join("\n\n").trim() || null,
    prompt: conv.join("\n\n").trim() || "(empty)"
  };
}

function callClaude({ prompt, systemPrompt, model }) {
  return new Promise((resolve) => {
    const args = ["-p", "--model", model || DEFAULT_MODEL, "--output-format", "json"];
    if (systemPrompt) args.push("--system-prompt", systemPrompt);

    const t0 = Date.now();
    const child = spawn(CLAUDE_BIN, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        CLAUDE_CODE_OAUTH_TOKEN,
        HOME: process.env.HOME || "/root",
        PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
      }
    });

    let out = "", err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      resolve({ ok: false, error: `timeout ${TIMEOUT_MS}ms`, durationMs: Date.now() - t0 });
    }, TIMEOUT_MS);

    child.stdout.on("data", d => out += d);
    child.stderr.on("data", d => err += d);
    child.on("close", code => {
      clearTimeout(timer);
      const durationMs = Date.now() - t0;
      if (code !== 0) return resolve({ ok: false, error: err.slice(-500) || `exit ${code}`, durationMs, exitCode: code });
      try {
        const env = JSON.parse(out);
        const text = typeof env.result === "string" ? env.result : out;
        const usage = env.usage || null;
        const sessionId = env.session_id || null;
        resolve({ ok: true, text, raw: env, usage, sessionId, durationMs });
      } catch (e) {
        resolve({ ok: true, text: out.trim(), durationMs });
      }
    });
    child.stdin.end(prompt);
  });
}

const server = http.createServer(async (req, res) => {
  // Health sem auth
  if (req.method === "GET" && req.url === "/health") {
    return jsonReply(res, 200, { ok: true, service: "claude-oauth-bridge", model: DEFAULT_MODEL, port: PORT });
  }

  // Tudo abaixo requer Bearer
  if (!authOk(req)) {
    return jsonReply(res, 401, { error: { message: "missing or invalid bearer", type: "auth_error" } });
  }

  // OpenAI-compat: GET /v1/models
  if (req.method === "GET" && (req.url === "/v1/models" || req.url === "/models")) {
    return jsonReply(res, 200, {
      object: "list",
      data: [
        { id: "claude-sonnet-4-5", object: "model", created: 0, owned_by: "anthropic" },
        { id: "claude-haiku-4-5", object: "model", created: 0, owned_by: "anthropic" },
        { id: "claude-opus-4-5", object: "model", created: 0, owned_by: "anthropic" }
      ]
    });
  }

  // OpenAI-compat: POST /v1/chat/completions
  if (req.method === "POST" && (req.url === "/v1/chat/completions" || req.url === "/chat/completions")) {
    let body;
    try { body = await readBody(req); }
    catch (e) { return jsonReply(res, 400, { error: { message: e.message, type: "invalid_request_error" } }); }

    let req_obj;
    try { req_obj = JSON.parse(body || "{}"); }
    catch (e) { return jsonReply(res, 400, { error: { message: "invalid JSON body", type: "invalid_request_error" } }); }

    const isStream = !!req_obj.stream;
    const { systemPrompt, prompt } = messagesToPrompt(req_obj.messages);
    const model = req_obj.model || DEFAULT_MODEL;
    log(`chat req model=${model} sys_len=${systemPrompt ? systemPrompt.length : 0} prompt_len=${prompt.length} stream=${isStream}`);

    const result = await callClaude({ prompt, systemPrompt, model });
    log(`chat resp ok=${result.ok} ms=${result.durationMs} chars=${(result.text || "").length}`);

    if (!result.ok) {
      if (isStream) {
        res.writeHead(502, { "Content-Type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ error: { message: result.error } })}\n\n`);
        return res.end();
      }
      return jsonReply(res, 502, { error: { message: result.error, type: "claude_error" } });
    }

    const completionId = "chatcmpl-" + Math.random().toString(36).slice(2, 12);
    const created = Math.floor(Date.now() / 1000);

    if (isStream) {
      // Pseudo-streaming: manda 1 chunk com tudo + chunk final com finish_reason
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive"
      });
      const chunkPayload = {
        id: completionId,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [{ index: 0, delta: { role: "assistant", content: result.text }, finish_reason: null }]
      };
      const finishPayload = {
        id: completionId,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }]
      };
      res.write(`data: ${JSON.stringify(chunkPayload)}\n\n`);
      res.write(`data: ${JSON.stringify(finishPayload)}\n\n`);
      res.write(`data: [DONE]\n\n`);
      return res.end();
    }

    return jsonReply(res, 200, {
      id: completionId,
      object: "chat.completion",
      created,
      model,
      choices: [{
        index: 0,
        message: { role: "assistant", content: result.text },
        finish_reason: "stop"
      }],
      usage: {
        prompt_tokens: result.usage?.input_tokens || 0,
        completion_tokens: result.usage?.output_tokens || 0,
        total_tokens: (result.usage?.input_tokens || 0) + (result.usage?.output_tokens || 0)
      },
      _bridge: { durationMs: result.durationMs, sessionId: result.sessionId }
    });
  }

  // Endpoint custom direto (alternativa simples sem OpenAI compat)
  if (req.method === "POST" && req.url === "/claude") {
    let body;
    try { body = await readBody(req); }
    catch (e) { return jsonReply(res, 400, { error: e.message }); }
    let payload;
    try { payload = JSON.parse(body || "{}"); }
    catch (e) { return jsonReply(res, 400, { error: "invalid JSON" }); }
    if (!payload.prompt) return jsonReply(res, 400, { error: "missing prompt" });

    log(`claude req prompt_len=${payload.prompt.length}`);
    const result = await callClaude({
      prompt: payload.prompt,
      systemPrompt: payload.system || null,
      model: payload.model || DEFAULT_MODEL
    });
    log(`claude resp ok=${result.ok} ms=${result.durationMs}`);
    return jsonReply(res, result.ok ? 200 : 502, result);
  }

  return jsonReply(res, 404, { error: { message: "not found", type: "not_found" } });
});

server.listen(PORT, "0.0.0.0", () => {
  log(`claude-oauth-bridge listening 0.0.0.0:${PORT} model=${DEFAULT_MODEL} bin=${CLAUDE_BIN}`);
});
