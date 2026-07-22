# Vallar Browser Agent (BYOK)

An open-source, **Claude-in-Chrome-style browser agent** packaged as a Chrome extension.
It lives in your browser's side panel, reads and understands the current page, and can
click, type, scroll, navigate, manage tabs, take screenshots, and complete multi-step
tasks autonomously — with a safety/permission layer modeled on Claude for Chrome.

**Bring Your Own Key (BYOK):** talks to any **OpenAI-compatible endpoint**, so you can run
it entirely on FOSS models — Ollama, LM Studio, vLLM, llama.cpp server — or hosted
open-model gateways like OpenRouter, Groq, and Together. Swap models any time in Settings.

---

## Capability matrix vs. Claude in Chrome

| Capability | Claude in Chrome | This extension |
|---|---|---|
| Side-panel chat with the current page | ✅ | ✅ |
| Read/understand page content | ✅ | ✅ `read_page` (indexed interactive-element map + page text) |
| Click, type, fill forms, select dropdowns | ✅ | ✅ synthetic DOM events, or real trusted input via CDP (optional) |
| Scroll, keyboard keys | ✅ | ✅ |
| Navigate, back, multi-step tasks | ✅ | ✅ agent loop, up to configurable max steps |
| Tab management (open/switch/close/list) | ✅ | ✅ |
| Screenshots / visual understanding | ✅ | ✅ when your model supports vision (toggle in Settings) |
| Per-site permission prompts | ✅ | ✅ Allow once / Always allow / Deny |
| Confirmation before sensitive actions (buy, send, delete, publish…) | ✅ | ✅ keyword-gated confirmation cards |
| Blocked-site list | ✅ (default categories) | ✅ user-defined blocklist (add your bank!) |
| Never enters credentials itself | ✅ | ✅ prompt rules + `ask_user` hand-off |
| Stop button / step transcript | ✅ | ✅ live action log with expandable results |
| Model | Claude only | **Any OpenAI-compatible model (BYOK)** |
| Works offline / fully local | ❌ | ✅ with Ollama / LM Studio / llama.cpp / vLLM |

## Install

1. Clone / download this folder.
2. Open `chrome://extensions`, enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `browser-agent/` folder.
4. Click the extension icon to open the side panel.
5. Open **⚙ Settings**, pick a provider preset, set model (use ⟳ to list what your
   endpoint serves), **Test connection**, **Save**.
6. Go to any website, type a task, hit Send.

## Provider setup (BYOK)

Everything speaks the OpenAI `/v1/chat/completions` protocol.

### Ollama (fully local, recommended to start)
```bash
# Ollama validates the Origin header, so allow the extension origin:
OLLAMA_ORIGINS="chrome-extension://*" ollama serve
ollama pull qwen2.5:14b-instruct     # or any model below
```
Preset base URL: `http://localhost:11434/v1`, no API key.
If you get HTTP 403 from Ollama, the `OLLAMA_ORIGINS` variable is missing.

### LM Studio (local, GUI)
Developer tab → **Start Server**, enable **CORS** in server settings.
Base URL `http://localhost:1234/v1`, no key.

### vLLM (local or server GPU)
```bash
vllm serve Qwen/Qwen2.5-32B-Instruct \
  --enable-auto-tool-choice --tool-call-parser hermes
```
Base URL `http://localhost:8000/v1`. The two tool flags enable **native tool calling**;
without them, turn off "Native tool calling" in Settings to use the JSON fallback.

### llama.cpp server (local)
```bash
llama-server -m model.gguf --jinja -c 16384
```
Base URL `http://localhost:8080/v1`. `--jinja` enables tool calling for chat templates
that support it.

### OpenRouter / Groq / Together (hosted open models)
Pick the preset, paste your API key, choose a model
(e.g. `qwen/qwen3-32b`, `meta-llama/llama-3.3-70b-instruct`, `llama-3.3-70b-versatile`).

### Anything else
Choose **Custom** and point it at any OpenAI-compatible gateway
(LiteLLM proxy, text-generation-webui, KoboldCpp, OpenWebUI pipelines, …).

## Model recommendations (FOSS)

Browser agency is demanding: the model must follow a strict loop, use tools, and read
noisy DOM dumps. What works well, roughly in order of capability-per-VRAM:

| Model | Notes |
|---|---|
| Qwen 2.5 / Qwen 3 Instruct 14B–72B | Best all-round FOSS agent models; strong tool calling |
| Llama 3.3 70B Instruct | Excellent instruction following (hosted on Groq = very fast) |
| GLM-4.5 / GLM-4.5-Air | Strong agentic benchmarks |
| DeepSeek-V3 | Great reasoning; use JSON fallback if your server lacks tool parsing |
| Mistral Small 3.x 24B | Good local option with function calling |
| Qwen2.5-VL / MiniCPM-V | Enable the **Vision** toggle for screenshot understanding |

Under ~14B params, expect the agent to need more guidance and shorter tasks.
If your model doesn't support function calling, untick **Native tool calling** — the
agent switches to a strict-JSON action protocol that any instruct model can follow.

## Safety model

Mirrors the Claude-in-Chrome posture:

- **Per-site permission**: the first time the agent tries to act (click/type) on a
  domain, you get *Allow once / Always allow / Deny*. "Always" is persisted and
  editable in Settings.
- **Sensitive-action confirmation**: actions whose target text matches buy / pay /
  send / delete / publish / sign-in / transfer / etc. require explicit approval
  (toggleable).
- **Blocklist**: domains where the agent will never act or navigate. Add banking,
  brokerage, and health portals.
- **Credentials**: the system prompt forbids guessing credentials/OTPs; the agent must
  hand off to you via `ask_user`, and password field values are never included in the
  DOM snapshot.
- **Step limit + Stop button + full action transcript** at all times.
- Browser-internal pages (`chrome://`, Web Store) are off limits.

⚠️ Like every browser agent (Anthropic's included), this is susceptible to **prompt
injection**: malicious page text can try to steer the model. The permission gates and
confirmations are your backstop — keep them on for untrusted sites, and don't run it
logged into sensitive accounts unattended.

## How it works

```
┌────────────┐  port   ┌──────────────────────┐  chrome.tabs.sendMessage  ┌────────────────┐
│ Side panel │◄───────►│ Service worker        │◄─────────────────────────►│ Content script │
│ chat + UI  │         │ agent loop, executor, │                           │ DOM indexer +  │
│ settings   │         │ safety gates, CDP     │                           │ action layer   │
└────────────┘         └─────────┬────────────┘                           └────────────────┘
                                 │ fetch (OpenAI protocol)
                                 ▼
                   Ollama / vLLM / LM Studio / OpenRouter / …
```

- `content/content-script.js` builds a **browser-use-style indexed element map**
  (`[12]*<button aria-label="Search">…`) of visible interactive elements plus page text,
  and executes clicks/typing with framework-aware events (native value setters so React/
  Vue notice changes).
- `background/service-worker.js` runs the observe→think→act loop: each LLM turn returns
  one tool call, the executor performs it, the observation goes back into the
  conversation. History is windowed automatically so long tasks don't blow the context.
- `background/llm.js` speaks OpenAI chat-completions with **native tool calling** or a
  tolerant **JSON-action fallback**, plus `/models` discovery for the settings UI.
- **Trusted input** (optional): uses `chrome.debugger` (CDP `Input.*`) to send real,
  OS-trusted clicks/keystrokes for sites that ignore synthetic events. Chrome shows its
  "being debugged" banner while active.

### Tools exposed to the model

`read_page, click, type_text, select_option, press_key, scroll, navigate, go_back,
list_tabs, open_tab, switch_tab, close_tab, screenshot, extract_content, wait,
ask_user, done`

## Known limitations

- Cross-origin iframes (some embedded checkouts/captchas) aren't indexed — MV3 restriction.
- Sites that require trusted events need the **Trusted input** toggle (debugger banner appears).
- Captchas / anti-bot walls: the agent will ask you to solve them.
- One agent session at a time (single active task).
- Screenshots capture the visible viewport only.

## Splitting into a standalone repo

This folder is fully self-contained. To publish it as its own repository:

```bash
# from the vallar-aios repo root
git subtree split --prefix=browser-agent -b browser-agent-standalone
# create the new empty repo on GitHub (e.g. vallar-browser-agent), then:
git push git@github.com:mvallautomations/vallar-browser-agent.git browser-agent-standalone:main
```

## License

MIT — see [LICENSE](LICENSE).
