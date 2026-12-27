# MindLoom

**Free local AI on your computer. Free forever. No API key. No account.**

![MindLoom](docs/screenshots/hero.png)

MindLoom is a desktop AI app that runs on **your** computer. Chat, deep thinking, image understanding, free web search, memory, projects, skills, artifacts, a built-in browser, connectors for your other apps, and an Agent mode that can work with your files — always asking before anything consequential.

Two ways to run models, both free and offline after download:

- **Built-in models** run inside MindLoom itself — no other app needed.
- **Ollama models** use the free Ollama app — the default AI (Qwen3-VL 4B) sees images and thinks deeply.

Your chats, settings, memories and tokens stay on your computer. Internet is only needed for model downloads and the optional online features (web search, image creation, connectors, update checks).

## Download

Get the latest version from [Releases](https://github.com/Makerxm800/MindLoom/releases):

| Your computer | File | What it is |
|---|---|---|
| Windows | `MindLoom-*-x64-setup.exe` | Normal installer |
| Windows | `MindLoom-*-x64-portable.exe` | Portable — no install; your data travels in a `MindLoom-data` folder beside the exe |
| Mac, Apple Silicon (M1/M2/M3/M4) | `MindLoom-*-arm64-mac.dmg` (or `.zip`) | For Apple-chip Macs |
| Mac, Intel | `MindLoom-*-x64-mac.dmg` (or `.zip`) | For Intel Macs |
| Linux (any distro) | `MindLoom-*-x64.AppImage` | Make it executable, then run it |
| Linux (Debian/Ubuntu) | `MindLoom-*-x64.deb` | Install with your package manager |

MindLoom is not code-signed yet, so Windows SmartScreen / macOS Gatekeeper may warn on first open. On Windows choose **More info → Run anyway**; on macOS right-click the app → **Open**.

## First run (free, one time)

**Easiest — built-in models, nothing else to install:**

1. Open MindLoom → **Models**.
2. In **Built-in models (no Ollama needed)**, download **Qwen3 4B** (recommended) or a smaller one.
3. Chat. It runs inside MindLoom on your graphics card (WebGPU), offline after the download.

**Or the default AI with Ollama (sees images, thinks deeply):**

1. Install the free [Ollama](https://ollama.com/download) app — no account. If Ollama is installed but not running, MindLoom starts it for you.
2. Open MindLoom and click **"Download my free AI"** — Qwen3-VL 4B, a one-time 3.3 GB download, about 8 GB RAM.
3. Chat. Offline, free, private.

## Built-in models (no Ollama)

Download more free models that run **inside MindLoom** — no Ollama or any other integration. Each card on the Models page says honestly what the model can and cannot do:

- **SmolLM2 360M / Llama 3.2 1B & 3B** — small, fast everyday chat
- **Qwen3 1.7B / 4B / 8B** — deep thinking (4B is the recommended built-in)
- **Qwen2.5 3B** — good small code helper
- **Phi-3.5 Vision** — the built-in model that can see attached images
- **Hermes 3 Llama 8B** — the built-in model that supports Agent tools
- **DeepSeek-R1 7B** — reasoning specialist

Download with progress, cancel, delete, use, or make one your default AI. The **Downloaded on this PC** section at the top of the Models page lists every model on your computer — all Ollama models (even ones you pulled yourself that are not in the catalog) and built-in models — with size and a **Delete** button that frees the space and safely switches your default/in-use model to another downloaded one. Switch any time with the **Provider** picker at the top (**MindLoom Built-in**). Built-in models need WebGPU; if your GPU has no shader-f16, MindLoom automatically downloads the f32 version instead, and if WebGPU is missing entirely it switches you to the Ollama AI — no dead warning screens. The **Download MindLoom AI** button checks prerequisites first (starts Ollama if installed, guides the one-time install/update if needed), then downloads with progress and plain-words retry on errors.

## What it can do

- **Chat** — streaming answers, markdown, code blocks and tables
- **Chat tabs** — browser-style tabs across the top: pin tabs, group them with names and colours, collapse groups, drag to reorder, right-click for options. Tabs, groups and pins are remembered
- **Deep thinking + Effort** — watch the AI reason step by step (collapsible). The **Effort** button (Fast / Balanced / Deep) controls how hard thinking models work; buttons a model cannot do (thinking, images, Agent tools, Effort) turn off with the reason on hover — for Ollama, built-in and provider models alike. Web search and Create image are MindLoom features and work with any model
- **Themes** — tap the round theme button beside the gear: **Dark** (really dark), **Light**, or **Device**, plus MindLoom accent themes. Compact desktop UI, smooth animations everywhere
- **Image understanding** — attach, drag-and-drop or paste (Ctrl+V) a photo and ask about it; one-click screenshot too
- **Files** — attach text/code files and ask questions about them
- **Skills** — instruction packs you turn on per chat: Code Helper, Roblox Luau, Writing, Research, Study / Teacher, Image Prompts, GitHub Helper, plus your own custom skills (create, import/export `.md`). Use the Skills button in the composer or type `/skill code`
- **Memory** — say "remember that …" and the AI remembers it in every chat; "forget …" removes it. Only what you save, stored locally, editable in Settings
- **Projects** — group chats with their own instructions, knowledge files and a linked folder for Agent mode
- **Artifacts** — big results (web pages, code, documents) open in a side panel with preview, versions and save. HTML previews run sandboxed, with no internet and no access to MindLoom or your files
- **Free web search** — fresh answers with sources, no API key
- **Built-in browser** — tabs, address bar, "Ask AI about this page", isolated storage you can clear. Some sites block embedded browsers/logins (for example Google sign-in) — open those in your normal browser
- **Free image creation** — describe it, get an image (free online Pollinations service, labelled as online)
- **Voice** — read answers aloud; dictate where your system supports it
- **Saved prompts** — built-in starters plus your own, one tap to insert
- **Settings popup** — tap the tiny round gear button at the bottom of the sidebar and settings pop up over the app (no settings tab): left menu and search inside the popup — Assistant, Models & Providers, Agent, Browser, Connectors, Skills, Memory, Appearance, Voice, Updates, About. Close with the ✕, Esc, or clicking outside
- **Software updates** — Settings → Updates → **Check for updates**. MindLoom opens the download page; it never installs anything by itself

![Chat with tabs and deep thinking](docs/screenshots/chat.png)
![Built-in models — no Ollama needed](docs/screenshots/models.png)
![Settings popup](docs/screenshots/settings.png)
![Skills](docs/screenshots/skills.png)

## Agent mode

Switch **Chat | Agent** at the top. Chat is normal conversation (tools off). Agent lets the AI use tools, step by step, with activity chips and a stop button:

- **Read-only tools run automatically** inside allowed folders (Documents, Downloads, Desktop, your project folder, plus folders you add): search files/code, read files, list folders, git status/diff, system info, browser read
- **Anything consequential asks you first** — writing/editing files (edits show a diff; overwriting asks twice), opening apps/pages, screenshots, sending messages/email, creating calendar events, and **running commands**: commands run only in the picked project folder, the exact command is shown and confirmed *every time* (no always-allow)
- **Coding tasks** — pick a project folder and ask for a fix or feature. The AI searches, reads, edits (with your confirmation) and runs your tests (with your confirmation)
- **Browser tools** — open/read/click/type/scroll in the built-in browser. Submits, purchases and sign-in actions ask first, and the AI **never types passwords, one-time codes or payment details**
- Every tool category has a **Settings toggle**. Confirmation safety for writes and commands is always on and cannot be turned off

Honest limit: a local model agent is helpful for small tasks but **weaker than Claude Code or big cloud agents**. For stronger coding, download `qwen2.5-coder` on the Models page or add a provider key.

![Agent mode](docs/screenshots/agent.png)
![Artifacts](docs/screenshots/artifacts.png)
![Built-in browser](docs/screenshots/browser.png)
![Free web search with sources](docs/screenshots/web-search.png)

## Connectors

**Settings → Connectors** is the connectors centre: search, categories, clean cards, and a connect window for each one with steps, permissions, its tools, test and disconnect. Connectors give the AI extra tools in Agent mode. Tokens are saved only on this computer and sent only to that service.

- **Built-in (no account):** Filesystem, Web Browser, Web Search, Memory, Screenshot
- **Google — Gmail, Drive, Calendar:** real Google sign-in with **your own free Google Cloud OAuth client** (MindLoom has no Google credentials, so nothing is faked). The connect window walks you through it: create a Google Cloud project, enable the Gmail/Drive/Calendar APIs, create a **Desktop app** OAuth client, paste the Client ID + secret, press Connect and approve in your browser. Then the AI can search/read email, search/read Drive files, and list calendar events; sending email and creating events always ask you first
- **GitHub (read-only):** paste a personal access token — list repos, read files, issues and pull requests, search code. MindLoom never writes to GitHub
- **Notion (read-only):** search and read pages shared with your integration
- **Slack:** list channels, read messages; sending asks you to confirm the exact text every time
- **Discord:** bot token — read channels in servers your bot is in; sending asks first, every time
- **Roblox Studio (Windows/Mac):** work in Studio through its built-in MCP server. Setup:
  1. Open Roblox Studio and open your place
  2. Open the **Assistant** panel → **…** menu → **Manage MCP Servers**
  3. Turn on **"Enable Studio as MCP server"** and keep Studio open
  4. In MindLoom: Settings → Connectors → Roblox Studio → **Connect** (the launch command for your system is filled in automatically) → **Test connection**

  Roblox Studio does not run on Linux, so the preset is honestly unavailable there
- **Filesystem (MCP preset):** the official MCP filesystem server for one folder you pick, via `npx` (downloads on first run, Node.js required)
- **Custom MCP servers:** add any Model Context Protocol server by stdio command or HTTP URL. Tools are discovered automatically; confirm-every-call is on by default. Only add servers you trust — a stdio server runs a command on your computer

![Connectors centre](docs/screenshots/connectors.png)

## Providers (optional)

The default AI and built-in models are free and local — no key ever. If you want, **Settings → Models & Providers** also lists other places to run AI, switchable in the top bar:

- **Free local, no key:** MindLoom Built-in, Ollama (default), LM Studio (including LM Link machines), Jan, any custom OpenAI-compatible server
- **Free tier, your free key:** OpenRouter (free models), Groq, Google Gemini, Hugging Face
- **Your own API key:** Anthropic Claude, OpenAI, DeepSeek, Mistral AI, xAI Grok, Together AI

Keys are saved only on your computer and sent only to that provider. Claude/OpenAI-style providers are paid by those companies — optional extras, never needed for the free AI.

![Providers](docs/screenshots/providers.png)

## Honest limits

- Local models are **weaker than Claude / ChatGPT-class cloud models**, especially for big coding tasks. They are free, private and offline — that is the trade
- Built-in models need **WebGPU** (a reasonably modern graphics card/driver). Without it, use the Ollama AI, which works on CPU too
- Most built-in models are **text-only** — only Phi-3.5 Vision sees images, only Hermes 3 supports Agent tools. Each model card says so
- Google connectors need **your own Google Cloud OAuth client** (free, about 5 minutes, steps in the app) — MindLoom cannot ship Google credentials
- **PDF files are not supported yet** — copy the text into a `.txt` file or paste it into the message
- Builds are **unsigned/unnotarized** for now, so your OS may warn on first open (see Download above)
- Screenshots can be blocked by macOS Screen Recording permission or Linux/Wayland — MindLoom says so honestly instead of faking it

## Privacy

Your chats, memories, projects, skills, settings, tokens and AI models stay on your computer. Nothing is sent anywhere unless you turn on web search, browse, create an image, download a model, use a provider/connector you connected, or check for updates. The built-in browser has its own isolated storage you can clear in Settings. No tracking, no telemetry, no account.

## Build from source

```bash
npm install
npm start        # run the app
npm test         # unit tests
npm run smoke    # automated UI test against a mock Ollama
npm run dist     # build installers for your OS
```

Built with Electron, [WebLLM](https://github.com/mlc-ai/web-llm) for built-in models, and [Ollama](https://ollama.com) for the default AI. MIT licensed — free for everyone.
