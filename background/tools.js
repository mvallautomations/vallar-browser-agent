// Tool definitions exposed to the LLM, in OpenAI function-calling format.
// The executor lives in service-worker.js; this module is schema only.

export const TOOL_DEFS = [
  {
    name: 'read_page',
    description:
      'Read the current page: URL, title, scroll position, an indexed list of interactive elements ' +
      '(use these indices with click/type_text/select_option), and the visible page text. ' +
      'Call this after any navigation or page change — element indices from before are stale.',
    parameters: {
      type: 'object',
      properties: {
        include_text: { type: 'boolean', description: 'Include page text content (default true).' },
      },
    },
  },
  {
    name: 'click',
    description: 'Click an interactive element by its index from read_page.',
    parameters: {
      type: 'object',
      properties: { index: { type: 'integer', description: 'Element index from read_page.' } },
      required: ['index'],
    },
  },
  {
    name: 'type_text',
    description:
      'Type text into an input, textarea or contenteditable element by index. ' +
      'Replaces existing content unless clear=false. Set press_enter=true to submit (e.g. search boxes).',
    parameters: {
      type: 'object',
      properties: {
        index: { type: 'integer' },
        text: { type: 'string' },
        clear: { type: 'boolean', description: 'Clear the field first (default true).' },
        press_enter: { type: 'boolean', description: 'Press Enter after typing (default false).' },
      },
      required: ['index', 'text'],
    },
  },
  {
    name: 'select_option',
    description: 'Select an option in a <select> dropdown by option value or visible label.',
    parameters: {
      type: 'object',
      properties: { index: { type: 'integer' }, value: { type: 'string' } },
      required: ['index', 'value'],
    },
  },
  {
    name: 'press_key',
    description: 'Press a keyboard key on the focused element. Keys: Enter, Tab, Escape, Backspace, Delete, ArrowUp/Down/Left/Right, PageUp, PageDown, Home, End, or a single character.',
    parameters: {
      type: 'object',
      properties: { key: { type: 'string' } },
      required: ['key'],
    },
  },
  {
    name: 'scroll',
    description: 'Scroll the page (direction: up/down/top/bottom, pages: how many viewport-heights) or scroll a specific element index into view.',
    parameters: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'] },
        pages: { type: 'number', description: 'Viewport-heights to scroll (default 0.8).' },
        index: { type: 'integer', description: 'If set, scroll this element into view instead.' },
      },
    },
  },
  {
    name: 'navigate',
    description: 'Navigate the current tab to a URL. Use full URLs (https://…). For searches prefer a search engine URL like https://duckduckgo.com/?q=…',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
    },
  },
  {
    name: 'go_back',
    description: 'Go back one step in the tab history.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'list_tabs',
    description: 'List open browser tabs with their ids, titles and URLs.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'open_tab',
    description: 'Open a new tab at the given URL and make it the agent\'s active tab.',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
    },
  },
  {
    name: 'switch_tab',
    description: 'Switch the agent\'s focus (and browser focus) to another tab by id from list_tabs.',
    parameters: {
      type: 'object',
      properties: { tab_id: { type: 'integer' } },
      required: ['tab_id'],
    },
  },
  {
    name: 'close_tab',
    description: 'Close a tab by id.',
    parameters: {
      type: 'object',
      properties: { tab_id: { type: 'integer' } },
      required: ['tab_id'],
    },
  },
  {
    name: 'screenshot',
    description: 'Capture a screenshot of the visible part of the current tab. Only useful if the model supports vision; otherwise prefer read_page.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'extract_content',
    description: 'Extract a large amount of readable text from the current page (more than read_page includes). Use for summarising articles or scraping data.',
    parameters: {
      type: 'object',
      properties: { max_chars: { type: 'integer', description: 'Max characters (default 20000).' } },
    },
  },
  {
    name: 'wait',
    description: 'Wait for the page to settle (e.g. after triggering a slow load). Max 30 seconds.',
    parameters: {
      type: 'object',
      properties: { seconds: { type: 'number' } },
      required: ['seconds'],
    },
  },
  {
    name: 'ask_user',
    description:
      'Pause and ask the user a question — for credentials/logins (NEVER type guessed credentials), ' +
      'missing details, or a decision you cannot make. The user\'s answer is returned to you.',
    parameters: {
      type: 'object',
      properties: { question: { type: 'string' } },
      required: ['question'],
    },
  },
  {
    name: 'deliver_report',
    description:
      'Deliver a formatted markdown report to the user — your primary deliverable. Use for site audits, ' +
      'brand voice profiles, and chat-agent blueprints. Renders as a copyable card in the panel. ' +
      'Write in plain language for a non-technical business owner; use # / ## headings, bullet lists, and **bold**.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short report title, e.g. "Chat Agent Blueprint — Berns Dental".' },
        markdown: { type: 'string', description: 'Full report body in markdown.' },
      },
      required: ['title', 'markdown'],
    },
  },
  {
    name: 'done',
    description: 'Finish the task with a 2-3 sentence summary. Deliver full findings via deliver_report first; set success=false if you could not complete the study.',
    parameters: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
        summary: { type: 'string' },
      },
      required: ['success', 'summary'],
    },
  },
];

/** Tools that act on the page and therefore require per-site permission. */
export const ACTING_TOOLS = new Set(['click', 'type_text', 'select_option', 'press_key']);

/** OpenAI tools payload. */
export function openAiTools() {
  return TOOL_DEFS.map((t) => ({ type: 'function', function: t }));
}

/** Plain-text tool docs for models without native tool calling (JSON mode). */
export function toolDocsText() {
  return TOOL_DEFS.map((t) => {
    const props = t.parameters.properties || {};
    const args = Object.keys(props)
      .map((k) => {
        const p = props[k];
        const req = (t.parameters.required || []).includes(k) ? '' : '?';
        return `${k}${req}: ${p.type}${p.enum ? ' (' + p.enum.join('|') + ')' : ''}`;
      })
      .join(', ');
    return `- ${t.name}(${args}) — ${t.description}`;
  }).join('\n');
}
