// Vallar Browser Agent — content script.
// Builds an indexed map of interactive elements (browser-use style) and executes
// DOM-level actions requested by the background service worker.

(function () {
  'use strict';
  if (window.__vallarAgentInjected) return;
  window.__vallarAgentInjected = true;

  /** index -> Element, rebuilt on every get_state */
  let registry = [];

  const INTERACTIVE_SELECTOR = [
    'a[href]', 'button', 'input', 'select', 'textarea', 'summary', 'audio[controls]',
    'video[controls]', '[role="button"]', '[role="link"]', '[role="tab"]',
    '[role="menuitem"]', '[role="menuitemcheckbox"]', '[role="menuitemradio"]',
    '[role="option"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]',
    '[role="combobox"]', '[role="textbox"]', '[role="searchbox"]', '[role="slider"]',
    '[contenteditable="true"]', '[contenteditable=""]', '[onclick]', '[tabindex]',
  ].join(',');

  const GENERIC_TAGS = new Set(['DIV', 'SPAN', 'LI', 'TD', 'TR', 'IMG', 'SVG', 'P', 'SECTION']);

  function isVisible(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return false;
    }
    // Off-document (not just off-viewport) elements are unusable.
    if (rect.bottom < -document.documentElement.scrollTop - 4000) return false;
    return true;
  }

  function collectInteractive() {
    const accepted = [];
    const acceptedSet = new Set();
    const candidates = document.querySelectorAll(INTERACTIVE_SELECTOR);
    for (const el of candidates) {
      if (el.closest('[aria-hidden="true"]')) continue;
      if (el.matches('[tabindex="-1"]') &&
          !el.matches('a[href],button,input,select,textarea,[role],[onclick],[contenteditable]')) {
        continue;
      }
      if (!isVisible(el)) continue;
      // Skip generic wrappers whose interactive ancestor is already indexed
      // (e.g. <button><span onclick>…), keep real controls even when nested.
      if (GENERIC_TAGS.has(el.tagName)) {
        let ancestor = el.parentElement;
        let hasAcceptedAncestor = false;
        while (ancestor) {
          if (acceptedSet.has(ancestor)) { hasAcceptedAncestor = true; break; }
          ancestor = ancestor.parentElement;
        }
        if (hasAcceptedAncestor) continue;
      }
      accepted.push(el);
      acceptedSet.add(el);
      if (accepted.length >= 400) break;
    }
    return accepted;
  }

  function elementText(el) {
    let text = '';
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      text = el.value || '';
    } else if (el.tagName === 'SELECT') {
      text = el.selectedOptions[0] ? el.selectedOptions[0].text : '';
    } else {
      text = el.innerText || el.textContent || '';
    }
    if (!text.trim()) {
      const img = el.querySelector && el.querySelector('img[alt]');
      if (img) text = img.alt;
    }
    return text.trim().replace(/\s+/g, ' ').slice(0, 120);
  }

  function describeElement(el, index) {
    const rect = el.getBoundingClientRect();
    const attrs = {};
    for (const name of ['aria-label', 'placeholder', 'name', 'type', 'role', 'title', 'value', 'alt', 'href', 'for']) {
      let v = el.getAttribute(name);
      if (name === 'value' && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
        v = el.type === 'password' ? (el.value ? '(hidden)' : '') : el.value;
      }
      if (v) attrs[name] = String(v).slice(0, name === 'href' ? 100 : 60);
    }
    if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
      attrs.checked = String(el.checked);
    }
    let options;
    if (el.tagName === 'SELECT') {
      options = Array.from(el.options).slice(0, 20)
        .map((o) => ({ value: o.value, text: o.text.trim().slice(0, 50), selected: o.selected }));
    }
    return {
      index,
      tag: el.tagName.toLowerCase(),
      text: elementText(el),
      attrs,
      options,
      disabled: !!el.disabled,
      inViewport: rect.top < window.innerHeight && rect.bottom > 0 &&
                  rect.left < window.innerWidth && rect.right > 0,
    };
  }

  function buildState(includeText, maxText) {
    registry = collectInteractive();
    const elements = registry.map((el, i) => describeElement(el, i));
    const doc = document.documentElement;
    const state = {
      url: location.href,
      title: document.title,
      scrollY: Math.round(window.scrollY),
      viewportHeight: window.innerHeight,
      pageHeight: Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0),
      elements,
    };
    if (includeText) state.text = pageText(maxText || 6000);
    return state;
  }

  function pageText(maxChars) {
    const text = (document.body ? document.body.innerText : '') || '';
    const cleaned = text.replace(/\n{3,}/g, '\n\n').trim();
    return cleaned.length > maxChars
      ? cleaned.slice(0, maxChars) + `\n…[truncated, ${cleaned.length} chars total]`
      : cleaned;
  }

  function getEl(index) {
    const el = registry[index];
    if (!el || !el.isConnected) {
      throw new Error(`Element index ${index} is stale or unknown — call read_page to refresh the element map.`);
    }
    return el;
  }

  function centerOf(el) {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }

  async function scrollIntoViewAndSettle(el) {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)));
  }

  function fireMouseSequence(el) {
    const { x, y } = centerOf(el);
    const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...base, pointerId: 1, isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mousedown', base));
    el.dispatchEvent(new PointerEvent('pointerup', { ...base, pointerId: 1, isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mouseup', base));
    el.click();
  }

  const KEY_CODES = {
    Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowUp: 38,
    ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, PageUp: 33, PageDown: 34,
    Home: 36, End: 35, ' ': 32,
  };

  function fireKey(target, key) {
    const keyCode = KEY_CODES[key] || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    const opts = {
      key, code: KEY_CODES[key] ? key : `Key${key.toUpperCase()}`,
      keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true,
    };
    target.dispatchEvent(new KeyboardEvent('keydown', opts));
    if (key === 'Enter' || key.length === 1) {
      target.dispatchEvent(new KeyboardEvent('keypress', opts));
    }
    target.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: value, inputType: 'insertText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function doType(index, text, clear, pressEnter) {
    const el = getEl(index);
    await scrollIntoViewAndSettle(el);
    el.focus({ preventScroll: true });
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      setNativeValue(el, clear === false ? el.value + text : text);
    } else if (el.isContentEditable) {
      if (clear !== false) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.addRange(range);
        document.execCommand('delete');
      }
      if (!document.execCommand('insertText', false, text)) {
        el.textContent = (clear === false ? el.textContent : '') + text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
      }
    } else {
      throw new Error(`Element [${index}] <${el.tagName.toLowerCase()}> is not editable.`);
    }
    if (pressEnter) {
      fireKey(el, 'Enter');
      if (el.form && el.tagName === 'INPUT') {
        try { el.form.requestSubmit(); } catch (e) { /* no submit button / blocked */ }
      }
    }
    return `Typed "${text.slice(0, 80)}" into [${index}]${pressEnter ? ' and pressed Enter' : ''}.`;
  }

  const handlers = {
    ping: async () => 'pong',

    get_state: async (msg) => buildState(msg.includeText !== false, msg.maxText),

    get_text: async (msg) => ({ url: location.href, title: document.title, text: pageText(msg.maxChars || 20000) }),

    element_info: async (msg) => {
      const el = getEl(msg.index);
      await scrollIntoViewAndSettle(el);
      return { ...describeElement(el, msg.index), center: centerOf(el) };
    },

    click: async (msg) => {
      const el = getEl(msg.index);
      await scrollIntoViewAndSettle(el);
      const desc = elementText(el) || el.tagName.toLowerCase();
      fireMouseSequence(el);
      return `Clicked [${msg.index}] "${desc.slice(0, 80)}".`;
    },

    focus: async (msg) => {
      const el = getEl(msg.index);
      await scrollIntoViewAndSettle(el);
      el.focus({ preventScroll: true });
      if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && msg.clear) setNativeValue(el, '');
      return { center: centerOf(el), editable: el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' };
    },

    type: async (msg) => doType(msg.index, String(msg.text ?? ''), msg.clear, msg.pressEnter),

    select_option: async (msg) => {
      const el = getEl(msg.index);
      if (el.tagName !== 'SELECT') throw new Error(`Element [${msg.index}] is not a <select>.`);
      const target = String(msg.value).toLowerCase();
      const opt = Array.from(el.options).find(
        (o) => o.value.toLowerCase() === target || o.text.trim().toLowerCase() === target
      );
      if (!opt) {
        const available = Array.from(el.options).slice(0, 20).map((o) => o.text.trim()).join(' | ');
        throw new Error(`No option "${msg.value}". Available: ${available}`);
      }
      el.value = opt.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return `Selected "${opt.text.trim()}" in [${msg.index}].`;
    },

    press_key: async (msg) => {
      fireKey(document.activeElement || document.body, msg.key);
      return `Pressed ${msg.key}.`;
    },

    scroll: async (msg) => {
      if (typeof msg.index === 'number') {
        const el = getEl(msg.index);
        await scrollIntoViewAndSettle(el);
        return `Scrolled element [${msg.index}] into view.`;
      }
      const pages = Math.max(0.1, Math.min(msg.pages || 0.8, 10));
      const dir = msg.direction || 'down';
      if (dir === 'top') window.scrollTo({ top: 0, behavior: 'instant' });
      else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      else window.scrollBy({ top: (dir === 'up' ? -1 : 1) * window.innerHeight * pages, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 150));
      return `Scrolled ${dir}. Now at ${Math.round(window.scrollY)}px of ${document.documentElement.scrollHeight}px.`;
    },
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    const handler = handlers[msg && msg.type];
    if (!handler) return false;
    handler(msg)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }));
    return true; // async response
  });
})();
