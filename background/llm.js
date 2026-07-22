// BYOK LLM client: talks to any OpenAI-compatible /chat/completions endpoint.
// Supports native tool calling and a JSON-action fallback for models without it.

function apiBase(cfg) {
  return String(cfg.baseUrl || '').replace(/\/+$/, '');
}

function headers(cfg) {
  const h = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) h.Authorization = `Bearer ${cfg.apiKey}`;
  return h;
}

/**
 * One chat completion round.
 * @returns {{content: string, toolCalls: Array<{id:string,name:string,args:object}>, raw: object}}
 */
export async function chatCompletion(cfg, messages, tools, signal) {
  const body = {
    model: cfg.model,
    messages,
    temperature: cfg.temperature ?? 0.3,
    max_tokens: cfg.maxTokens ?? 2048,
    stream: false,
  };
  if (cfg.nativeTools && tools && tools.length) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }

  const res = await fetch(`${apiBase(cfg)}/chat/completions`, {
    method: 'POST',
    headers: headers(cfg),
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 500); } catch (e) { /* ignore */ }
    throw new Error(`LLM request failed (${res.status} ${res.statusText}): ${detail}`);
  }

  const data = await res.json();
  const choice = data.choices && data.choices[0];
  if (!choice || !choice.message) {
    throw new Error(`LLM returned no choices: ${JSON.stringify(data).slice(0, 300)}`);
  }
  const msg = choice.message;

  const toolCalls = (msg.tool_calls || []).map((tc) => ({
    id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
    name: tc.function?.name,
    args: safeParseJson(tc.function?.arguments) ?? {},
  }));

  return { content: msg.content || '', toolCalls, raw: msg };
}

/** GET /models — used by the settings UI to populate the model picker. */
export async function listModels(cfg, signal) {
  const res = await fetch(`${apiBase(cfg)}/models`, { headers: headers(cfg), signal });
  if (!res.ok) throw new Error(`GET /models failed (${res.status} ${res.statusText})`);
  const data = await res.json();
  const items = Array.isArray(data) ? data : data.data || data.models || [];
  return items.map((m) => (typeof m === 'string' ? m : m.id || m.name)).filter(Boolean).sort();
}

export function safeParseJson(text) {
  if (text == null) return null;
  if (typeof text === 'object') return text;
  try { return JSON.parse(text); } catch (e) { /* fall through */ }
  const extracted = extractFirstJsonObject(String(text));
  if (extracted) {
    try { return JSON.parse(extracted); } catch (e) { return null; }
  }
  return null;
}

/**
 * Parse a JSON-mode action reply: {"thought": "...", "action": {"name": "...", "args": {...}}}
 * Tolerates markdown fences, <think> blocks, and surrounding prose.
 */
export function parseJsonAction(content) {
  let text = String(content || '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/```(?:json)?/g, '')
    .trim();
  const objText = extractFirstJsonObject(text);
  if (!objText) return { thought: text, action: null };
  let obj;
  try { obj = JSON.parse(objText); } catch (e) { return { thought: text, action: null }; }

  // Accept a few common shapes: {action:{name,args}}, {name,args}, {tool,arguments}
  let action = obj.action || null;
  if (!action && (obj.name || obj.tool)) {
    action = { name: obj.name || obj.tool, args: obj.args || obj.arguments || obj.parameters || {} };
  }
  if (action && !action.name && (action.tool || action.tool_name)) {
    action = { name: action.tool || action.tool_name, args: action.args || action.arguments || {} };
  }
  if (action) action.args = action.args || action.arguments || {};
  return { thought: obj.thought || obj.reasoning || '', action };
}

/** Scan for the first balanced top-level {...} block, respecting strings. */
export function extractFirstJsonObject(text) {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escape) { escape = false; continue; }
    if (ch === '\\' && inString) { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}
