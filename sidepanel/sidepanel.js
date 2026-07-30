// handlit Agent Architect — side panel UI.

'use strict';

const PRESETS = {
  ollama: {
    baseUrl: 'http://localhost:11434/v1',
    note: 'Local models via Ollama. Start it with: OLLAMA_ORIGINS="chrome-extension://*" ollama serve — otherwise Ollama rejects extension requests (403). No API key needed.',
  },
  lmstudio: {
    baseUrl: 'http://localhost:1234/v1',
    note: 'Start the LM Studio local server (Developer tab -> Start Server) and enable CORS in its server settings. No API key needed.',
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
    note: 'Hundreds of models incl. open ones. Get a key at openrouter.ai/keys. Good picks: qwen/qwen3-32b, meta-llama/llama-3.3-70b-instruct.',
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
    note: 'Any OpenAI-compatible /chat/completions endpoint (LiteLLM proxy, text-generation-webui, KoboldCpp, your own gateway).',
  },
};

// Prefilled study templates — the productized handlit workflows.
const QUICK_ACTIONS = [
  {
    label: 'audit this site',
    task: 'Audit this business\'s website for customer-contact gaps. Check: do they have live chat, online booking, or fast ways for a customer to get an answer? Note their services, hours, and how a customer currently has to reach them. Deliver a short plain-language report: what they have, what is missing, and which chat agent (support, receptionist, or booking) would help them most and why.',
  },
  {
    label: 'design chat agent',
    task: 'Research this business\'s website and any linked social pages, then design a custom chat agent for them. Deliver a blueprint report with: 1) a persona name and tone matched to their brand voice, 2) a knowledge-base outline built from their actual content (services, prices, hours, policies, FAQs), 3) their top 8 customer intents with a sample conversation for each, 4) greeting, fallback, and hand-off-to-human scripts, 5) integration points (booking/calendar, contact form, email, phone), 6) success metrics to track, and 7) a complete ready-to-deploy system prompt for the agent.',
  },
  {
    label: 'brand voice scan',
    task: 'Study this site\'s copy (and any linked social pages) and extract the brand voice: tone, vocabulary, recurring phrases, values, and how they talk to customers. Deliver a brand voice profile report I can reuse when writing a chat agent persona for them.',
  },
  {
    label: 'outreach pitch',
    task: 'Based on this business\'s website, draft a short, friendly outreach message from me (solo founder of handlit, I design custom chat agents) offering to build them a chat agent. Reference 2-3 specific things you noticed on their site (missing chat, buried contact info, after-hours gap). Plain language, no jargon, under 120 words. Deliver as a report.',
  },
];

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

// Minimal markdown renderer for report cards (headings, lists, bold, code).
function renderMarkdown(md, target) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  let listBuf = [];
  const flushList = () => {
    if (!listBuf.length) return;
    const ul = document.createElement('ul');
    ul.innerHTML = listBuf.map((li) => '<li>' + inline(li) + '</li>').join('');
    target.appendChild(ul);
    listBuf = [];
  };
  for (const raw of String(md).split('\n')) {
    const line = raw.trimEnd();
    const m = line.match(/^(#{1,6})\s+(.*)/);
    if (m) {
      flushList();
      const h = document.createElement(m[1].length <= 2 ? 'h4' : 'h5');
      h.innerHTML = inline(m[2]);
      target.appendChild(h);
    } else if (/^\s*[-*]\s+/.test(line)) {
      listBuf.push(line.replace(/^\s*[-*]\s+/, ''));
    } else if (line.trim() === '') {
      flushList();
    } else {
      flushList();
      const p = document.createElement('p');
      p.innerHTML = inline(line);
      target.appendChild(p);
    }
  }
  flushList();
}

function renderReport(entry) {
  const card = el('div', 'report');
  card.appendChild(el('div', 'rk', 'handlit deliverable'));
  card.appendChild(el('h3', null, entry.title || 'Report'));
  const body = el('div', 'body');
  renderMarkdown(entry.markdown || '', body);
  card.appendChild(body);
  const actions = el('div', 'actions');
  const copyBtn = el('button', null, 'copy markdown');
  copyBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(entry.markdown || '').then(() => {
      copyBtn.textContent = 'copied';
      setTimeout(() => (copyBtn.textContent = 'copy markdown'), 1400);
    });
  });
  actions.appendChild(copyBtn);
  card.appendChild(actions);
  append(card);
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
    case 'report':
      renderReport(entry);
      break;
    case 'tool': {
      const row = el('div', 'tool-row');
      const argStr = Object.entries(entry.args || {})
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ');
      row.append('→ ');
      row.appendChild(el('code', null, `${entry.name}(${argStr.slice(0, 200)})`));
      append(row);
      break;
    }
    case 'result': {
      const row = el('div', 'tool-row');
      const details = document.createElement('details');
      details.appendChild(el('summary', null, `${entry.name} result`));
      details.appendChild(el('pre', null, entry.text));
      row.appendChild(details);
      append(row);
      break;
    }
    case 'screenshot': {
      const wrap = el('div', 'shot');
      const img = document.createElement('img');
      img.src = entry.dataUrl;
      img.alt = 'Screenshot of the researched page';
      wrap.appendChild(img);
      append(wrap);
      break;
    }
    case 'done': {
      const card = el('div', 'msg done' + (entry.success ? '' : ' failed'));
      card.appendChild(el('div', 'done-title', entry.success ? 'Study complete' : 'Study not completed'));
      card.appendChild(el('div', null, entry.summary));
      append(card);
      break;
    }
    case 'ask': {
      append(el('div', 'msg assistant', entry.question));
      waitingAsk = true;
      input.placeholder = 'The agent asked you a question — reply here...';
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
  card.appendChild(el('div', 'confirm-title', isSite ? `Act on ${entry.host}?` : 'Confirm sensitive action'));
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
  buttons.appendChild(mkBtn(isSite ? 'allow once' : 'allow', 'allow_once', 'allow'));
  if ((entry.options || []).includes('allow_always')) {
    buttons.appendChild(mkBtn('always allow this site', 'allow_always', 'allow'));
  }
  buttons.appendChild(mkBtn('deny', 'deny', 'deny'));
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
    card.appendChild(el('div', 'decision', `decision: ${String(decision || '').replace(/_/g, ' ')}`));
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
    input.placeholder = 'Describe the study you want, or use a quick action...';
    waitingAsk = false;
  }
}

// ---------------------------------------------------------------------------
// Background events

function onBgMessage(msg) {
  switch (msg.type) {
    case 'init':
      chat.querySelectorAll('.msg, .tool-row, .confirm-card, .shot, .report').forEach((n) => n.remove());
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
      chat.querySelectorAll('.msg, .tool-row, .confirm-card, .shot, .report').forEach((n) => n.remove());
      $('stepInfo').textContent = '';
      setUiState('idle', false);
      break;
    case 'models':
      onModels(msg);
      break;
    case 'test_result':
      $('settingsStatus').textContent = msg.ok ? `connected — ${msg.detail}` : `error — ${msg.detail}`;
      $('settingsStatus').style.color = msg.ok ? 'var(--accent-turquoise)' : 'var(--accent-warning)';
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

// Quick-action chips prefill the composer so the user can tweak before sending.
const chips = $('chips');
QUICK_ACTIONS.forEach((qa) => {
  const b = el('button', null, qa.label);
  b.addEventListener('click', () => {
    input.value = qa.task;
    input.focus();
  });
  chips.appendChild(b);
});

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
  const pill = document.querySelector('.brand .role');
  pill.textContent = s.model ? `agent architect · ${s.model}` : 'agent architect';
}

$('provider').addEventListener('change', () => {
  const preset = PRESETS[$('provider').value];
  if (preset.baseUrl) $('baseUrl').value = preset.baseUrl;
  $('providerNote').textContent = preset.note;
});

$('saveBtn').addEventListener('click', async () => {
  const s = readForm();
  await chrome.storage.local.set({ settings: s });
  $('settingsStatus').textContent = 'saved';
  $('settingsStatus').style.color = 'var(--accent-turquoise)';
  updateBadge(s);
});

$('refreshModels').addEventListener('click', () => {
  $('settingsStatus').textContent = 'fetching models...';
  $('settingsStatus').style.color = 'var(--ink-muted)';
  send({ type: 'list_models', cfg: readForm() });
});

function onModels(msg) {
  if (msg.error) {
    $('settingsStatus').textContent = `error — ${msg.error}`;
    $('settingsStatus').style.color = 'var(--accent-warning)';
    return;
  }
  const list = $('modelList');
  list.innerHTML = '';
  for (const m of msg.models) {
    const opt = document.createElement('option');
    opt.value = m;
    list.appendChild(opt);
  }
  $('settingsStatus').textContent = `${msg.models.length} models available — pick one in the Model field`;
  $('settingsStatus').style.color = 'var(--accent-turquoise)';
}

$('testBtn').addEventListener('click', () => {
  $('settingsStatus').textContent = 'testing...';
  $('settingsStatus').style.color = 'var(--ink-muted)';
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
