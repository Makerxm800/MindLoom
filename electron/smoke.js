'use strict';
/* Automated smoke test driver. Only runs when MINDLOOM_SMOKE=1 (never in normal use).
   Drives the real UI against a mock Ollama server started by tools/smoke.js. */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const SHOTS = process.env.MINDLOOM_SHOTS || '';
const results = [];
const consoleErrors = [];

function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  console.log((ok ? 'SMOKE_OK ' : 'SMOKE_FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


// Docs screenshot mode (MINDLOOM_DOCS_SHOTS=1): clean seeded data, real UI.
async function docsRun(win) {
  const wc = win.webContents;
  const js = (code) => wc.executeJavaScript(code, true);
  const dir = process.env.MINDLOOM_SHOTS;
  fs.mkdirSync(dir, { recursive: true });
  async function waitFor(code, timeoutMs) {
    const start = Date.now();
    for (;;) {
      try { if (await js(code)) return true; } catch { /* loading */ }
      if (Date.now() - start > (timeoutMs || 20000)) return false;
      await sleep(250);
    }
  }
  async function shot(name) {
    await sleep(600);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(dir, name), img.toPNG());
    console.log('DOCS_SHOT ' + name);
  }
  async function shotScreen(name) {
    await sleep(800);
    try {
      const { desktopCapturer, screen } = require('electron');
      const display = screen.getPrimaryDisplay().size;
      const sources = await desktopCapturer.getSources({
        types: ['screen'], thumbnailSize: { width: display.width, height: display.height }
      });
      const thumb = sources[0] && sources[0].thumbnail;
      if (thumb && !thumb.isEmpty()) {
        const bounds = win.getBounds();
        const cropped = thumb.crop({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
        fs.writeFileSync(path.join(dir, name), cropped.toPNG());
        console.log('DOCS_SHOT ' + name + ' (screen)');
        return;
      }
    } catch (err) {
      console.log('DOCS_SHOT screen capture failed, falling back: ' + err.message);
    }
    await shot(name);
  }
  win.setPosition(0, 0);
  win.setSize(1440, 900);
  await waitFor('!!window.__mindloom');
  await waitFor("window.__mindloom.state().ollama === 'connected'");
  const now = Date.now();
  const seed = {
    settings: { onboarded: true, assistantName: 'Free AI Assistant', agentProjectFolder: '/home/you/my-app' },
    projects: [
      { id: 'p-game', name: 'My Roblox game', color: 'teal', icon: 'game', instructions: '', knowledge: [], linkedFolder: '', createdAt: now, updatedAt: now },
      { id: 'p-web', name: 'Website ideas', color: 'violet', icon: 'globe', instructions: '', knowledge: [], linkedFolder: '', createdAt: now, updatedAt: now }
    ],
    memories: [{ id: 'm1', text: 'My favourite colour is teal', createdAt: now, updatedAt: now }],
    chats: [
      {
        id: 'c-sky', projectId: '', artifacts: [], title: 'Explain why the sky is blue, simply.',
        pinned: false, createdAt: now, updatedAt: now + 3000,
        messages: [
          { role: 'user', content: 'Explain why the sky is blue, simply.', ts: now },
          {
            role: 'assistant', model: 'qwen3-vl:4b', ts: now,
            thinking: 'The user wants a simple explanation. Sunlight, air molecules, Rayleigh scattering — blue light has a shorter wavelength, so it scatters much more than red.',
            content: 'Great question! Sunlight looks white, but it is really many colours mixed together.\n\nWhen sunlight reaches the air, tiny air molecules **scatter blue light** in every direction much more than other colours — that scattered blue is what your eyes see everywhere, so the sky looks blue.\n\n| Colour | Scattered by air |\n|---|---|\n| Blue | A lot |\n| Red | Very little |\n\nAt sunset the light travels through more air, the blue gets scattered away, and you see the reds and oranges that are left.',
            stats: { tokens: 142, seconds: 3.2 }
          }
        ]
      },
      {
        id: 'c-artifact', projectId: 'p-web', title: 'Make a landing page for my bakery',
        pinned: false, createdAt: now, updatedAt: now + 2000,
        artifacts: [{
          id: 'a1', type: 'html', title: 'Bakery landing page', createdAt: now, updatedAt: now,
          versions: [{ ts: now, content: '<!DOCTYPE html><html><head><style>body{font-family:Georgia,serif;background:#fff7ec;color:#4a2c14;text-align:center;padding:48px}h1{font-size:44px;margin:0}p{font-size:19px;color:#8a5a33}button{background:#d97706;color:#fff;border:none;padding:13px 28px;border-radius:999px;font-size:17px}</style></head><body><h1>Sunrise Bakery</h1><p>Fresh bread every morning, baked with love.</p><button>See today\'s menu</button></body></html>' }]
        }],
        messages: [
          { role: 'user', content: 'Make a landing page for my bakery', ts: now },
          { role: 'assistant', model: 'qwen3-vl:4b', ts: now, content: 'Here is your landing page — preview it on the right, then Save it when you like it:\n\n[[artifact:a1]]', artifactIds: ['a1'] }
        ]
      },
      {
        id: 'c-game', projectId: 'p-game', artifacts: [], skillIds: ['roblox-luau'], title: 'Help me script a coin pickup',
        pinned: false, createdAt: now, updatedAt: now + 1000,
        messages: [
          { role: 'user', content: 'Help me script a coin pickup in Roblox Studio', ts: now },
          { role: 'assistant', model: 'qwen3-vl:4b', ts: now, content: 'Connect **Roblox Studio** in Settings → Connectors, switch to **Agent mode**, and I can read and edit your scripts right in Studio — always asking before I change anything.' }
        ]
      }
    ]
  };
  await js(`(() => {
    const seed = ${JSON.stringify(seed)};
    const settings = JSON.parse(localStorage.getItem('waf.settings.v1') || '{}');
    localStorage.setItem('waf.settings.v1', JSON.stringify({ ...settings, ...seed.settings }));
    localStorage.setItem('waf.projects.v1', JSON.stringify(seed.projects));
    localStorage.setItem('waf.memories.v1', JSON.stringify(seed.memories));
    localStorage.setItem('waf.chats.v1', JSON.stringify(seed.chats));
    localStorage.setItem('waf.tabs.v1', JSON.stringify({
      tabs: [
        { id: 'tab-game', chatId: 'c-game', pinned: true, groupId: '' },
        { id: 'tab-artifact', chatId: 'c-artifact', pinned: false, groupId: 'g-ideas' },
        { id: 'tab-sky', chatId: 'c-sky', pinned: false, groupId: 'g-ideas' }
      ],
      groups: [{ id: 'g-ideas', name: 'Ideas', color: 'teal', collapsed: false }],
      activeTabId: 'tab-sky'
    }));
    localStorage.setItem('waf.skills.v1', JSON.stringify({ custom: [], disabledBuiltins: [] }));
    return 'seeded';
  })()`);
  wc.reload();
  await waitFor('!!window.__mindloom');
  await waitFor("window.__mindloom.state().ollama === 'connected'");
  await js("document.querySelector('.thinking') && document.querySelector('.thinking').classList.add('open'); document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await shot('chat.png');
  // Artifact panel
  await js("[...document.querySelectorAll('.chat-item')].find(e => e.textContent.includes('landing page')).click(); 'ok'");
  await sleep(400);
  await js("document.querySelector('.artifact-chip').click(); 'ok'");
  await sleep(900);
  await shot('artifacts.png');
  await js("document.querySelector('#artifact-panel [data-close]').click(); 'ok'");
  // Agent mode empty state
  await js("window.__mindloom.setAgentMode(true); document.querySelector('#new-chat-btn').click(); 'ok'");
  await sleep(500);
  await shot('agent.png');
  // Browser panel on a real page
  await js("window.__mindloom.openBrowser('https://example.com'); 'ok'");
  await sleep(3500);
  await shotScreen('browser.png');
  await js("document.querySelector('#browser-close').click(); window.__mindloom.setAgentMode(false); 'ok'");
  // Web search with sources (real search)
  await js("document.querySelector('#new-chat-btn').click(); document.querySelector('#web-toggle').click(); 'ok'");
  await js("window.__mindloom.send('What is the latest Ollama version?'); 'sent'");
  await waitFor("document.querySelectorAll('.source-chip').length > 0 && document.querySelector('#stop-btn').hidden", 60000);
  await js("document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await shot('web-search.png');
  await js("document.querySelector('#web-toggle').click(); 'ok'");
  // Models (built-in section first) / settings centre / providers / connectors / skills
  // Docs shot represents a WebGPU-capable machine (this xvfb box has no GPU
  // adapter, which the app honestly reports in normal use).
  await js(`(() => {
    window.__MINDLOOM_BUILTIN_MOCK__ = { lib: {
      hasModelInCache: async () => false,
      deleteModelAllInfoInCache: async () => {},
      CreateMLCEngine: async () => { throw new Error('docs mock'); }
    } };
    window.__mindloom.resetBuiltinProbe();
    return 'ok';
  })()`);
  await js("window.__mindloom.showView('models'); document.querySelector('#view-models .page-body').scrollTop = 0; 'ok'");
  await waitFor("document.querySelectorAll('#builtin-models .model-card').length >= 8");
  await sleep(700);
  await js("document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await shot('models.png');
  await shot('downloaded-models.png');
  await js("window.__mindloom.showView('chat'); document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await sleep(400);
  await js("window.__mindloom.openSettingsSection('assistant'); 'ok'");
  await sleep(600);
  await js("document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await shot('settings.png');
  await js("window.__mindloom.openSettingsSection('models'); 'ok'");
  await sleep(500);
  await js(`(() => {
    const heads = [...document.querySelectorAll('#settings-body h3')];
    const h = heads.find(e => e.textContent === 'Providers');
    if (h) h.scrollIntoView();
  })()`);
  await shot('providers.png');
  await js("window.__mindloom.openSettingsSection('connectors'); 'ok'");
  await sleep(600);
  await js("document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await shot('connectors.png');
  await js("window.__mindloom.openSettingsSection('skills'); 'ok'");
  await sleep(600);
  await shot('skills.png');
  // Theme picker + light + true dark
  await js("window.__mindloom.showView('chat'); document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await sleep(400);
  await js("document.querySelector('#theme-btn').click(); 'ok'");
  await sleep(600);
  await shot('theme-picker.png');
  await js("document.querySelector('.theme-picker [data-theme-choice=light]').click(); 'ok'");
  await sleep(500);
  await js("document.querySelector('.theme-picker [data-cancel]').click(); 'ok'");
  await sleep(500);
  await shot('chat-light.png');
  await js("document.querySelector('#theme-btn').click(); 'ok'");
  await sleep(400);
  await js("document.querySelector('.theme-picker [data-theme-choice=dark]').click(); 'ok'");
  await sleep(400);
  await js("document.querySelector('.theme-picker [data-cancel]').click(); 'ok'");
  await sleep(400);
  // Capability-disabled toolbar (coder model: no thinking/vision)
  await js(`(() => { const s = document.querySelector('#model-picker'); s.value = 'qwen2.5-coder:7b'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(900);
  await js("document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await shot('capability-disabled.png');
  await js(`(() => { const s = document.querySelector('#model-picker'); s.value = 'qwen3-vl:4b'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(700);
  // Google connector modal (secret input themed)
  await js("window.__mindloom.openConnector('google-gmail'); 'ok'");
  await sleep(800);
  await js("document.querySelector('[data-client-secret]').scrollIntoView({block:'center'}); 'ok'");
  await sleep(500);
  await js("document.querySelector('#toast-root').innerHTML=''; 'ok'");
  await shot('google-connector.png');
  console.log('DOCS_SHOTS_DONE');
  app.exit(0);
}

async function run(win) {
  if (process.env.MINDLOOM_DOCS_SHOTS) return docsRun(win);
  const wc = win.webContents;
  wc.on('console-message', (_e, level, message) => {
    // The malicious artifact fixture tries window.parent access; the sandbox
    // blocking it logs a SecurityError — that is the proof, not an app error.
    if (level >= 3 && !/Sandbox access violation/.test(message)) consoleErrors.push(message);
  });
  const js = (code) => wc.executeJavaScript(code, true);
  async function waitFor(label, code, timeoutMs) {
    const start = Date.now();
    for (;;) {
      try { if (await js(code)) return true; } catch { /* page loading */ }
      if (Date.now() - start > (timeoutMs || 20000)) { check(label, false, 'timed out'); return false; }
      await sleep(250);
    }
  }
  async function shot(name) {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await sleep(450);
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(SHOTS, name), img.toPNG());
    console.log('SMOKE_SHOT ' + name);
  }

  win.setSize(1440, 900);
  await waitFor('app hook ready', '!!window.__mindloom');
  await waitFor('ollama connected (mock)', "window.__mindloom.state().ollama === 'connected'");
  const state = await js('window.__mindloom.state()');
  check('default model is qwen3-vl:4b', state.currentModel === 'qwen3-vl:4b', state.currentModel);
  check('model list rendered', state.models.includes('qwen3-vl:4b'), state.models.join(','));
  const pill = await js("document.querySelector('#status-pill').textContent");
  check('status pill shows AI ready', /AI ready/.test(pill), pill.trim());
  await shot('01-empty.png');

  // Chat with streaming thinking + markdown answer
  await js("window.__mindloom.send('Explain why the sky is blue, simply.')");
  await waitFor('streamed answer rendered', "document.querySelector('.msg.assistant .msg-text') && document.querySelector('.msg.assistant .msg-text').textContent.includes('scatter blue light')");
  const thinkingText = await js("(document.querySelector('.thinking-body')||{}).textContent || ''");
  check('thinking streamed separately', thinkingText.includes('Rayleigh'), thinkingText.slice(0, 60));
  const hasTable = await js("!!document.querySelector('.msg.assistant table')");
  check('markdown table rendered', hasTable);
  await js("document.querySelector('.thinking').classList.add('open')");
  await shot('02-chat-thinking.png');

  // Vision: paste an image, send, mock must receive base64
  await js(`(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 64;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#7c5cff'; ctx.fillRect(0,0,64,64);
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(32,32,16,0,7); ctx.fill();
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    const file = new File([blob], 'test-circle.png', { type: 'image/png' });
    const dt = new DataTransfer(); dt.items.add(file);
    const input = document.querySelector('#composer-input');
    input.focus();
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  })()`);
  await waitFor('image attachment chip shown', "document.querySelectorAll('.attach-chip img').length === 1");
  await js("window.__mindloom.send('What is in this image?')");
  await waitFor('vision answer rendered', "[...document.querySelectorAll('.msg.assistant .msg-text')].some(e => e.textContent.includes('purple square'))");
  check('vision flow answered', true);
  await shot('03-vision.png');

  // Free web search (real DuckDuckGo/Bing from this machine)
  const directSearch = await js("window.mindloom.webSearch('latest ollama version').then(r => JSON.stringify({ok:r.ok, engine:r.engine, n:(r.results||[]).length, error:r.error||''}))");
  console.log('SMOKE_SEARCH_DIRECT ' + directSearch);
  await js("document.querySelector('#web-toggle').click()");
  await js("window.__mindloom.send('What is the latest Ollama version?')");
  const gotSources = await waitFor('web search sources shown', "document.querySelectorAll('.source-chip').length > 0", 45000);
  if (gotSources) {
    const chip = await js("document.querySelector('.source-chip').textContent");
    check('web search source chips', true, chip.trim().slice(0, 80));
  }
  await js("document.querySelector('#web-toggle').click()");
  await shot('04-web-search.png');

  // Models page + pull progress against mock
  await js("window.__mindloom.showView('models')");
  await waitFor('models page rendered', "document.querySelectorAll('#catalog-models .model-card').length >= 10");
  const catalogCount = await js("document.querySelectorAll('#catalog-models .model-card').length");
  check('catalog rendered', catalogCount >= 10, catalogCount + ' models');
  await shot('05-models.png');
  await js(`(() => {
    const cards = [...document.querySelectorAll('#catalog-models .model-card')];
    const card = cards.find(c => c.textContent.includes('Qwen3-VL 2B'));
    card.querySelector('button').click();
  })()`);
  await waitFor('pull progress bar shown', "!!document.querySelector('#catalog-models .progress-bar')", 8000);
  check('pull progress shown', true);
  await waitFor('pull finished toast', "[...document.querySelectorAll('.toast')].some(t => t.textContent.includes('downloaded'))", 20000);
  check('pull completed', true);

  // Provider flow: custom OpenAI-compatible endpoint against the same mock server
  const mockBase = await js("window.mindloom.info().then(i => i.defaultHost + '/v1')");
  await js("window.__mindloom.setProvider('custom', { baseUrl: '" + mockBase + "', model: 'mock-model-1', apiKey: 'test-key-123' })");
  await js("window.__mindloom.send('Hello provider')");
  await waitFor('provider answer rendered', "[...document.querySelectorAll('.msg.assistant .msg-text')].some(e => e.textContent.includes('provider answer'))");
  const provThinking = await js("[...document.querySelectorAll('.thinking-body')].map(e => e.textContent).join(' ')");
  check('provider reasoning in Thinking section', provThinking.includes('Provider reasoning'), provThinking.slice(0, 70));
  // Provider error surfacing (401)
  await js("window.__mindloom.setProvider('custom', { model: 'bad-model' })");
  await js("window.__mindloom.send('This should fail')");
  await waitFor('provider error surfaced', "[...document.querySelectorAll('.msg.assistant .msg-text')].some(e => e.textContent.includes('rejected the API key'))");
  check('provider 401 error surfaced honestly', true);
  await js("window.__mindloom.setProvider('ollama')");
  const backToOllama = await js("window.__mindloom.state().settings.activeProvider");
  check('back to default free local AI', backToOllama === 'ollama', backToOllama);
  await js("window.__mindloom.openSettingsSection('models')");
  await waitFor('providers section rendered', "document.querySelectorAll('.provider-box').length >= 15");
  const provCount = await js("document.querySelectorAll('.provider-box').length");
  check('providers listed in settings (incl. MindLoom Built-in)', provCount >= 15, provCount + ' providers');
  await js("document.querySelector('#toast-root').innerHTML=''; document.querySelector('.provider-box').scrollIntoView()");
  await shot('07-providers.png');

  // Settings persist across reload
  await js("window.__mindloom.openSettingsSection('assistant')");
  await waitFor('settings rendered', "!!document.querySelector('#set-name')");
  await js("document.querySelector('#toast-root').innerHTML=''; document.querySelector('#settings-body').scrollTop=0");
  await shot('06-settings.png');
  await js(`(() => {
    const input = document.querySelector('#set-name');
    input.value = 'Nova Assistant';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(300);
  wc.reload();
  await waitFor('app ready after reload', '!!window.__mindloom');
  await waitFor('connected after reload', "window.__mindloom.state().ollama === 'connected'");
  const persisted = await js('window.__mindloom.state().settings.assistantName');
  check('settings persist across reload', persisted === 'Nova Assistant', persisted);
  const chatCount = await js('window.__mindloom.state().chats');
  check('chats persist across reload', chatCount >= 1, chatCount + ' chats');


  // ---------- extended features: memory, agent, projects, artifacts, browser, connectors ----------
  const projectDir = process.env.MINDLOOM_SMOKE_PROJECT || '';
  const saveDir = process.env.MINDLOOM_SMOKE_SAVE_DIR || '';
  const newChatJs = "document.querySelector('#new-chat-btn').click(); 'ok'";
  const waitIdle = () => waitFor('app idle', "document.querySelector('#stop-btn').hidden", 30000);
  const lastAssistantIncludes = (text) =>
    "[...document.querySelectorAll('.msg.assistant .msg-text')].some(e => e.textContent.includes(" + JSON.stringify(text) + '))';
  async function confirmModal(approve) {
    const shown = await waitFor('confirm modal shown', "!!document.querySelector('.modal [data-ok]')", 15000);
    if (!shown) return false;
    const bodyText = await js("document.querySelector('.modal').textContent");
    await js("document.querySelector('.modal [" + (approve ? 'data-ok' : 'data-cancel') + "]').click(); 'ok'");
    return bodyText;
  }

  // Memory: remember command, then injection on next chat
  await js(newChatJs);
  await js("window.__mindloom.send('remember that my favourite colour is teal')");
  await waitFor('memory saved reply', lastAssistantIncludes('Saved to memory'));
  check('remember command saves memory', true);
  const memCount = await js('window.__mindloom.state().memories');
  check('memory stored', memCount >= 1, memCount + ' memories');
  await js("window.__mindloom.send('What is my favourite colour?')");
  await waitFor('memory answer', lastAssistantIncludes('favourite colour is teal (from memory)'));
  check('memory injected into next request', true);
  await js("window.__mindloom.send('forget my favourite colour is teal')");
  await waitFor('forget reply', lastAssistantIncludes('Forgotten'));
  check('forget command removes memory', true);
  // Re-add for settings screenshot / persistence
  await js("window.__mindloom.send('remember that my favourite colour is teal')");
  await waitFor('memory re-saved', lastAssistantIncludes('Saved to memory'));

  // Agent mode: read-only search_code auto-runs
  await js('window.__mindloom.setSettings({ agentProjectFolder: ' + JSON.stringify(projectDir) + ' })');
  await js('window.__mindloom.setAgentMode(true)');
  await js(newChatJs);
  await shot('08-agent-mode.png');
  await js("window.__mindloom.send('AGENT_READ search the code for hello'); 'sent'");
  await waitFor('agent search result', lastAssistantIncludes('hello.txt'), 30000);
  check('agent search_code tool loop', true);
  const chipText = await js("[...document.querySelectorAll('.tool-chip')].map(e => e.textContent).join(' ')");
  check('tool activity chips shown', /Searched code/.test(chipText), chipText.slice(0, 80));

  // Agent edit_file with diff confirmation
  await js(newChatJs);
  await js("window.__mindloom.send('AGENT_EDIT fix the greeting'); 'sent'");
  const editModal = await confirmModal(true);
  check('edit confirm modal shows diff', !!editModal && /hello-agent-edited/.test(editModal), String(editModal).slice(0, 90));
  await waitFor('agent edit done', lastAssistantIncludes('Tool finished'), 30000);
  check('agent edit_file applied after confirm', true);

  // Agent run_command confirmed + output returned
  await js(newChatJs);
  await js("window.__mindloom.send('AGENT_RUN run the check'); 'sent'");
  const runModal = await confirmModal(true);
  check('run command confirm shows exact command', !!runModal && /console\.log\(12345\)/.test(runModal));
  await waitFor('command output returned', lastAssistantIncludes('12345'), 30000);
  check('agent run_command output returned to model', true);

  await waitIdle();
  // Agent command denied
  await js(newChatJs);
  await js("window.__mindloom.send('AGENT_DENY run something'); 'sent'");
  await confirmModal(false);
  await waitFor('denied result returned', lastAssistantIncludes('declined'), 30000);
  check('denied command not run, model told', true);

  await waitIdle();
  // git_status
  if (process.env.MINDLOOM_SMOKE_GIT) {
    await js(newChatJs);
    await js("window.__mindloom.send('AGENT_GIT status please'); 'sent'");
    await waitFor('git status result', lastAssistantIncludes('Tool finished'), 30000);
    check('agent git_status on temp repo', true);
  } else {
    console.log('SMOKE_SKIP git_status (git unavailable)');
  }

  // Settings gating reflected in tool list
  const toolNames1 = await js('window.__mindloom.toolNames().then(n => n.join(","))');
  check('tool list includes run_command + browser', toolNames1.includes('run_command') && toolNames1.includes('browser_open'));
  await js('window.__mindloom.setSettings({ allowCommands: false, agentBrowserEnabled: false })');
  const toolNames2 = await js('window.__mindloom.toolNames().then(n => n.join(","))');
  check('toggles gate tool list', !toolNames2.includes('run_command') && !toolNames2.includes('browser_open'), toolNames2.slice(0, 90));
  await js('window.__mindloom.setSettings({ allowCommands: true, agentBrowserEnabled: true })');

  await waitIdle();
  // Custom MCP fake server through agent loop with confirm
  await js('window.__mindloom.addMcpServer({ id: "fake", name: "Fake Studio", type: "stdio", command: "node", args: [' +
    JSON.stringify(process.env.MINDLOOM_SMOKE_MCP_FIXTURE || '') +
    '], env: {}, url: "", authToken: "", enabled: true, confirmEvery: true, preset: "" })');
  const mcpTools = await js('window.__mindloom.toolNames().then(n => n.join(","))');
  check('mcp tools discovered + namespaced', mcpTools.includes('mcp__fake__echo_text'), mcpTools.slice(-90));
  await js(newChatJs);
  await js("window.__mindloom.send('AGENT_MCP echo something'); 'sent'");
  const mcpModal = await confirmModal(true);
  check('mcp confirm modal shown', !!mcpModal && /Fake Studio/.test(mcpModal));
  await waitFor('mcp result returned', lastAssistantIncludes('mcp-hello'), 30000);
  check('mcp tool called through agent loop', true);

  await waitIdle();
  // Browser: agent open/read + password refusal, file:// blocked
  await js(newChatJs);
  await js("window.__mindloom.send('AGENT_BROWSER look at the fixture page'); 'sent'");
  await waitFor('browser agent result', lastAssistantIncludes('Fixture Hello'), 45000);
  check('agent browser open+read fixture', true);
  await waitIdle();
  const browserAnswer = await js("[...document.querySelectorAll('.msg.assistant .msg-text')].map(e => e.textContent).join(' ')");
  check('password field typing refused', /never types passwords|Refused/.test(browserAnswer), browserAnswer.slice(-160));
  await shot('09-browser.png');
  const fileBlocked = await js("window.mindloom.browserNavigate('file:///etc/passwd', 'duckduckgo').then(r => JSON.stringify(r))");
  check('file:// blocked in browser', /"ok":false/.test(fileBlocked), fileBlocked);
  await js("document.querySelector('#browser-close').click(); 'ok'");

  // Screenshot IPC (honest either way in headless)
  const shotRes = await js("window.mindloom.captureScreenshot().then(r => JSON.stringify({ ok: r.ok, hasData: !!(r.dataUrl || '').startsWith('data:image/'), error: (r.error || '').slice(0, 80) }))");
  const shotParsed = JSON.parse(shotRes);
  check('screenshot capture IPC honest result', shotParsed.ok ? shotParsed.hasData : shotParsed.error.length > 0, shotRes);

  await waitIdle();
  // Projects: instructions injected
  await js('window.__mindloom.setAgentMode(false)');
  await js(`window.__mindloom.addProject({ id: 'smoke-proj', name: 'Smoke Project', color: 'teal', icon: 'code',
    instructions: 'Always answer with the word BANANA.', knowledge: [{ name: 'notes.md', text: 'Project knowledge text.' }],
    linkedFolder: '', createdAt: Date.now(), updatedAt: Date.now() })`);
  await js("window.__mindloom.newChatInProject('smoke-proj')");
  await js("window.__mindloom.send('PROJECT_TEST hello'); 'sent'");
  await waitFor('project answer', lastAssistantIncludes('BANANA'), 30000);
  check('project instructions injected', true);
  await shot('10-projects.png');

  await waitIdle();
  // Artifacts: panel, versioning, save, sandbox
  await js(newChatJs);
  await js("window.__mindloom.send('ARTIFACT make a page'); 'sent'");
  await waitFor('artifact panel opens', "!document.querySelector('#artifact-panel').hidden && !!document.querySelector('#artifact-panel iframe')", 30000);
  check('artifact panel + preview iframe', true);
  const sandboxAttr = await js("document.querySelector('#artifact-panel iframe').getAttribute('sandbox')");
  check('artifact iframe sandboxed (no same-origin)', sandboxAttr === 'allow-scripts', sandboxAttr);
  await sleep(600);
  const pwned = await js('!!window.__pwned');
  check('artifact html cannot reach parent bridge', !pwned);
  await shot('11-artifact.png');
  await js("window.__mindloom.send('ARTIFACT v2 update the page'); 'sent'");
  await waitFor('artifact version 2', "!!document.querySelector('#artifact-panel [data-version]')", 30000);
  check('artifact regeneration creates version 2', true);
  await js("(() => { const s = document.querySelector('#artifact-panel [data-version]'); s.value = '0'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await sleep(400);
  const versionLabel = await js("document.querySelector('#artifact-panel [data-version]').value");
  check('artifact version switch works', versionLabel === '0', versionLabel);
  await js("document.querySelector('#artifact-panel [data-save]').click(); 'ok'");
  await sleep(700);
  const savedFiles = saveDir && fs.existsSync(saveDir) ? fs.readdirSync(saveDir) : [];
  check('artifact save-to-file', savedFiles.length > 0, savedFiles.join(','));

  // Settings centre: tiny circle gear button opens it; left nav, sections, search
  const circle = await js(`(() => {
    const b = document.querySelector('#nav-settings');
    const r = b.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height),
      radius: getComputedStyle(b).borderRadius,
      label: b.getAttribute('aria-label'), title: b.title, text: b.textContent.trim() };
  })()`);
  check('settings is a tiny circle button', circle.w === circle.h && circle.w <= 40 && circle.label === 'Settings' && circle.title === 'Settings' && circle.text === '',
    JSON.stringify(circle));
  await js("document.querySelector('#nav-settings').click(); 'ok'");
  await waitFor('settings centre nav', "document.querySelectorAll('.settings-nav-btn').length === 11");
  const settingsOpen = await js("!document.querySelector('#settings-popup').hidden && !document.querySelector('#view-chat').hidden && !document.querySelector('#view-settings') && document.querySelector('#nav-settings').classList.contains('active') && document.querySelector('#nav-settings').getAttribute('aria-pressed') === 'true'");
  check('circle button opens settings popup over chat (no settings page/tab)', settingsOpen);
  check('settings centre has 11 sections', true);
  await js(`(() => {
    const input = document.querySelector('.settings-search input');
    input.value = 'theme';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitFor('settings search results', "document.querySelectorAll('.settings-result').length > 0");
  check('settings search finds Theme', true);
  await js("document.querySelector('.settings-result').click(); 'ok'");
  await sleep(400);
  const appearanceVisible = await js("!document.querySelector('.settings-pane[data-section=\"appearance\"]').hidden");
  check('settings search jumps to Appearance', appearanceVisible);
  const calmFlip = await js(`(() => {
    const rows = [...document.querySelectorAll('.settings-pane[data-section="appearance"] .field-row')];
    const row = rows.find((r) => r.textContent.includes('Calm Motion')) || document.querySelector('.settings-pane[data-section="appearance"]');
    const input = row.querySelector('.switch input');
    if (!input) return 'no-switch';
    const before = window.__mindloom.state().settings.calmMotion;
    input.click();
    const mid = window.__mindloom.state().settings.calmMotion;
    input.click();
    const after = window.__mindloom.state().settings.calmMotion;
    return before + '->' + mid + '->' + after;
  })()`);
  check('settings toggle still works (Calm Motion flips and restores)', /^(true|false)->(true|false)->\1$/.test(calmFlip) && !calmFlip.includes('->' + calmFlip.split('->')[0] + '->' + calmFlip.split('->')[0]), calmFlip);
  await shot('12-settings-centre.png');
  // Popup close paths: Esc, click-outside, close button; circle reopens each time
  await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 'ok'");
  await sleep(250);
  check('Esc closes settings popup', await js("document.querySelector('#settings-popup').hidden && document.querySelector('#nav-settings').getAttribute('aria-pressed') === 'false'"));
  await js("document.querySelector('#nav-settings').click(); 'ok'");
  await sleep(350);
  await js("document.querySelector('#settings-popup').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); 'ok'");
  await sleep(250);
  check('click-outside closes settings popup', await js("document.querySelector('#settings-popup').hidden"));
  await js("document.querySelector('#nav-settings').click(); 'ok'");
  await sleep(350);
  await js("document.querySelector('#settings-close').click(); 'ok'");
  await sleep(250);
  check('close button closes settings popup', await js("document.querySelector('#settings-popup').hidden"));
  await js("document.querySelector('#nav-settings').click(); 'ok'");
  await waitFor('settings popup reopened', "!document.querySelector('#settings-popup').hidden && document.querySelectorAll('.settings-nav-btn').length === 11");
  check('circle button reopens settings popup', true);

  // Connectors centre: cards, categories, search, connect modal (Google + Roblox)
  await js("window.__mindloom.openSettingsSection('connectors')");
  await waitFor('connectors centre cards', "document.querySelectorAll('.connector-card').length >= 14");
  const connCount = await js("document.querySelectorAll('.connector-card').length");
  check('connectors centre cards rendered', connCount >= 14, connCount + ' cards');
  const connText = await js("document.querySelector('.connectors-grid').textContent");
  check('connectors: google + discord + roblox + custom mcp present',
    /Gmail/.test(connText) && /Google Drive/.test(connText) && /Google Calendar/.test(connText) &&
    /Discord/.test(connText) && /Roblox Studio/.test(connText) && /Add custom MCP server/.test(connText));
  await js(`(() => {
    const input = document.querySelector('[data-conn-search]');
    input.value = 'gmail';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(300);
  const filtered = await js("[...document.querySelectorAll('.connector-card-name')].map(e => e.textContent).join(',')");
  check('connectors search filters to Gmail', filtered === 'Gmail', filtered);
  await js("document.querySelector('.connector-card .primary-btn, .connector-card .ghost-btn').click(); 'ok'");
  await waitFor('gmail connect modal', "!!document.querySelector('[data-connector-detail] [data-client-id]')");
  const gmailModal = await js("document.querySelector('[data-connector-detail]').textContent");
  check('gmail modal: setup steps + permissions + tools, never fake-connected',
    /Google Cloud/.test(gmailModal) && /Permissions/.test(gmailModal) && /gmail_search/.test(gmailModal) &&
    /Not connected/.test(gmailModal));
  const secretBg = await js(`(() => {
    const el = document.querySelector('[data-connector-detail] [data-client-secret]');
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, color: cs.color, type: el.type };
  })()`);
  check('google client-secret input is themed (not white)', secretBg.type === 'password' && secretBg.bg !== 'rgb(255, 255, 255)', JSON.stringify(secretBg));
  await shot('13-connectors-centre.png');
  await js("document.querySelector('[data-connector-detail] [data-close]').click(); 'ok'");
  await js(`(() => {
    const input = document.querySelector('[data-conn-search]');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(300);
  await js("window.__mindloom.openConnector('preset-roblox-studio'); 'ok'");
  await waitFor('roblox detail modal', "!!document.querySelector('[data-connector-detail]')");
  await sleep(600);
  const robloxText = await js("document.querySelector('[data-connector-detail]').textContent");
  check('roblox preset honest on linux', process.platform !== 'linux' || /does not run on Linux/.test(robloxText));
  await js("document.querySelector('[data-connector-detail] [data-close]').click(); 'ok'");
  const settingsText = await js("document.querySelector('#settings-body').textContent");
  check('memory + agent + browser settings present',
    /Saved memories/.test(settingsText) && /Agent mode/.test(settingsText) && /Built-in browser/.test(settingsText) &&
    /Confirmations for writes and commands are always on/.test(settingsText));

  // Skills: settings cards, /skill slash, injection, active chip
  await js("window.__mindloom.openSettingsSection('skills')");
  await waitFor('skills cards', "document.querySelectorAll('.skill-card').length >= 7");
  const skillNames = await js("[...document.querySelectorAll('.skill-card b')].map(e => e.textContent).join(',')");
  check('built-in skills listed', /Code Helper/.test(skillNames) && /Roblox Luau/.test(skillNames) && /GitHub Helper/.test(skillNames), skillNames);
  await shot('14-skills.png');
  await js("window.__mindloom.showView('chat')");
  await js(newChatJs);
  await js("window.__mindloom.send('/skill code'); 'sent'");
  await waitFor('active skill chip', "document.querySelector('#active-skills').textContent.includes('Code Helper')");
  check('/skill turns on Code Helper for this chat', true);
  await js("window.__mindloom.send('SKILL_TEST write a hello function'); 'sent'");
  await waitFor('skill chat answer', lastAssistantIncludes('favourite colour is teal'), 30000);
  check('chat answered with skill active (injection checked by mock server)', true);
  await js("window.__mindloom.send('/skill off'); 'sent'");
  await sleep(300);
  const skillsOff = await js("window.__mindloom.skills().active.length");
  check('/skill off clears active skills', skillsOff === 0);

  // Chat tabs: open/switch/pin/group/collapse/close
  await js(newChatJs);
  await js(newChatJs);
  await sleep(300);
  const tabCount1 = await js("document.querySelectorAll('.chat-tab').length");
  check('chat tabs rendered across the top', tabCount1 >= 3, tabCount1 + ' tabs');
  await shot('15-chat-tabs.png');
  // Pin the second tab via its context menu
  await js(`(() => {
    const tab = document.querySelectorAll('.chat-tab')[1];
    tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 60 }));
  })()`);
  await sleep(300);
  await js("[...document.querySelectorAll('#context-menu button')].find(b => b.textContent.includes('Pin tab')).click(); 'ok'");
  await sleep(300);
  const pinnedCount = await js("document.querySelectorAll('.chat-tab.pinned').length");
  check('tab pinned (compact)', pinnedCount >= 1, pinnedCount + ' pinned');
  // Group the active tab
  await js(`(() => {
    const tab = document.querySelector('.chat-tab.active');
    tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 400, clientY: 60 }));
  })()`);
  await sleep(300);
  await js("[...document.querySelectorAll('#context-menu button')].find(b => b.textContent.includes('New tab group')).click(); 'ok'");
  await waitFor('group name modal', "!!document.querySelector('.modal input')");
  await js(`(() => {
    const input = document.querySelector('.modal input');
    input.value = 'Smoke Group';
    document.querySelector('.modal [data-ok]').click();
  })()`);
  await sleep(400);
  const groupChip = await js("(document.querySelector('.tab-group-chip') || {}).textContent || ''");
  check('tab group chip shown', /Smoke Group/.test(groupChip), groupChip.trim());
  await js("document.querySelector('.tab-group-chip').click(); 'ok'");
  await sleep(300);
  const collapsed = await js("document.querySelector('.tab-group-chip').classList.contains('collapsed')");
  check('tab group collapses', collapsed);
  await js("document.querySelector('.tab-group-chip').click(); 'ok'");
  await sleep(200);
  // Close a non-active, non-pinned tab
  const tabsBeforeClose = await js("window.__mindloom.tabs().tabs.length");
  await js(`(() => {
    const tab = [...document.querySelectorAll('.chat-tab:not(.active):not(.pinned)')][0];
    if (tab) tab.querySelector('.chat-tab-close').click();
  })()`);
  await sleep(300);
  const tabsAfterClose = await js("window.__mindloom.tabs().tabs.length");
  check('tab closes without deleting chat', tabsAfterClose === tabsBeforeClose - 1, tabsBeforeClose + ' -> ' + tabsAfterClose);

  // Built-in models: catalog renders; mock engine download + chat (real
  // WebGPU download is too heavy for smoke — honest gap, unit-tested logic)
  await js(`(() => {
    const cache = new Set();
    window.__MINDLOOM_BUILTIN_MOCK__ = {
      lib: {
        hasModelInCache: async (id) => cache.has(id),
        deleteModelAllInfoInCache: async (id) => { cache.delete(id); },
        CreateMLCEngine: async (modelId, opts) => {
          for (const p of [0.25, 0.6, 0.95, 1]) {
            opts.initProgressCallback({ progress: p, text: p < 1 ? 'Fetching param cache' : 'Loading GPU shader modules' });
            await new Promise(r => setTimeout(r, 60));
          }
          cache.add(modelId);
          return {
            setInitProgressCallback: () => {},
            reload: async () => {},
            unload: async () => {},
            interruptGenerate: () => {},
            chat: { completions: { create: async () => (async function* () {
              yield { choices: [{ delta: { content: '<think>Built-in thinking.</think>' } }] };
              yield { choices: [{ delta: { content: 'Hello from the **built-in model** — no Ollama needed.' } }] };
              yield { choices: [{ delta: {} }], usage: { completion_tokens: 12 } };
            })() } }
          };
        }
      }
    };
    window.__mindloom.resetBuiltinProbe();
    return 'mock ready';
  })()`);
  await js("window.__mindloom.showView('models')");
  await waitFor('built-in catalog rendered', "document.querySelectorAll('#builtin-models .model-card').length >= 8");
  const builtinCount = await js("document.querySelectorAll('#builtin-models .model-card').length");
  check('built-in catalog renders (no Ollama needed section)', builtinCount >= 8, builtinCount + ' models');
  const builtinText = await js("document.querySelector('#builtin-models').textContent");
  check('built-in honest capability notes', /cannot see images|No image understanding/.test(builtinText) && /Hermes/.test(builtinText));
  await shot('16-builtin-models.png');
  await js(`(() => {
    const card = document.querySelector('[data-builtin-model="Qwen3-4B-q4f16_1-MLC"]');
    [...card.querySelectorAll('button')].find(b => b.textContent.includes('Download')).click();
  })()`);
  await waitFor('built-in download completes (mock)', "document.querySelector('[data-builtin-model=\"Qwen3-4B-q4f16_1-MLC\"]').textContent.includes('Downloaded')", 20000);
  check('built-in download flow (mock engine)', true);
  await js(`(() => {
    const card = document.querySelector('[data-builtin-model="Qwen3-4B-q4f16_1-MLC"]');
    [...card.querySelectorAll('button')].find(b => b.textContent.includes('Use this AI')).click();
  })()`);
  await sleep(400);
  const builtinProvider = await js("window.__mindloom.state().settings.activeProvider");
  check('provider switcher shows MindLoom Built-in in use', builtinProvider === 'builtin', builtinProvider);
  await js(newChatJs);
  await js("window.__mindloom.send('Hello built-in'); 'sent'");
  await waitFor('built-in answer streamed', lastAssistantIncludes('built-in model'), 20000);
  const builtinThinking = await js("[...document.querySelectorAll('.thinking-body')].map(e => e.textContent).join(' ')");
  check('built-in chat streams + thinking separated', builtinThinking.includes('Built-in thinking'));
  await js("window.__mindloom.setProvider('ollama'); 'ok'");


  // Regression: capability gating + tab drafts + mid-stream model/tab switch
  await js("window.__mindloom.showView('chat'); 'ok'");
  await js(newChatJs);
  const pickModel = async (name) => {
    await js(`(() => { const s = document.querySelector('#model-picker'); s.value = ${JSON.stringify('MODEL')}.replace('MODEL', ${JSON.stringify(name)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(700);
  };
  await pickModel('qwen2.5-coder:7b');
  let gateState = await js(`(() => ({
    thinkOff: document.querySelector('#think-toggle').classList.contains('unsupported'),
    thinkTitle: document.querySelector('#think-toggle').title,
    shotOff: document.querySelector('#screenshot-btn').classList.contains('unsupported'),
    agentOk: !document.querySelector('#mode-agent').classList.contains('unsupported'),
    webOk: !document.querySelector('#web-toggle').classList.contains('unsupported'),
    caps: window.__mindloom.state().caps
  }))()`);
  check('caps: coder model disables thinking+vision, keeps tools/web', gateState.thinkOff && gateState.shotOff && gateState.agentOk && gateState.webOk && /does not support deep thinking/.test(gateState.thinkTitle), JSON.stringify(gateState.caps));
  await js("window.__mindloom.send('hello coder model'); 'sent'");
  await waitFor('coder answer', "document.querySelector('#stop-btn').hidden && [...document.querySelectorAll('.msg.assistant .msg-text')].some(e => e.textContent.length > 5)", 30000);
  check('caps: non-thinking model still answers (no think flag, mock-checked)', true);
  await pickModel('phi4:14b');
  gateState = await js(`(() => ({
    agentOff: document.querySelector('#mode-agent').classList.contains('unsupported'),
    agentTitle: document.querySelector('#mode-agent').title
  }))()`);
  check('caps: phi4 disables Agent tools with reason', gateState.agentOff && /does not support Agent tools/.test(gateState.agentTitle), gateState.agentTitle);
  await js("document.querySelector('#mode-agent').click(); 'ok'");
  await sleep(300);
  check('caps: clicking disabled Agent does not enable it', await js("window.__mindloom.state().agentMode === false"));
  await pickModel('qwen3-vl:4b');
  gateState = await js("document.querySelector('#think-toggle').classList.contains('unsupported')");
  check('caps: switching back re-enables thinking', gateState === false);

  // Tab draft isolation: prompt in A, new tab, draft in B, back to A
  await js(newChatJs);
  await js(`(() => { const i = document.querySelector('#composer-input'); i.value = 'draft for tab A'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const tabA = await js("window.__mindloom.state().activeChatId");
  await js(newChatJs);
  const draftB = await js("document.querySelector('#composer-input').value");
  await js(`(() => { const i = document.querySelector('#composer-input'); i.value = 'draft for tab B'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await js(`(() => { const el = [...document.querySelectorAll('.chat-tab')].find(e => e.dataset.chatId === ${JSON.stringify('TABID')}); if (el) el.click(); })()`.replace('TABID', tabA));
  await sleep(400);
  const backA = await js(`(() => ({ draft: document.querySelector('#composer-input').value, active: window.__mindloom.state().activeChatId }))()`);
  check('tabs: new tab starts empty, drafts stay per-tab', draftB === '' && backA.draft === 'draft for tab A' && backA.active === tabA, JSON.stringify(backA));

  // Mid-stream: switch model + tab while reply streams; reply must finish intact
  await js(`(() => { const i = document.querySelector('#composer-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await js("window.__mindloom.send('SLOW_STREAM please'); 'sent'");
  await sleep(900);
  await pickModel('phi4:14b');
  await js(newChatJs);
  await sleep(600);
  await js(`(() => { const el = [...document.querySelectorAll('.chat-tab')].find(e => e.dataset.chatId === ${JSON.stringify('TABID')}); if (el) el.click(); })()`.replace('TABID', tabA));
  await waitFor('slow stream finishes after model+tab switch', lastAssistantIncludes('SLOW_DONE'), 30000);
  check('stream: model+tab switch mid-stream, reply completes in its tab', true);
  await pickModel('qwen3-vl:4b');
  await shot('17-capability-toolbar.png');


  // Effort: gated by model, real params (mock-checked), theme + compact/dark
  const effortCoder = await js("document.querySelector('#effort-btn').classList.contains('unsupported')");
  check('effort: disabled on non-thinking model (back on qwen3-vl = enabled)', effortCoder === false);
  await js("document.querySelector('#effort-btn').click(); 'ok'"); // balanced -> deep
  await sleep(300);
  const effortDeep = await js("window.__mindloom.state().effort + '|' + document.querySelector('#effort-btn').textContent");
  check('effort: cycles to Deep', /deep/.test(effortDeep) && /Deep/.test(effortDeep), effortDeep);
  await js(newChatJs);
  await js("window.__mindloom.send('EFFORT_DEEP_TEST hello'); 'sent'");
  await waitFor('effort deep answer', "document.querySelector('#stop-btn').hidden", 30000);
  await js("window.__mindloom.setProvider('anthropic', { baseUrl: '" + mockBase + "', model: 'claude-sonnet-4-5', apiKey: 'test-key' })");
  await sleep(400);
  const effortClaude = await js("!document.querySelector('#effort-btn').classList.contains('unsupported')");
  check('effort: enabled for Claude reasoning model', effortClaude === true);
  await js("window.__mindloom.send('EFFORT_PROVIDER_TEST hello'); 'sent'");
  await waitFor('effort provider answer', lastAssistantIncludes('provider answer'), 30000);
  await js("window.__mindloom.setProvider('ollama'); 'ok'");
  await pickModel('phi4:14b');
  const effortPhi = await js(`(() => ({ off: document.querySelector('#effort-btn').classList.contains('unsupported'), title: document.querySelector('#effort-btn').title }))()`);
  check('effort: disabled with reason on Phi-4', effortPhi.off && /no thinking/.test(effortPhi.title), effortPhi.title);
  await pickModel('qwen3-vl:4b');
  // Theme picker + true dark + compact
  await js("document.querySelector('#theme-btn').click(); 'ok'");
  await waitFor('theme picker', "document.querySelectorAll('.theme-picker .theme-choice').length === 3");
  await shot('18-theme-picker.png');
  await js("document.querySelector('.theme-picker [data-theme-choice=light]').click(); 'ok'");
  await sleep(450);
  const lightBg = await js("getComputedStyle(document.body).backgroundColor + '|' + document.documentElement.dataset.theme");
  await js("document.querySelector('.theme-picker [data-theme-choice=dark]').click(); 'ok'");
  await sleep(450);
  const darkState = await js(`(() => ({ bg: getComputedStyle(document.body).backgroundColor, theme: document.documentElement.dataset.theme,
    sidebar: document.querySelector('#sidebar').getBoundingClientRect().width,
    toolH: document.querySelector('#attach-btn').getBoundingClientRect().height }))()`);
  check('theme: light then true-dark switch works', /light/.test(lightBg) && darkState.theme === 'dark' && darkState.bg === 'rgb(5, 5, 7)', lightBg + ' -> ' + JSON.stringify(darkState));
  check('ui compact: sidebar/tool buttons smaller', darkState.sidebar <= 255 && darkState.toolH <= 36, JSON.stringify(darkState));
  await js("document.querySelector('.theme-picker [data-cancel]').click(); 'ok'");
  await sleep(400);
  await shot('19-dark-compact-chat.png');

  // Downloaded on this PC: every local model listed + deletable (incl.
  // non-catalog Ollama model and built-in), default/active reassigned.
  await js("window.__mindloom.showView('models'); document.querySelector('#view-models .page-body').scrollTop = 0; 'ok'");
  await waitFor('downloaded section lists all local models', "document.querySelectorAll('#downloaded-models [data-downloaded-model]').length >= 5", 20000);
  const dlState = await js(`(() => ({
    cards: document.querySelectorAll('#downloaded-models [data-downloaded-model]').length,
    deleteBtns: document.querySelectorAll('#downloaded-models [data-delete]').length,
    text: document.querySelector('#downloaded-models').textContent,
    catalogDelete: [...document.querySelectorAll('#catalog-models button')].some(b => b.textContent.includes('Delete'))
  }))()`);
  check('downloaded: all Ollama (incl. non-catalog) + built-in listed with Delete buttons',
    dlState.cards >= 5 && dlState.deleteBtns >= 5 && /my-custom-model:7b/.test(dlState.text) && /Downloaded|on this computer/.test(dlState.text) && dlState.catalogDelete,
    dlState.cards + ' cards, ' + dlState.deleteBtns + ' delete buttons');
  await shot('20-downloaded-models.png');
  // Make the non-catalog model default + in use, then delete it.
  await js(`(() => {
    const card = document.querySelector('[data-downloaded-model="ollama:my-custom-model:7b"]');
    card.querySelector('[data-default]').click();
  })()`);
  await sleep(500);
  const customDefault = await js("window.__mindloom.state().currentModel + '|' + window.__mindloom.state().settings.defaultModel");
  check('downloaded: non-catalog model can be default/in use', customDefault === 'my-custom-model:7b|my-custom-model:7b', customDefault);
  await js(`(() => {
    const card = document.querySelector('[data-downloaded-model="ollama:my-custom-model:7b"]');
    card.querySelector('[data-delete]').click();
  })()`);
  await waitFor('delete confirm modal', "!!document.querySelector('.modal [data-ok]')");
  const modalText = await js("document.querySelector('.modal').textContent");
  check('downloaded: delete confirm names model + size freed + switch note',
    /my-custom-model:7b/.test(modalText) && /frees/.test(modalText) && /switch to qwen3-vl:4b/.test(modalText), modalText.slice(0, 160));
  await js("document.querySelector('.modal [data-ok]').click(); 'ok'");
  await waitFor('custom model deleted + reassigned', "!window.__mindloom.state().models.includes('my-custom-model:7b') && window.__mindloom.state().currentModel === 'qwen3-vl:4b'", 20000);
  const afterDelete = await js(`(() => ({
    models: window.__mindloom.state().models,
    current: window.__mindloom.state().currentModel,
    def: window.__mindloom.state().settings.defaultModel,
    cardGone: !document.querySelector('[data-downloaded-model="ollama:my-custom-model:7b"]')
  }))()`);
  check('downloaded: Ollama delete refreshes list, default/active reassigned',
    afterDelete.cardGone && afterDelete.current === 'qwen3-vl:4b' && afterDelete.def === 'qwen3-vl:4b' && !afterDelete.models.includes('my-custom-model:7b'),
    JSON.stringify(afterDelete));
  // Built-in delete from the same section (f16+f32 cache).
  await js(`(() => {
    const card = document.querySelector('[data-downloaded-model="builtin:Qwen3-4B-q4f16_1-MLC"]');
    card.querySelector('[data-delete]').click();
  })()`);
  await waitFor('builtin delete confirm', "!!document.querySelector('.modal [data-ok]')");
  await js("document.querySelector('.modal [data-ok]').click(); 'ok'");
  await waitFor('builtin model deleted', "window.__mindloom.builtin().store.downloaded.length === 0 && !document.querySelector('[data-downloaded-model=\"builtin:Qwen3-4B-q4f16_1-MLC\"]')", 20000);
  check('downloaded: built-in model deleted from Downloaded section', true);
  await js("window.__mindloom.showView('chat'); 'ok'");

  // Tabs/groups/pins persist across reload
  const tabsSnapshot = await js("JSON.stringify({tabs: window.__mindloom.tabs().tabs.length, groups: window.__mindloom.tabs().groups.length, pinned: window.__mindloom.tabs().tabs.filter(t => t.pinned).length})");
  wc.reload();
  await waitFor('app ready after tab reload', '!!window.__mindloom');
  await waitFor('connected after tab reload', "window.__mindloom.state().ollama === 'connected'");
  const tabsRestored = await js("JSON.stringify({tabs: window.__mindloom.tabs().tabs.length, groups: window.__mindloom.tabs().groups.length, pinned: window.__mindloom.tabs().tabs.filter(t => t.pinned).length})");
  check('tabs/groups/pins persist across reload', tabsSnapshot === tabsRestored, tabsSnapshot + ' vs ' + tabsRestored);
  const tabDomAfter = await js("document.querySelectorAll('.chat-tab').length");
  check('tab bar restored after reload', tabDomAfter >= 2, tabDomAfter + ' tabs in DOM');
  await js("window.__mindloom.showView('chat')");

  check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | ').slice(0, 300));
  const failed = results.filter((r) => !r.ok);
  console.log('SMOKE_SUMMARY ' + JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((f) => f.name) }));
  app.exit(failed.length ? 1 : 0);
}

module.exports = { run };
