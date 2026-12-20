# MindLoom

**Free local AI on your computer. Free forever. No API key. No account.**

![MindLoom](docs/screenshots/hero.png)

One AI that just works on your desktop: chat, deep thinking, image understanding, free web search, free image creation, memory, projects, artifacts, a built-in browser, and an Agent mode that can work with your files and connected tools — always asking before anything consequential. Internet is only needed for the first model download and optional web search — after that, chat, thinking and images work **offline**, on your computer only.

## Download

Get the latest version from [Releases](https://github.com/Makerxm800/MindLoom/releases):

| Your computer | Download |
|---|---|
| Windows (installer) | `MindLoom-*-x64-setup.exe` |
| Windows (portable, no install) | `MindLoom-*-x64-portable.exe` — your chats/settings travel in a `MindLoom-data` folder beside the exe |
| Mac, Apple Silicon (M1/M2/M3/M4) | `MindLoom-*-arm64-mac.dmg` (or the `.zip`) |
| Mac, Intel | `MindLoom-*-x64-mac.dmg` (or the `.zip`) |
| Linux (any distro) | `MindLoom-*-x64.AppImage` |
| Linux (Debian/Ubuntu) | `MindLoom-*-x64.deb` |

## First run (one time, free)

1. Install the free [Ollama](https://ollama.com/download) app — no account needed. If Ollama is installed but not running, MindLoom starts it for you.
2. Open MindLoom and click **"Download my free AI"**. The default AI is **Qwen3-VL 4B** (one-time 3.3 GB download, about 8 GB RAM). It sees images, thinks deeply and chats.
3. Chat. Offline, free, private.

Want more models? The **Models** page has a free catalog (smaller/faster, bigger/stronger, code models…) with one-click downloads.

## Providers (optional)

The default AI is free and local — no key ever. If you want, **Settings → Providers** also lists other places to run AI, and you can switch in the top bar:

- **Free local, no key:** Ollama (default), LM Studio (including LM Link machines), Jan, or any custom OpenAI-compatible server
- **Free tier, your free key:** OpenRouter (free models), Groq, Google Gemini, Hugging Face
- **Your own API key:** Anthropic Claude, OpenAI, DeepSeek, Mistral AI, xAI Grok, Together AI

Keys are saved only on your computer and sent only to that provider. Claude/OpenAI-style providers are paid by those companies — they are optional extras, never needed for the free AI.

## What it can do

- **Chat** with streaming answers, markdown, code blocks and tables
- **Deep thinking** — watch the AI reason step by step (collapsible)
- **Image understanding** — attach, drag-and-drop or paste (Ctrl+V) a photo and ask about it
- **Screenshot** — one click captures your screen into the chat so the AI can see it (asks first; on macOS you may need to allow Screen Recording, on Linux/Wayland capture can be blocked by the system — MindLoom says so honestly instead of faking it)
- **Files** — attach text/code files and ask questions about them
- **Free web search** — fresh answers with sources, no API key. Tap a source to open it in the built-in browser
- **Built-in browser** — tabs, address bar (address or search words), back/forward/reload, "Ask AI about this page", open in your normal browser. Isolated storage, clearable in Settings. Some sites block embedded browsers/logins (for example Google sign-in)
- **Free image creation** — describe it, get an image (free online Pollinations service)
- **Voice** — read answers aloud; dictate where your system supports it
- **Memory** — say "remember that …" and the AI remembers it in every chat; "forget …" removes it. Only what you save, stored locally, editable in Settings. Nothing is collected silently
- **Projects** — group chats with their own instructions, knowledge files and a linked folder for Agent mode. Deleting a project keeps its chats
- **Artifacts** — big standalone results (web pages, code, documents, SVG, data) open in a side panel with preview/code, versions, copy and save. HTML previews run sandboxed with no internet and no access to MindLoom or your files
- **Saved prompts** — built-in starters plus your own, one tap to insert
- **Your assistant, your way** — name, personality presets (Coder, Teacher, Writer, Custom), creativity, context size, themes, accent colours, calm motion
- **Chats** — history, search, pin, rename, export as Markdown (artifacts included)
- **Software updates** — Settings → Software updates → **Check for updates** (plus an automatic-check toggle). MindLoom opens the download page; it never installs anything by itself

![Chat with deep thinking](docs/screenshots/chat.png)
![Agent mode](docs/screenshots/agent.png)
![Artifacts](docs/screenshots/artifacts.png)
![Built-in browser](docs/screenshots/browser.png)
![Models](docs/screenshots/models.png)
![Settings](docs/screenshots/settings.png)
![Providers](docs/screenshots/providers.png)
![Connectors](docs/screenshots/connectors.png)

## Agent mode

Switch **Chat | Agent** at the top. Chat is normal conversation (tools off). Agent lets the AI use tools, step by step, with activity chips and a stop button:

- **Read-only tools run automatically** inside allowed folders (Documents, Downloads, Desktop, your project folder, plus folders you add): search files/code, read files, list folders, git status/diff, system info, browser read
- **Anything consequential asks you first** — writing/editing/creating files (edits show a diff; overwriting asks twice), opening apps/pages/files, screenshots, and **running commands**: commands run only in the picked project folder, the exact command is shown and confirmed *every time* (no always-allow), with a timeout and output cap. Output goes back to the AI so it can fix errors and ask to re-run
- **Coding tasks**: pick a project folder and ask for a fix or feature. The AI searches, reads, edits (with your confirmation) and runs your tests (with your confirmation)
- **Browser tools**: open/read/click/type/scroll/screenshot in the built-in browser. Form submits, purchases and sign-in actions ask first, and the AI **never types passwords, one-time codes or payment details** — if a page needs login, it stops and you log in yourself in the panel. Downloads always ask where to save
- Every tool category has a **Settings toggle** (files read/write, commands, browser, screenshots, clipboard, open apps/links, max steps…). Confirmation safety for writes and commands is always on and cannot be turned off

Honest limit: a local 4B model agent is helpful for small tasks but **weaker than Claude Code or big cloud agents**. For stronger coding, download `qwen2.5-coder` on the Models page or use a provider key. Local-model browsing is weaker than cloud agents too.

## Connectors

**Settings → Connectors** gives the AI extra tools in Agent mode:

- **Built-in (no account):** Filesystem, Web Browser, Web Search, Memory, Screenshot — these mirror the Settings toggles
- **Roblox Studio (one-click preset, Windows/Mac):** let the AI work in Studio through its built-in MCP server — read/edit scripts, explore the game tree, run Luau, playtest and more (exact tools come from Studio). Setup:
  1. Open Roblox Studio and open your place
  2. Open the **Assistant** panel → **…** menu → **Manage MCP Servers**
  3. Turn on **"Enable Studio as MCP server"** and keep Studio open
  4. In MindLoom: Settings → Connectors → Roblox Studio → **Connect** (the correct launch command for your system is filled in automatically) → **Test connection**
  
  Confirm-every-tool-call is on by default because Roblox tools can change your place. Roblox Studio does not run on Linux, so the preset is honestly unavailable there. If Studio or its MCP server is not running, Test says so — MindLoom never pretends it is connected
- **Filesystem (MCP preset):** the official MCP filesystem server for one folder you pick, via `npx` (downloads on first run, Node.js required)
- **GitHub (read-only):** paste a personal access token — list repos, read repo files, list issues/PRs, search code. MindLoom never writes to GitHub
- **Notion (read-only):** paste an integration token — search pages shared with the integration and read page text
- **Slack:** paste a bot/user token — list channels, read recent messages; sending a message asks you to confirm the exact text every time
- **Custom MCP servers:** add any Model Context Protocol server by stdio command + args + env, or HTTP URL. Tools are discovered automatically and appear in Agent mode; confirm-every-call is on by default for custom servers, and secret env values are masked in the editor. Only add servers you trust — a stdio server runs a command on your computer
- **Google Drive / Gmail / Calendar** need Google OAuth app credentials MindLoom does not have, so there is no fake Connect button. If you run a Google MCP server yourself, add it as a custom MCP server

Tokens are saved only on your computer and sent only to that service.

## Privacy

Your chats, memories, projects, settings, tokens and the AI model stay on your computer. Nothing is sent anywhere unless you turn on web search, browse, create an image, download a model, use a provider/connector you connected, or check for updates. The built-in browser has its own isolated storage you can clear in Settings. No tracking, no telemetry, no account.

## Build from source

```bash
npm install
npm start        # run the app
npm test         # unit tests
npm run smoke    # automated UI test against a mock Ollama
npm run dist     # build installers for your OS
```

Built with Electron + [Ollama](https://ollama.com). MIT licensed — free for everyone.
