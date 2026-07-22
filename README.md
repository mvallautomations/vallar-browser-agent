# Vallar Browser Agent (BYOK)

An open-source, Claude-in-Chrome-style browser agent packaged as a Chrome extension.
It lives in your browser's side panel, reads and understands the current page, and can
click, type, scroll, navigate, manage tabs, take screenshots, and complete multi-step
tasks autonomously — with a safety/permission layer modeled on Claude for Chrome.

**Bring Your Own Key (BYOK):** works with any OpenAI-compatible endpoint, so you can run
it entirely on FOSS models — Ollama, LM Studio, vLLM, llama.cpp server — or hosted
gateways like OpenRouter, Groq, and Together.

> Full documentation, provider setup guides, and the capability matrix are below
> (populated as the build lands — this is the initial scaffold commit).

## Layout

```
browser-agent/
├── manifest.json              # Chrome MV3 manifest
├── background/                # Service worker: agent loop, tools, LLM client
├── content/                   # Content script: DOM indexing + page actions
├── sidepanel/                 # Chat UI + BYOK settings
└── icons/
```

## Install (once built)

1. `chrome://extensions` → enable **Developer mode**
2. **Load unpacked** → select this `browser-agent/` folder
3. Open the side panel (toolbar icon), open Settings, pick a provider preset, paste
   your key (or none for local models), choose a model, save.
