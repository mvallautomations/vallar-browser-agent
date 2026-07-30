# handlit Agent Architect (BYOK)

A Chrome side-panel **research agent** for chat-agent designers. Point it at a
prospective client's website; it studies their pages and social links, finds the
gaps in how customers reach them, and designs a custom chat agent — support,
receptionist, booking, or lead-capture — matched to that business's brand.
The output is a clean, copyable **blueprint report**: persona, knowledge base,
intents with sample dialogues, scripts, integrations, KPIs, and a
ready-to-deploy system prompt.

**Bring Your Own Key (BYOK):** runs on any OpenAI-compatible endpoint — fully
local via Ollama / LM Studio / vLLM / llama.cpp, or hosted open models via
OpenRouter / Groq / Together. Swap models any time in settings.

Built by [handlit](https://handlit.app) — I design custom chat agents for
businesses that still make customers wait.

## What it does

| Quick action | What you get |
|---|---|
| audit this site | A plain-language gap report: what contact options the business has, what's missing, and which agent type would help most |
| design chat agent | The full blueprint: brand-matched persona, knowledge-base outline from their real content, top intents with sample conversations, greeting/fallback/hand-off scripts, integrations, KPIs, and a complete system prompt |
| brand voice scan | A reusable brand voice profile: tone, vocabulary, recurring phrases, values |
| outreach pitch | A short, specific, no-jargon outreach message referencing what the research found |

Sample deliverables live in [docs/case-studies](docs/case-studies) — five
demonstration blueprints across the service verticals this workflow targets.

## The research workflow it runs

1. **Discover** — reads the client's site: services, prices, hours, and every way a customer can currently reach them; checks for existing chat/booking.
2. **Harvest** — follows About/Services/FAQ/Contact pages, opens linked social pages in tabs, collects brand voice + FAQ material + review themes.
3. **Assess** — picks the agent type (support / receptionist / booking / lead-capture) and pinpoints where the business loses customers today.
4. **Design** — drafts the full agent blueprint matched to the harvested brand voice.
5. **Deliver** — renders the report as a formatted card you copy straight into a proposal, a build, or a LinkedIn case study.

Research is read-mostly by design: the agent navigates and reads; it never
submits forms, messages anyone, or signs into anything on its own.

## Install

1. Clone this repo:
   ```bash
   git clone https://github.com/mvallautomations/handlit-agent-architect.git
   ```
2. Open `chrome://extensions`, enable **Developer mode** (top right).
3. Click **Load unpacked** and select the cloned folder (the one containing `manifest.json`).
4. Click the extension icon to open the side panel; it opens settings on first run.
5. Pick a provider preset, set your model (use **list** to see what your endpoint serves), **test connection**, **save**.
6. Open a client's website, hit a quick action, send.

## Provider setup (BYOK)

Everything speaks the OpenAI `/v1/chat/completions` protocol.

### Ollama (fully local, recommended to start)
```bash
# Ollama validates the Origin header, so allow the extension origin:
OLLAMA_ORIGINS="chrome-extension://*" ollama serve
ollama pull qwen2.5:14b-instruct
```
Preset base URL: `http://localhost:11434/v1`, no API key.
HTTP 403 from Ollama means the `OLLAMA_ORIGINS` variable is missing.

### LM Studio (local, GUI)
Developer tab → **Start Server**, enable **CORS** in server settings.
Base URL `http://localhost:1234/v1`, no key.

### vLLM (local or server GPU)
```bash
vllm serve Qwen/Qwen2.5-32B-Instruct \
  --enable-auto-tool-choice --tool-call-parser hermes
```
Base URL `http://localhost:8000/v1`. The two tool flags enable native tool
calling; without them, turn off "Native tool calling" in settings to use the
JSON fallback.

### llama.cpp server (local)
```bash
llama-server -m model.gguf --jinja -c 16384
```
Base URL `http://localhost:8080/v1`.

### OpenRouter / Groq / Together (hosted open models)
Pick the preset, paste your API key, choose a model
(e.g. `qwen/qwen3-32b`, `meta-llama/llama-3.3-70b-instruct`, `llama-3.3-70b-versatile`).

### Anything else
Choose **Custom** and point it at any OpenAI-compatible gateway.

### Model guidance
Research + structured report writing wants a strong instruct model: Qwen 2.5/3
14B+ locally, or Llama 3.3 70B / GLM-4.5 hosted. Models without function
calling work via the JSON fallback (untick "Native tool calling"). Multimodal
models (Qwen2.5-VL, MiniCPM-V) can use the screenshot tool — enable **Vision**.

## Safety model

- **Per-site permission**: first action on any domain asks Allow once / Always / Deny.
- **Sensitive-action confirmation**: anything matching buy / send / delete / publish / sign-in asks first, always.
- **Blocklist**: domains the agent will never touch (add banking and health portals).
- **Credential rule**: the agent never guesses logins or codes — it hands off to you.
- **Step cap, stop button, full live transcript** of every action and result.
- Like every browser agent, page text can attempt prompt injection; the gates above are the backstop. Keep them on for unfamiliar sites.

## Architecture (for the curious)

Chrome MV3 extension: a content script indexes visible interactive elements
(browser-use style `[n]<tag>` maps) and executes DOM actions; a service worker
runs the observe → think → act loop against your LLM endpoint with automatic
context-window management; the side panel renders the transcript, permission
cards, and blueprint reports. Optional trusted-input mode uses `chrome.debugger`
for OS-level clicks on sites that ignore synthetic events.

Tools exposed to the model:
`read_page, click, type_text, select_option, press_key, scroll, navigate,
go_back, list_tabs, open_tab, switch_tab, close_tab, screenshot,
extract_content, wait, ask_user, deliver_report, done`

## Portfolio docs

- [docs/case-studies](docs/case-studies) — five sample blueprints (demonstration builds, clearly labeled)
- [docs/OFFER.md](docs/OFFER.md) — the productized service ladder these workflows feed
- [docs/LINKEDIN.md](docs/LINKEDIN.md) — positioning kit: headline, about, post templates

## License

MIT — see [LICENSE](LICENSE).
