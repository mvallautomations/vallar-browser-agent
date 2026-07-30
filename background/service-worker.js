// Vallar Browser Agent — background service worker.
// Owns the agent session: LLM loop, tool execution, safety gates, tab lifecycle.

import { chatCompletion, listModels, parseJsonAction } from './llm.js';
import { TOOL_DEFS, ACTING_TOOLS, openAiTools } from './tools.js';
import { buildSystemPrompt } from './prompts.js';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// ---------------------------------------------------------------------------
// Settings

export const DEFAULT_SETTINGS = {
  provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  apiKey: '',
  model: '',
  nativeTools: true,
  vision: false,
  trustedInput: false,
  confirmSensitive: true,
  maxSteps: 40,
  temperature: 0.3,
  maxTokens: 2048,
  textLimit: 6000,
  allowedSites: [],
  blockedSites: [],
};

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

// ---------------------------------------------------------------------------
// UI ports (side panel instances)

const ports = new Set();

function broadcast(event) {
  for (const port of ports) {
    try { port.postMessage(event); } catch (e) { /* port gone */ }
  }
}

function pushTranscript(entry) {
  if (!session) return;
  session.transcript.push(entry);
  if (session.transcript.length > 500) session.transcript.splice(0, 100);
  broadcast({ type: 'entry', entry });
}

// ---------------------------------------------------------------------------
// Session state

let session = null; // single active session
let keepAliveTimer = null;

function newSession(task, tabId, settings) {
  return {
    task,
    tabId,
    settings,
    running: false,
    state: 'idle', // idle | running | waiting_confirm | waiting_user
    step: 0,
    consecutiveErrors: 0,
    messages: [
      { role: 'system', content: buildSystemPrompt(settings) },
      { role: 'user', content: `Task: ${task}` },
    ],
    transcript: [],
    approvedHosts: new Set(),
    pendingConfirm: null, // {id, resolve}
    pendingAsk: null, // {resolve}
    abort: null, // AbortController for in-flight LLM call
    debuggerTabs: new Set(),
  };
}

function setState(state) {
  if (!session) return;
  session.state = state;
  broadcast({ type: 'state', state, step: session.step });
}

function startKeepAlive() {
  stopKeepAlive();
  // Poking an extension API resets the MV3 idle timer so long local-LLM calls survive.
  keepAliveTimer = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}), 20000);
}

function stopKeepAlive() {
  if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
}

// ---------------------------------------------------------------------------
// Content-script plumbing

const RESTRICTED_URL = /^(chrome|chrome-extension|devtools|edge|about|view-source|chrome-untrusted):|^https?:\/\/chrome\.google\.com\/webstore|^https?:\/\/chromewebstore\.google\.com/i;

async function getTab(tabId) {
  try { return await chrome.tabs.get(tabId); }
  catch (e) { throw new Error('The agent\'s tab was closed. Use list_tabs/open_tab to pick a new one.'); }
}

async function assertScriptableTab(tabId) {
  const tab = await getTab(tabId);
  if (!tab.url || RESTRICTED_URL.test(tab.url)) {
    throw new Error(`Cannot access this page (${tab.url || 'unknown URL'}). Navigate to a regular website first.`);
  }
  return tab;
}

async function sendToTab(tabId, msg) {
  await assertScriptableTab(tabId);
  const attempt = () => chrome.tabs.sendMessage(tabId, msg);
  let response;
  try {
    response = await attempt();
  } catch (e) {
    // Content script not present (page predates install, or was hard-navigated) — inject and retry.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/content-script.js'] });
    await sleep(150);
    response = await attempt();
  }
  if (!response) throw new Error('No response from page (frame may have navigated). Try read_page again.');
  if (!response.ok) throw new Error(response.error);
  return response.result;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForTabComplete(tabId, timeoutMs = 20000) {
  const tab = await getTab(tabId);
  if (tab.status === 'complete') return;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(finish, timeoutMs);
  });
  await sleep(400); // let SPA hydration settle
}

async function settleAfterAction(tabId) {
  await sleep(600);
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'loading') await waitForTabComplete(tabId);
  } catch (e) { /* tab may have closed */ }
}

// ---------------------------------------------------------------------------
// Trusted input via Chrome DevTools Protocol (optional)

async function cdpAttach(tabId) {
  if (session.debuggerTabs.has(tabId)) return;
  await chrome.debugger.attach({ tabId }, '1.3');
  session.debuggerTabs.add(tabId);
}

async function cdpDetachAll() {
  if (!session) return;
  for (const tabId of session.debuggerTabs) {
    try { await chrome.debugger.detach({ tabId }); } catch (e) { /* already gone */ }
  }
  session.debuggerTabs.clear();
}

chrome.debugger.onDetach.addListener((source) => {
  if (session && source.tabId) session.debuggerTabs.delete(source.tabId);
});

async function cdpSend(tabId, method, params) {
  await cdpAttach(tabId);
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function cdpClick(tabId, x, y) {
  const base = { x, y, button: 'left', clickCount: 1, pointerType: 'mouse' };
  await cdpSend(tabId, 'Input.dispatchMouseEvent', { ...base, type: 'mouseMoved', button: 'none' });
  await cdpSend(tabId, 'Input.dispatchMouseEvent', { ...base, type: 'mousePressed' });
  await cdpSend(tabId, 'Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' });
}

async function cdpTypeText(tabId, text) {
  await cdpSend(tabId, 'Input.insertText', { text });
}

const CDP_KEYS = {
  Enter: { windowsVirtualKeyCode: 13, code: 'Enter', key: 'Enter', text: '\r' },
  Tab: { windowsVirtualKeyCode: 9, code: 'Tab', key: 'Tab' },
  Escape: { windowsVirtualKeyCode: 27, code: 'Escape', key: 'Escape' },
  Backspace: { windowsVirtualKeyCode: 8, code: 'Backspace', key: 'Backspace' },
  Delete: { windowsVirtualKeyCode: 46, code: 'Delete', key: 'Delete' },
  ArrowUp: { windowsVirtualKeyCode: 38, code: 'ArrowUp', key: 'ArrowUp' },
  ArrowDown: { windowsVirtualKeyCode: 40, code: 'ArrowDown', key: 'ArrowDown' },
  ArrowLeft: { windowsVirtualKeyCode: 37, code: 'ArrowLeft', key: 'ArrowLeft' },
  ArrowRight: { windowsVirtualKeyCode: 39, code: 'ArrowRight', key: 'ArrowRight' },
  PageUp: { windowsVirtualKeyCode: 33, code: 'PageUp', key: 'PageUp' },
  PageDown: { windowsVirtualKeyCode: 34, code: 'PageDown', key: 'PageDown' },
  Home: { windowsVirtualKeyCode: 36, code: 'Home', key: 'Home' },
  End: { windowsVirtualKeyCode: 35, code: 'End', key: 'End' },
};

async function cdpPressKey(tabId, key) {
  const def = CDP_KEYS[key];
  if (!def) {
    await cdpTypeText(tabId, key);
    return;
  }
  const { text, ...keyDef } = def;
  await cdpSend(tabId, 'Input.dispatchKeyEvent', {
    type: 'rawKeyDown', ...keyDef,
    nativeVirtualKeyCode: keyDef.windowsVirtualKeyCode,
  });
  if (text) {
    await cdpSend(tabId, 'Input.dispatchKeyEvent', { type: 'char', text, key: def.key });
  }
  await cdpSend(tabId, 'Input.dispatchKeyEvent', {
    type: 'keyUp', ...keyDef,
    nativeVirtualKeyCode: keyDef.windowsVirtualKeyCode,
  });
}

// ---------------------------------------------------------------------------
// Safety gates

const SENSITIVE_RE = /\b(buy|purchase|checkout|pay|payment|place order|order now|send|delete|remove|post|publish|tweet|transfer|withdraw|subscribe|unsubscribe|sign in|log ?in|sign up|agree|accept|apply|book|reserve|share|confirm)\b/i;

function hostMatches(host, pattern) {
  pattern = pattern.trim().toLowerCase();
  if (!pattern) return false;
  host = host.toLowerCase();
  if (pattern.includes('*')) {
    const re = new RegExp('^' + pattern.split('*').map(escapeRe).join('.*') + '$');
    return re.test(host);
  }
  return host === pattern || host.endsWith('.' + pattern);
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function requestConfirm(payload) {
  return new Promise((resolve) => {
    const id = `confirm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    session.pendingConfirm = { id, resolve };
    setState('waiting_confirm');
    pushTranscript({ kind: 'confirm', id, ...payload, resolved: false });
    // Auto-deny after 5 minutes so the loop never hangs forever.
    setTimeout(() => {
      if (session && session.pendingConfirm && session.pendingConfirm.id === id) {
        session.pendingConfirm = null;
        resolve('deny');
      }
    }, 5 * 60 * 1000);
  });
}

async function ensureSiteAllowed(actionDesc) {
  const tab = await assertScriptableTab(session.tabId);
  const host = new URL(tab.url).hostname;
  const s = session.settings;

  if (s.blockedSites.some((p) => hostMatches(host, p))) {
    throw new Error(`Acting on ${host} is blocked by your settings.`);
  }
  if (s.allowedSites.some((p) => hostMatches(host, p)) || session.approvedHosts.has(host)) {
    return host;
  }
  const decision = await requestConfirm({
    confirmType: 'site', host, description: actionDesc,
    options: ['allow_once', 'allow_always', 'deny'],
  });
  setState('running');
  if (decision === 'deny') throw new Error(`User denied permission to act on ${host}.`);
  session.approvedHosts.add(host);
  if (decision === 'allow_always') {
    const settings = await getSettings();
    if (!settings.allowedSites.includes(host)) {
      settings.allowedSites.push(host);
      await chrome.storage.local.set({ settings });
      session.settings.allowedSites = settings.allowedSites;
    }
  }
  return host;
}

async function confirmIfSensitive(description) {
  if (!session.settings.confirmSensitive) return;
  if (!SENSITIVE_RE.test(description || '')) return;
  const decision = await requestConfirm({
    confirmType: 'action', description, options: ['allow_once', 'deny'],
  });
  setState('running');
  if (decision === 'deny') throw new Error(`User declined this action: "${description}". Do not retry it.`);
}

// ---------------------------------------------------------------------------
// Tool execution

function formatState(state) {
  const lines = [];
  lines.push(`URL: ${state.url}`);
  lines.push(`Title: ${state.title}`);
  const maxScroll = Math.max(0, state.pageHeight - state.viewportHeight);
  lines.push(`Scroll: ${state.scrollY}/${maxScroll}px${maxScroll > 0 && state.scrollY >= maxScroll - 5 ? ' (at bottom)' : ''}`);
  const els = state.elements.slice(0, 200);
  lines.push(`Interactive elements (${state.elements.length}${state.elements.length > 200 ? ', first 200 shown' : ''}; * = in viewport):`);
  for (const el of els) {
    const attrs = Object.entries(el.attrs || {})
      .map(([k, v]) => ` ${k}="${v}"`).join('');
    const opts = el.options
      ? ` options=[${el.options.map((o) => (o.selected ? '>' : '') + o.text).join(' | ')}]`
      : '';
    const flags = `${el.disabled ? ' (disabled)' : ''}`;
    lines.push(`[${el.index}]${el.inViewport ? '*' : ''}<${el.tag}${attrs}${opts}>${el.text}</${el.tag}>${flags}`);
  }
  if (state.text) lines.push(`\nPage text:\n${state.text}`);
  return lines.join('\n');
}

async function describeCurrentPage(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    return ` Now at: ${tab.url} — "${tab.title}". Call read_page to see the new page.`;
  } catch (e) {
    return '';
  }
}

const executors = {
  async read_page(args) {
    const state = await sendToTab(session.tabId, {
      type: 'get_state',
      includeText: args.include_text !== false,
      maxText: session.settings.textLimit,
    });
    return formatState(state);
  },

  async click(args) {
    await ensureSiteAllowed(`Click element [${args.index}]`);
    const info = await sendToTab(session.tabId, { type: 'element_info', index: args.index });
    const label = `${info.text || info.attrs['aria-label'] || info.tag}`;
    await confirmIfSensitive(`Click "${label}"`);
    let result;
    if (session.settings.trustedInput) {
      await cdpClick(session.tabId, info.center.x, info.center.y);
      result = `Clicked [${args.index}] "${label.slice(0, 80)}" (trusted input).`;
    } else {
      result = await sendToTab(session.tabId, { type: 'click', index: args.index });
    }
    await settleAfterAction(session.tabId);
    return result + (await describeCurrentPage(session.tabId));
  },

  async type_text(args) {
    await ensureSiteAllowed(`Type into element [${args.index}]`);
    if (args.press_enter) await confirmIfSensitive(`Type "${String(args.text).slice(0, 60)}" and press Enter`);
    let result;
    if (session.settings.trustedInput) {
      await sendToTab(session.tabId, { type: 'focus', index: args.index, clear: args.clear !== false });
      await cdpTypeText(session.tabId, String(args.text ?? ''));
      if (args.press_enter) await cdpPressKey(session.tabId, 'Enter');
      result = `Typed "${String(args.text).slice(0, 80)}" into [${args.index}]${args.press_enter ? ' and pressed Enter' : ''} (trusted input).`;
    } else {
      result = await sendToTab(session.tabId, {
        type: 'type', index: args.index, text: args.text,
        clear: args.clear, pressEnter: args.press_enter,
      });
    }
    if (args.press_enter) await settleAfterAction(session.tabId);
    return result + (args.press_enter ? await describeCurrentPage(session.tabId) : '');
  },

  async select_option(args) {
    await ensureSiteAllowed(`Select "${args.value}" in element [${args.index}]`);
    return sendToTab(session.tabId, { type: 'select_option', index: args.index, value: args.value });
  },

  async press_key(args) {
    await ensureSiteAllowed(`Press key ${args.key}`);
    let result;
    if (session.settings.trustedInput) {
      await cdpPressKey(session.tabId, args.key);
      result = `Pressed ${args.key} (trusted input).`;
    } else {
      result = await sendToTab(session.tabId, { type: 'press_key', key: args.key });
    }
    await settleAfterAction(session.tabId);
    return result;
  },

  async scroll(args) {
    return sendToTab(session.tabId, {
      type: 'scroll', direction: args.direction, pages: args.pages, index: args.index,
    });
  },

  async navigate(args) {
    let url = String(args.url || '').trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
    if (RESTRICTED_URL.test(url)) throw new Error('Navigation to browser-internal pages is not allowed.');
    const host = new URL(url).hostname;
    if (session.settings.blockedSites.some((p) => hostMatches(host, p))) {
      throw new Error(`Navigation to ${host} is blocked by your settings.`);
    }
    await chrome.tabs.update(session.tabId, { url });
    await waitForTabComplete(session.tabId);
    return `Navigated.${await describeCurrentPage(session.tabId)}`;
  },

  async go_back() {
    try { await chrome.tabs.goBack(session.tabId); }
    catch (e) { throw new Error('Cannot go back (no history).'); }
    await waitForTabComplete(session.tabId);
    return `Went back.${await describeCurrentPage(session.tabId)}`;
  },

  async list_tabs() {
    const tabs = await chrome.tabs.query({});
    return tabs
      .map((t) => `${t.id === session.tabId ? '→ ' : '  '}[id ${t.id}] ${String(t.title || '').slice(0, 60)} — ${String(t.url || '').slice(0, 90)}`)
      .join('\n');
  },

  async open_tab(args) {
    let url = String(args.url || 'about:blank').trim();
    if (url !== 'about:blank' && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
    if (RESTRICTED_URL.test(url)) throw new Error('Cannot open browser-internal pages.');
    const tab = await chrome.tabs.create({ url, active: true });
    session.tabId = tab.id;
    await waitForTabComplete(tab.id);
    return `Opened tab [id ${tab.id}].${await describeCurrentPage(tab.id)}`;
  },

  async switch_tab(args) {
    const tab = await chrome.tabs.get(args.tab_id).catch(() => null);
    if (!tab) throw new Error(`No tab with id ${args.tab_id}. Use list_tabs.`);
    session.tabId = tab.id;
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return `Switched to tab [id ${tab.id}] ${tab.url}. Call read_page to see it.`;
  },

  async close_tab(args) {
    if (args.tab_id === session.tabId) {
      throw new Error('Refusing to close the agent\'s own active tab — switch_tab first.');
    }
    await chrome.tabs.remove(args.tab_id);
    return `Closed tab ${args.tab_id}.`;
  },

  async screenshot() {
    const tab = await getTab(session.tabId);
    await chrome.tabs.update(tab.id, { active: true });
    await sleep(300);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 60 });
    pushTranscript({ kind: 'screenshot', dataUrl });
    if (session.settings.vision) {
      // Must not sit between the assistant tool_call and its tool result —
      // queued here, appended by the loop right after the tool message.
      session.pendingImage = {
        role: 'user',
        content: [
          { type: 'text', text: 'Screenshot of the current page:' },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      };
      return 'Screenshot captured and attached as an image in the next message.';
    }
    return 'Screenshot captured (shown to the user). Vision is disabled in settings, so you cannot see it — use read_page instead.';
  },

  async extract_content(args) {
    const res = await sendToTab(session.tabId, { type: 'get_text', maxChars: args.max_chars || 20000 });
    return `URL: ${res.url}\nTitle: ${res.title}\n\n${res.text}`;
  },

  async wait(args) {
    const secs = Math.min(Math.max(Number(args.seconds) || 1, 0.2), 30);
    await sleep(secs * 1000);
    return `Waited ${secs}s.`;
  },

  async deliver_report(args) {
    const title = String(args.title || 'Report').slice(0, 120);
    const markdown = String(args.markdown || '');
    if (!markdown.trim()) throw new Error('Report markdown is empty — write the full report body.');
    pushTranscript({ kind: 'report', title, markdown });
    return `Report "${title}" delivered to the user as a formatted card. Now call done with a short summary.`;
  },

  async ask_user(args) {
    pushTranscript({ kind: 'ask', question: args.question });
    setState('waiting_user');
    const answer = await new Promise((resolve) => { session.pendingAsk = { resolve }; });
    setState('running');
    return `User replied: ${answer}`;
  },

  // 'done' is handled directly in the loop.
};

// ---------------------------------------------------------------------------
// LLM step (native tool-calling or JSON fallback)

const KNOWN_TOOLS = new Set(TOOL_DEFS.map((t) => t.name));

function trimHistory(messages) {
  const out = messages.slice();

  // Keep only the most recent screenshot image; replace older ones with a stub.
  let imagesSeen = 0;
  for (let i = out.length - 1; i >= 0; i--) {
    if (Array.isArray(out[i].content) && out[i].content.some((p) => p.type === 'image_url')) {
      imagesSeen++;
      if (imagesSeen > 1) out[i] = { role: 'user', content: '[Older screenshot removed to save context]' };
    }
  }

  // Window the middle if the conversation is long. Never split an assistant
  // tool_call from its tool result: nudge boundaries off `tool` messages.
  if (out.length > 48) {
    let start = 2; // keep system + task
    let end = out.length - 24;
    while (end < out.length && out[end].role === 'tool') end++;
    if (end > start + 2) {
      out.splice(start, end - start, {
        role: 'user',
        content: `[${end - start} earlier steps omitted to save context. Call read_page if you need to re-check the page.]`,
      });
    }
  }

  // Hard cap on any single message's text.
  for (let i = 0; i < out.length; i++) {
    if (typeof out[i].content === 'string' && out[i].content.length > 30000) {
      out[i] = { ...out[i], content: out[i].content.slice(0, 30000) + '\n…[truncated]' };
    }
  }
  return out;
}

/** One model call. Returns {text, toolCall|null}. Appends the assistant msg to history. */
async function llmStep() {
  const cfg = session.settings;
  session.abort = new AbortController();
  const messages = trimHistory(session.messages);
  const tools = cfg.nativeTools ? openAiTools() : null;
  const resp = await chatCompletion(cfg, messages, tools, session.abort.signal);
  session.abort = null;

  if (cfg.nativeTools) {
    session.messages.push({
      role: 'assistant',
      content: resp.content || '',
      ...(resp.raw.tool_calls ? { tool_calls: resp.raw.tool_calls } : {}),
    });
    const tc = resp.toolCalls[0] || null;
    if (resp.toolCalls.length > 1) {
      // We execute one action per step; tell the model the rest were dropped.
      resp.raw.tool_calls.length = 1;
    }
    const thinking = String(resp.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    return { text: thinking, toolCall: tc };
  }

  // JSON fallback mode
  session.messages.push({ role: 'assistant', content: resp.content });
  const parsed = parseJsonAction(resp.content);
  if (parsed.action && KNOWN_TOOLS.has(parsed.action.name)) {
    return { text: parsed.thought, toolCall: { id: null, name: parsed.action.name, args: parsed.action.args } };
  }
  if (parsed.action) {
    session.messages.push({
      role: 'user',
      content: `Error: unknown tool "${parsed.action.name}". Use one of the listed tools, or done to finish.`,
    });
    return { text: parsed.thought, toolCall: { id: null, name: '__retry__', args: {} } };
  }
  return { text: parsed.thought || resp.content, toolCall: null };
}

function appendToolResult(toolCall, result) {
  const text = String(result).slice(0, 24000);
  if (session.settings.nativeTools) {
    session.messages.push({ role: 'tool', tool_call_id: toolCall.id, content: text });
  } else {
    session.messages.push({ role: 'user', content: `Observation (${toolCall.name}):\n${text}` });
  }
}

// ---------------------------------------------------------------------------
// Agent loop

async function runLoop() {
  setState('running');
  startKeepAlive();

  while (session && session.running) {
    if (session.step >= session.settings.maxSteps) {
      pushTranscript({ kind: 'error', message: `Stopped: reached the step limit (${session.settings.maxSteps}). Increase it in Settings or send a follow-up to continue.` });
      break;
    }

    let stepResult;
    try {
      stepResult = await llmStep();
    } catch (err) {
      if (err.name === 'AbortError') break;
      pushTranscript({ kind: 'error', message: `LLM error: ${err.message}` });
      break;
    }
    if (!session || !session.running) break;

    if (stepResult.text && stepResult.toolCall) {
      pushTranscript({ kind: 'thought', text: stepResult.text });
    }

    if (!stepResult.toolCall) {
      // Plain reply — surface it and wait for the user's next message.
      pushTranscript({ kind: 'assistant', text: stepResult.text || '(empty response)' });
      break;
    }

    if (stepResult.toolCall.name === '__retry__') {
      session.step++;
      continue;
    }

    const { name, args } = stepResult.toolCall;

    if (name === 'done') {
      pushTranscript({ kind: 'done', success: args.success !== false, summary: args.summary || '' });
      break;
    }

    pushTranscript({ kind: 'tool', name, args });

    let result;
    try {
      const exec = executors[name];
      if (!exec) throw new Error(`Unknown tool: ${name}`);
      result = await exec(args || {});
      session.consecutiveErrors = 0;
    } catch (err) {
      result = `Error: ${err.message}`;
      session.consecutiveErrors++;
    }
    if (!session || !session.running) break;

    pushTranscript({ kind: 'result', name, text: String(result).slice(0, 2000) });
    appendToolResult(stepResult.toolCall, result);
    if (session.pendingImage) {
      session.messages.push(session.pendingImage);
      session.pendingImage = null;
    }
    session.step++;

    if (session.consecutiveErrors >= 5) {
      pushTranscript({ kind: 'error', message: 'Stopped after 5 consecutive tool errors. Check the page or your settings and send a follow-up to retry.' });
      break;
    }
  }

  if (session) {
    session.running = false;
    await cdpDetachAll();
    setState('idle');
  }
  stopKeepAlive();
}

// ---------------------------------------------------------------------------
// UI message handling

async function handleUiMessage(msg, port) {
  switch (msg.type) {
    case 'start_task': {
      const settings = await getSettings();
      if (!settings.baseUrl || !settings.model) {
        port.postMessage({ type: 'entry', entry: { kind: 'error', message: 'Configure your LLM endpoint and model in Settings first.' } });
        return;
      }
      if (session && session.running) return;

      if (session && !session.running && session.messages.length > 2 && !msg.newChat) {
        // Follow-up in an existing conversation.
        session.settings = settings;
        session.messages[0] = { role: 'system', content: buildSystemPrompt(settings) };
        session.messages.push({ role: 'user', content: msg.task });
        if (msg.tabId) session.tabId = msg.tabId;
      } else {
        session = newSession(msg.task, msg.tabId, settings);
      }
      pushTranscript({ kind: 'user', text: msg.task });
      session.running = true;
      session.step = 0;
      session.consecutiveErrors = 0;
      runLoop();
      break;
    }

    case 'stop': {
      if (!session) return;
      session.running = false;
      if (session.abort) session.abort.abort();
      if (session.pendingConfirm) { session.pendingConfirm.resolve('deny'); session.pendingConfirm = null; }
      if (session.pendingAsk) { session.pendingAsk.resolve('(user stopped the task)'); session.pendingAsk = null; }
      pushTranscript({ kind: 'system', text: 'Stopped by user.' });
      break;
    }

    case 'new_chat': {
      if (session) {
        session.running = false;
        if (session.abort) session.abort.abort();
        await cdpDetachAll();
      }
      session = null;
      broadcast({ type: 'reset' });
      break;
    }

    case 'confirm_response': {
      if (session && session.pendingConfirm && session.pendingConfirm.id === msg.id) {
        const { resolve } = session.pendingConfirm;
        session.pendingConfirm = null;
        broadcast({ type: 'confirm_resolved', id: msg.id, decision: msg.decision });
        resolve(msg.decision);
      }
      break;
    }

    case 'user_response': {
      if (session && session.pendingAsk) {
        const { resolve } = session.pendingAsk;
        session.pendingAsk = null;
        pushTranscript({ kind: 'user', text: msg.text });
        resolve(msg.text);
      }
      break;
    }

    case 'get_state': {
      port.postMessage({
        type: 'init',
        transcript: session ? session.transcript : [],
        state: session ? session.state : 'idle',
        running: !!(session && session.running),
      });
      break;
    }

    case 'list_models': {
      try {
        const models = await listModels(msg.cfg);
        port.postMessage({ type: 'models', models });
      } catch (err) {
        port.postMessage({ type: 'models', error: err.message });
      }
      break;
    }

    case 'test_connection': {
      try {
        const resp = await chatCompletion(
          { ...msg.cfg, maxTokens: 10, nativeTools: false },
          [{ role: 'user', content: 'Reply with the single word: ok' }],
          null
        );
        port.postMessage({ type: 'test_result', ok: true, detail: `Model replied: ${String(resp.content).slice(0, 60)}` });
      } catch (err) {
        port.postMessage({ type: 'test_result', ok: false, detail: err.message });
      }
      break;
    }
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'vallar-ui') return;
  ports.add(port);
  port.onMessage.addListener((msg) => {
    handleUiMessage(msg, port).catch((err) => {
      try { port.postMessage({ type: 'entry', entry: { kind: 'error', message: err.message } }); } catch (e) { /* ignore */ }
    });
  });
  port.onDisconnect.addListener(() => ports.delete(port));
});
