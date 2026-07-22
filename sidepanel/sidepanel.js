// Vallar Browser Agent — side panel UI.

'use strict';

const PRESETS = {
  ollama: {
    baseUrl: 'http://localhost:11434/v1',
    note: 'Local models via Ollama. Start it with: OLLAMA_ORIGINS="chrome-extension://*" ollama serve — otherwise Ollama rejects extension requests (403). No API key needed.',
  },
  lmstudio: {
    baseUrl: 'http://localhost:1234/v1',
    note: 'Start the LM Studio local server (Developer tab → Start Server) and enable CORS in its server settings. No API key needed.',
  },
  vllm: {
    baseUrl: 'http://localhost:8000/v1',
    note: 'vLLM OpenAI-compatible server: vllm serve <model> --enable-auto-tool-choice --tool-call-parser hermes (tool flags recommended for native tool calling).',
  },
  llamacpp: {
    baseUrl: 'http://localhost:8080/v1',
    note: 'llama.cpp server: llama-server -m model.gguf --jinja (--jinja enables tool calling on supported chat templates). No API key needed.',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    note: 'Hundreds of models incl. free FOSS ones. Get a key at openrouter.ai/keys. Good picks: qwen/qwen3-32b, meta-llama/llama-3.3-70b-instruct, z-ai/glm-4.5.',
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    note: 'Very fast open-model inference. Key at console.groq.com. Try llama-3.3-70b-versatile.',
  },
  together: {
    baseUrl: 'https://api.together.xyz/v1',
    note: 'Open models as a service. Key at api.together.ai. Try Qwen/Qwen2.5-72B-Instruct-Turbo.',
  },
  custom: {
    baseUrl: '',
    note: 'Any OpenAI-compatible /chat/completions endpoint (LiteLLM proxy, text-generation-webui, KoboldCpp, your own gateway…).',
  },
};

const DEFAULTS = {
  provider: 'ollama', baseUrl: PRESETS.ollama.baseUrl, apiKey: '', model: '',
  nativeTools: true, vision: false, trustedInput: false, confirmSensitive: true,
  maxSteps: 40, temperature: 0.3, maxTokens: 2048, textLimit: 6000,
  allowedSites: [], blockedSites: [],
};

const $ = (id) => document.getElementById(id);
const chat = $('chat');
const input = $('input');
const sendBtn = $('sendBtn');
const stopBtn = $('stopBtn');
const statusPill = $('statusPill');

let port = null;
let uiState = 'idle';
let running = false;
let waitingAsk = false;

// ---------------------------------------------------------------------------
// Port lifecycle (service worker can restart; reconnect transparently)

function connect() {
  port = chrome.runtime.connect({ name: 'vallar-ui' });
  port.onMessage.addListener(onBgMessage);
  port.onDisconnect.addListener(() => {
    port = null;
    setTimeout(connect, 400);
  });
  port.postMessage({ type: 'get_state' });
}

function send(msg) {
  if (!port) connect();
  try { port.postMessage(msg); } catch (e) { connect(); port.postMessage(msg); }
}

// ---------------------------------------------------------------------------
// Rendering

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function append(node) {
  const welcome = chat.querySelector('.welcome');
  if (welcome) welcome.remove();
  chat.appendChild(node);
  chat.scrollTop = chat.scrollHeight;
}

function renderEntry(entry) {
  switch (entry.kind) {
    case 'user':
      append(el('div', 'msg user', entry.text));
      break;
    case 'assistant':
      append(el('div', 'msg assistant', entry.text));
      waitingAsk = false;
      break;
    case 'thought':
      append(el('div', 'msg thought', entry.text));
      break;
    case 'system':
      append(el('div', 'msg system', entry.text));
      break;
    case 'error':
      append(el('div', 'msg error', entry.message));
      break;
    case 'tool': {
      const row = el('div', 'tool-row');
      const argStr = Object.entries(entry.args || {})
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ');
      row.append('⚡ ');
      const code = el('code', null, `${entry.name}(${argStr.slice(0, 200)})`);
      row.appendChild(code);
      append(row);
      break;
    }
    case 'result': {
      const row = el('div', 'tool-row');
      const details = document.createElement('details');
      details.appendChild(el('summary', null, `↳ ${entry.name} result`));
      const pre = el('pre', null, entry.text);
      details.appendChild(pre);
      row.appendChild(details);
      append(row);
      break;
    }
    case 'screenshot': {
      const wrap = el('div', 'shot');
      const img = document.createElement('img');
      img.src = entry.dataUrl;
      wrap.appendChild(img);
      append(wrap);
      break;
    }
    case 'done': {
      const card = el('div', 'msg done' + (entry.success ? '' : ' failed'));
      card.appendChild(el('div', 'done-title', entry.success ? '✓ Task complete' : '⚠ Task not completed'));
      card.appendChild(el('div', null, entry.summary));
      append(card);
      break;
    }
    case 'ask': {
      const card = el('div', 'msg assistant', entry.question);
      append(card);
      waitingAsk = true;
      input.placeholder = 'The agent asked you a question — reply here…';
      input.focus();
      break;
    }
    case 'confirm':
      renderConfirm(entry);
      break;
  }
}

function renderConfirm(entry) {
  const card = el('div', 'confirm-card');
  card.dataset.confirmId = entry.id;
  const isSite = entry.confirmType === 'site';
  card.appendChild(el('div', 'confirm-title', isSite ? `Allow agent to act on ${entry.host}?` : 'Confirm sensitive action'));
  card.appendChild(el('div', null, entry.description || ''));
  const buttons = el('div', 'buttons');

  const mkBtn = (label, decision, cls) => {
    const b = el('button', cls, label);
    b.addEventListener('click', () => {
      send({ type: 'confirm_response', id: entry.id, decision });
      resolveConfirmCard(entry.id, decision);
    });
    return b;
  };
  buttons.appendChild(mkBtn(isSite ? 'Allow once' : 'Allow', 'allow_once', 'allow'));
  if ((entry.options || []).includes('allow_always')) {
    buttons.appendChild(mkBtn('Always allow this site', 'allow_always', 'allow'));
  }
  buttons.appendChild(mkBtn('Deny', 'deny', 'deny'));
  card.appendChild(buttons);

  if (entry.resolved) resolveCardNode(card, entry.decision);
  append(card);
}

function resolveConfirmCard(id, decision) {
  const card = chat.querySelector(`[data-confirm-id="${CSS.escape(id)}"]`);
  if (card) resolveCardNode(card, decision);
}

function resolveCardNode(card, decision) {
  card.classList.add('resolved');
  card.querySelectorAll('button').forEach((b) => (b.disabled = true));
  if (!card.querySelector('.decision')) {
    card.appendChild(el('div', 'decision', `Decision: ${String(decision || '').replace(/_/g, ' ')}`));
  }
}

function setUiState(state, isRunning) {
  uiState = state;
  running = !!isRunning;
  statusPill.textContent = state === 'waiting_confirm' ? 'needs approval'
    : state === 'waiting_user' ? 'waiting for you'
    : state;
  statusPill.className = `pill ${state}`;
  stopBtn.hidden = !running;
  sendBtn.disabled = running && state !== 'waiting_user';
  if (state === 'idle') {
    input.placeholder = 'Describe a task for this tab…';
    waitingAsk = false;
  }
}

// ---------------------------------------------------------------------------
// Background events

function onBgMessage(msg) {
  switch (msg.type) {
    case 'init':
      chat.querySelectorAll('.msg, .tool-row, .confirm-card, .shot').forEach((n) => n.remove());
      (msg.transcript || []).forEach(renderEntry);
      setUiState(msg.state || 'idle', msg.running);
      break;
    case 'entry':
      renderEntry(msg.entry);
      break;
    case 'state':
      setUiState(msg.state, msg.state === 'running' || msg.state === 'waiting_confirm' || msg.state === 'waiting_user');
      if (typeof msg.step === 'number') $('stepInfo').textContent = msg.step ? `step ${msg.step}` : '';
      break;
    case 'confirm_resolved':
      resolveConfirmCard(msg.id, msg.decision);
      break;
    case 'reset':
      chat.querySelectorAll('.msg, .tool-row, .confirm-card, .shot').forEach((n) => n.remove());
      $('stepInfo').textContent = '';
      setUiState('idle', false);
      break;
    case 'models':
      onModels(msg);
      break;
    case 'test_result':
      $('settingsStatus').textContent = msg.ok ? `✓ Connected — ${msg.detail}` : `✗ ${msg.detail}`;
      $('settingsStatus').style.color = msg.ok ? 'var(--ok)' : 'var(--danger)';
      break;
  }
}

// ---------------------------------------------------------------------------
// Sending tasks / replies

async function submit() {
  const text = input.value.trim();
  if (!text) return;
  input.value = '';

  if (waitingAsk) {
    waitingAsk = false;
    send({ type: 'user_response', text });
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  send({ type: 'start_task', task: text, tabId: tab ? tab.id : undefined });
}

sendBtn.addEventListener('click', submit);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    submit();
  }
});
stopBtn.addEventListener('click', () => send({ type: 'stop' }));
$('newChatBtn').addEventListener('click', () => send({ type: 'new_chat' }));

// ---------------------------------------------------------------------------
// Settings

const settingsView = $('settingsView');
const chatView = $('chatView');

$('settingsBtn').addEventListener('click', () => {
  const showSettings = settingsView.hidden;
  settingsView.hidden = !showSettings;
  chatView.hidden = showSettings;
});

function readForm() {
  return {
    provider: $('provider').value,
    baseUrl: $('baseUrl').value.trim(),
    apiKey: $('apiKey').value.trim(),
    model: $('model').value.trim(),
    nativeTools: $('nativeTools').checked,
    vision: $('vision').checked,
    trustedInput: $('trustedInput').checked,
    confirmSensitive: $('confirmSensitive').checked,
    maxSteps: clampInt($('maxSteps').value, 5, 200, 40),
    temperature: clampFloat($('temperature').value, 0, 2, 0.3),
    maxTokens: clampInt($('maxTokens').value, 256, 16384, 2048),
    textLimit: DEFAULTS.textLimit,
    allowedSites: linesToList($('allowedSites').value),
    blockedSites: linesToList($('blockedSites').value),
  };
}

function fillForm(s) {
  $('provider').value = s.provider;
  $('baseUrl').value = s.baseUrl;
  $('apiKey').value = s.apiKey;
  $('model').value = s.model;
  $('nativeTools').checked = s.nativeTools;
  $('vision').checked = s.vision;
  $('trustedInput').checked = s.trustedInput;
  $('confirmSensitive').checked = s.confirmSensitive;
  $('maxSteps').value = s.maxSteps;
  $('temperature').value = s.temperature;
  $('maxTokens').value = s.maxTokens;
  $('allowedSites').value = (s.allowedSites || []).join('\n');
  $('blockedSites').value = (s.blockedSites || []).join('\n');
  $('providerNote').textContent = (PRESETS[s.provider] || PRESETS.custom).note;
  updateBadge(s);
}

function clampInt(v, min, max, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}
function clampFloat(v, min, max, dflt) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}
function linesToList(v) {
  return v.split('\n').map((s) => s.trim()).filter(Boolean);
}

function updateBadge(s) {
  $('modelBadge').textContent = s.model ? `${s.model} · ${s.provider}` : 'no model configured';
}

$('provider').addEventListener('change', () => {
  const preset = PRESETS[$('provider').value];
  if (preset.baseUrl) $('baseUrl').value = preset.baseUrl;
  $('providerNote').textContent = preset.note;
});

$('saveBtn').addEventListener('click', async () => {
  const s = readForm();
  await chrome.storage.local.set({ settings: s });
  $('settingsStatus').textContent = '✓ Saved';
  $('settingsStatus').style.color = 'var(--ok)';
  updateBadge(s);
});

$('refreshModels').addEventListener('click', () => {
  $('settingsStatus').textContent = 'Fetching models…';
  $('settingsStatus').style.color = 'var(--muted)';
  send({ type: 'list_models', cfg: readForm() });
});

function onModels(msg) {
  if (msg.error) {
    $('settingsStatus').textContent = `✗ ${msg.error}`;
    $('settingsStatus').style.color = 'var(--danger)';
    return;
  }
  const list = $('modelList');
  list.innerHTML = '';
  for (const m of msg.models) {
    const opt = document.createElement('option');
    opt.value = m;
    list.appendChild(opt);
  }
  $('settingsStatus').textContent = `✓ ${msg.models.length} models available — pick one in the Model field`;
  $('settingsStatus').style.color = 'var(--ok)';
}

$('testBtn').addEventListener('click', () => {
  $('settingsStatus').textContent = 'Testing…';
  $('settingsStatus').style.color = 'var(--muted)';
  send({ type: 'test_connection', cfg: readForm() });
});

// ---------------------------------------------------------------------------
// Init

(async function init() {
  const { settings } = await chrome.storage.local.get('settings');
  const merged = { ...DEFAULTS, ...(settings || {}) };
  fillForm(merged);
  if (!merged.model) {
    settingsView.hidden = false;
    chatView.hidden = true;
  }
  connect();
})();
